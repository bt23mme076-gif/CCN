// Sends an alert to the admin's Telegram via a bot. Free and instant, no
// DLT/SMS registration needed. Configure on Vercel:
//   TELEGRAM_BOT_TOKEN — from @BotFather
//   TELEGRAM_CHAT_ID   — the admin's chat id (or a group's, negative number);
//                        comma-separate several to alert more than one chat.
// Missing env vars → silently does nothing, so this never breaks a payment flow.
import crypto from 'crypto';

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function adminChatIds(): string[] {
  return (process.env.TELEGRAM_CHAT_ID || '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function isTelegramConfigured(): boolean {
  return Boolean(process.env.TELEGRAM_BOT_TOKEN) && adminChatIds().length > 0;
}

/** Calls a Bot API method. Returns the parsed body, or null on any failure. */
export async function telegramApi<T = unknown>(method: string, body: Record<string, unknown>): Promise<{ ok: boolean; result?: T; description?: string } | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return null;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    const data = await res.json();
    if (!data.ok) console.error(`Telegram ${method} failed:`, data.description);
    return data;
  } catch (error) {
    console.error(`Telegram ${method} error:`, error);
    return null;
  }
}

export type InlineButton = { text: string; callback_data: string };

/** HTML message to every admin chat, optionally with one row of inline buttons. */
export async function sendToAdmins(html: string, buttons?: InlineButton[]) {
  if (!isTelegramConfigured()) return;
  await Promise.allSettled(adminChatIds().map((chatId) => sendTelegramMessage(chatId, html, buttons)));
}

export function sendTelegramMessage(chatId: string | number, html: string, buttons?: InlineButton[]) {
  return telegramApi('sendMessage', {
    chat_id: chatId,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(buttons?.length ? { reply_markup: { inline_keyboard: [buttons] } } : {}),
  });
}

/** Secret Telegram must echo in X-Telegram-Bot-Api-Secret-Token on webhook calls. */
export function telegramWebhookSecret(): string {
  return crypto.createHmac('sha256', process.env.JWT_SECRET || '').update('telegram-webhook').digest('hex').slice(0, 48);
}

export async function sendTelegramAlert(payload: { title: string; body: string; url?: string }) {
  if (!isTelegramConfigured()) return;
  const base = (process.env.NEXT_PUBLIC_APP_URL || 'https://ccn.atyant.in').replace(/\/$/, '');
  const link = payload.url ? `${base}${payload.url.startsWith('/') ? '' : '/'}${payload.url}` : null;
  const text =
    `<b>${escapeHtml(payload.title)}</b>\n\n${escapeHtml(payload.body)}` +
    (link ? `\n\n👉 <a href="${escapeHtml(link)}">Open admin panel</a>` : '');
  await sendToAdmins(text);
}
