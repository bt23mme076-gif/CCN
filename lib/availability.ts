import { db } from '@/lib/db';
import { availabilitySettings, operators } from '@/lib/db/schema';
import { and, eq, isNull, lt, or } from 'drizzle-orm';
import { escapeHtml, isTelegramConfigured, sendToAdmins, type InlineButton } from '@/lib/telegram';

// Online recharge only stays open while the admin has confirmed they're around
// (Telegram "haan" or the admin panel). Each "yes" opens it for lease_minutes;
// the bot asks again shortly before that runs out, and pings the admin when a
// customer tries to recharge while it's closed.

export const DEFAULT_OFFLINE_MESSAGE =
  'Website abhi maintenance mein hai. Online recharge thodi der mein phir shuru hoga — asuvidha ke liye kshama karein.';

const WARN_BEFORE_MS = 20 * 60 * 1000;      // ask "still there?" this long before closing
const WAITING_PING_GAP_MS = 10 * 60 * 1000; // at most one "customer is waiting" ping per 10 min

export interface Availability {
  enabled: boolean;
  open: boolean;
  until: Date | null;
  message: string;
  leaseMinutes: number;
}

type Row = typeof availabilitySettings.$inferSelect;

const OPEN: Availability = { enabled: false, open: true, until: null, message: DEFAULT_OFFLINE_MESSAGE, leaseMinutes: 240 };

function toState(row: Row | null | undefined, now = new Date()): Availability {
  if (!row) return OPEN;
  const until = row.available_until ? new Date(row.available_until) : null;
  return {
    enabled: row.enabled,
    open: !row.enabled || (until !== null && until > now),
    until,
    message: row.message?.trim() || DEFAULT_OFFLINE_MESSAGE,
    leaseMinutes: row.lease_minutes,
  };
}

export const istTime = (d: Date) =>
  d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

const ON_OFF_BUTTONS: InlineButton[] = [
  { text: '✅ Haan, available hoon', callback_data: 'avail:on' },
  { text: '⛔ Nahi, band rakho', callback_data: 'avail:off' },
];

async function readRow(operatorId: string): Promise<Row | null> {
  try {
    const [row] = await db.select().from(availabilitySettings).where(eq(availabilitySettings.operator_id, operatorId)).limit(1);
    return row ?? null;
  } catch {
    return null; // table not migrated yet — never block recharges because of this feature
  }
}

async function operatorName(operatorId: string): Promise<string> {
  try {
    const [op] = await db.select({ name: operators.name }).from(operators).where(eq(operators.id, operatorId)).limit(1);
    return op?.name ?? 'Website';
  } catch {
    return 'Website';
  }
}

/**
 * Current state. Also sends the "time is almost up, still there?" question
 * once per opening when it is close to running out — any page load or order
 * attempt is enough to trigger it, so no cron is needed.
 */
export async function getAvailability(operatorId: string | null | undefined): Promise<Availability> {
  if (!operatorId) return OPEN;
  const row = await readRow(operatorId);
  const state = toState(row);
  if (state.enabled && state.open && state.until && state.until.getTime() - Date.now() <= WARN_BEFORE_MS) {
    await askBeforeClosing(operatorId, state.until);
  }
  return state;
}

/** Claims the right to send a prompt (so concurrent requests don't double-send). */
async function claimPrompt(operatorId: string, notAfter: Date): Promise<boolean> {
  try {
    const claimed = await db.update(availabilitySettings)
      .set({ last_prompt_at: new Date() })
      .where(and(
        eq(availabilitySettings.operator_id, operatorId),
        or(isNull(availabilitySettings.last_prompt_at), lt(availabilitySettings.last_prompt_at, notAfter)),
      ))
      .returning({ id: availabilitySettings.operator_id });
    return claimed.length > 0;
  } catch {
    return false;
  }
}

async function askBeforeClosing(operatorId: string, until: Date) {
  if (!isTelegramConfigured()) return;
  if (!(await claimPrompt(operatorId, new Date(until.getTime() - WARN_BEFORE_MS)))) return;
  const name = escapeHtml(await operatorName(operatorId));
  await sendToAdmins(
    `⏰ <b>${name}</b>: online recharge <b>${istTime(until)}</b> par band ho jayega.\n\nAap abhi bhi available ho? Reply nahi kiya to us time ke baad customers ko maintenance message dikhega.`,
    ON_OFF_BUTTONS,
  );
}

/** Called when a customer is turned away: tells the admin someone is waiting. */
export async function notifyCustomerWaiting(operatorId: string) {
  if (!isTelegramConfigured()) return;
  if (!(await claimPrompt(operatorId, new Date(Date.now() - WAITING_PING_GAP_MS)))) return;
  const name = escapeHtml(await operatorName(operatorId));
  await sendToAdmins(
    `🛒 <b>${name}</b>: ek customer abhi online recharge karna chahta hai, lekin website band hai.\n\nAap available ho? "Haan" dabate hi recharge khul jayega.`,
    ON_OFF_BUTTONS,
  );
}

/** Explicitly asks the admin (used by the admin panel's "send test" button). */
export async function askAdminNow(operatorId: string) {
  const name = escapeHtml(await operatorName(operatorId));
  await sendToAdmins(`👋 <b>${name}</b>: aap abhi available ho? Online recharge khula rakhein?`, ON_OFF_BUTTONS);
}

/**
 * Opens (for each row's lease) or closes online recharge. With no operatorId
 * it applies to every operator that has the feature switched on — that's what
 * a Telegram reply does, since the bot belongs to the platform owner.
 * Returns the rows it changed.
 */
export async function setAvailable(on: boolean, operatorId?: string): Promise<{ operatorId: string; until: Date }[]> {
  const rows = await db.select().from(availabilitySettings).where(
    operatorId ? eq(availabilitySettings.operator_id, operatorId) : eq(availabilitySettings.enabled, true),
  );
  const now = new Date();
  const changed: { operatorId: string; until: Date }[] = [];
  for (const row of rows) {
    const until = on ? new Date(now.getTime() + row.lease_minutes * 60 * 1000) : now;
    await db.update(availabilitySettings)
      .set({ available_until: until, last_prompt_at: null, updated_at: now })
      .where(eq(availabilitySettings.operator_id, row.operator_id));
    changed.push({ operatorId: row.operator_id, until });
  }
  return changed;
}

/** Human-readable status for Telegram replies. */
export async function statusText(): Promise<string> {
  const rows = await db.select().from(availabilitySettings).where(eq(availabilitySettings.enabled, true)).catch(() => [] as Row[]);
  if (rows.length === 0) return 'Availability feature abhi kisi operator ke liye chalu nahi hai (Admin → Pending page par ON karo).';
  const lines = await Promise.all(rows.map(async (row) => {
    const s = toState(row);
    const name = escapeHtml(await operatorName(row.operator_id));
    return s.open && s.until ? `✅ <b>${name}</b>: recharge khula, ${istTime(s.until)} tak` : `⛔ <b>${name}</b>: recharge band`;
  }));
  return lines.join('\n');
}
