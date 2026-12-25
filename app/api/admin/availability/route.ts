import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminAuth } from '@/lib/auth';
import { db } from '@/lib/db';
import { availabilitySettings } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { askAdminNow, DEFAULT_OFFLINE_MESSAGE, getAvailability, setAvailable } from '@/lib/availability';
import { isTelegramConfigured, telegramApi, telegramWebhookSecret } from '@/lib/telegram';
import { sendGoodMorning } from '@/lib/morning';

export const dynamic = 'force-dynamic';

const MIGRATION_HINT = 'Availability table is missing. Ask the super admin to run migrations.';

function unauthorized(error: unknown) {
  return error instanceof Error && error.message === 'Unauthorized'
    ? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    : null;
}

export async function GET(request: NextRequest) {
  try {
    const admin = await requireAdminAuth();
    let row: typeof availabilitySettings.$inferSelect | undefined;
    try {
      [row] = await db.select().from(availabilitySettings).where(eq(availabilitySettings.operator_id, admin.operatorId)).limit(1);
    } catch {
      return NextResponse.json({ error: MIGRATION_HINT }, { status: 503 });
    }
    const state = await getAvailability(admin.operatorId);

    // Telegram doesn't follow redirects, so a webhook left on an old domain
    // looks registered but never delivers. A different host is only fine
    // (another operator's domain) while Telegram reports no delivery error.
    let webhookConnected = false;
    let webhookHost: string | null = null;
    let webhookError: { message: string; at: string | null } | null = null;
    if (isTelegramConfigured()) {
      const info = await telegramApi<{ url?: string; last_error_message?: string; last_error_date?: number }>('getWebhookInfo', {});
      const hook = info?.result;
      if (hook?.url && URL.canParse(hook.url)) {
        const url = new URL(hook.url);
        webhookHost = url.host;
        webhookConnected = url.pathname === '/api/telegram/webhook'
          && (url.host === request.nextUrl.host || !hook.last_error_message);
      }
      if (hook?.last_error_message) {
        webhookError = {
          message: hook.last_error_message,
          at: hook.last_error_date ? new Date(hook.last_error_date * 1000).toISOString() : null,
        };
      }
    }

    return NextResponse.json({
      enabled: state.enabled,
      open: state.open,
      until: state.until,
      message: row?.message ?? '',
      defaultMessage: DEFAULT_OFFLINE_MESSAGE,
      leaseMinutes: state.leaseMinutes,
      telegramConfigured: isTelegramConfigured(),
      webhookConnected,
      webhookHost,
      webhookError,
      origin: request.nextUrl.origin,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const u = unauthorized(error); if (u) return u;
    console.error('Availability GET error:', error);
    return NextResponse.json({ error: 'Failed to load' }, { status: 500 });
  }
}

const settingsSchema = z.object({
  enabled: z.boolean(),
  message: z.string().max(400),
  leaseMinutes: z.number().int().min(30).max(24 * 60),
});

export async function PUT(request: NextRequest) {
  try {
    const admin = await requireAdminAuth();
    const { enabled, message, leaseMinutes } = settingsSchema.parse(await request.json());
    const [before] = await db.select().from(availabilitySettings).where(eq(availabilitySettings.operator_id, admin.operatorId)).limit(1);

    const values = { enabled, message: message.trim() || null, lease_minutes: leaseMinutes, updated_at: new Date() };
    await db.insert(availabilitySettings)
      .values({ operator_id: admin.operatorId, ...values })
      .onConflictDoUpdate({ target: availabilitySettings.operator_id, set: values });

    // Switching the feature on from the panel means the admin is clearly here
    // right now, so start with recharge open instead of instantly closed.
    if (enabled && !before?.enabled) await setAvailable(true, admin.operatorId);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.errors[0].message }, { status: 400 });
    const u = unauthorized(error); if (u) return u;
    console.error('Availability PUT error:', error);
    return NextResponse.json({ error: `Failed to save. ${MIGRATION_HINT}` }, { status: 500 });
  }
}

const actionSchema = z.object({ action: z.enum(['on', 'off', 'connect', 'test', 'morning']) });

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdminAuth();
    const { action } = actionSchema.parse(await request.json());

    if (action === 'on' || action === 'off') {
      const changed = await setAvailable(action === 'on', admin.operatorId);
      if (changed.length === 0) return NextResponse.json({ error: 'Save the settings first.' }, { status: 400 });
      return NextResponse.json({ success: true, until: changed[0].until });
    }

    if (!isTelegramConfigured()) {
      return NextResponse.json({ error: 'TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not set on the server.' }, { status: 400 });
    }

    if (action === 'connect') {
      // Points the bot's incoming messages at this site. Safe to repeat.
      const res = await telegramApi('setWebhook', {
        url: `${request.nextUrl.origin}/api/telegram/webhook`,
        secret_token: telegramWebhookSecret(),
        allowed_updates: ['message', 'callback_query'],
        drop_pending_updates: true,
      });
      if (!res?.ok) return NextResponse.json({ error: `Telegram refused: ${res?.description ?? 'no response'}` }, { status: 502 });
      return NextResponse.json({ success: true });
    }

    if (action === 'morning') {
      await sendGoodMorning();
      return NextResponse.json({ success: true });
    }

    await askAdminNow(admin.operatorId);
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.errors[0].message }, { status: 400 });
    const u = unauthorized(error); if (u) return u;
    console.error('Availability POST error:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
