import { db } from '@/lib/db';
import { whatsappSessions } from '@/lib/db/schema';
import { and, eq, gt } from 'drizzle-orm';
import { isWhatsAppConfigured, sendWhatsAppText } from '@/lib/whatsapp';

// Kept apart from the bot (lib/whatsappBot.ts) on purpose: the admin's
// "Activate" route imports this, so it must stay small and must never throw —
// a WhatsApp problem can't be allowed to affect activating a recharge.

const WINDOW_MS = 23 * 60 * 60 * 1000; // WhatsApp allows free-form replies for 24h after the customer's last message

/** Tells the customer on WhatsApp (e.g. "plan activated") if they used the bot in the last day. */
export async function notifyCustomerOnWhatsApp(customerId: string, text: string): Promise<void> {
  try {
    if (!isWhatsAppConfigured()) return;
    const recent = await db.select({ wa_id: whatsappSessions.wa_id }).from(whatsappSessions).where(and(
      eq(whatsappSessions.customer_id, customerId),
      gt(whatsappSessions.last_inbound_at, new Date(Date.now() - WINDOW_MS)),
    ));
    await Promise.allSettled(recent.map((r) => sendWhatsAppText(r.wa_id, text)));
  } catch (error) {
    console.error('WhatsApp customer notify failed:', error);
  }
}
