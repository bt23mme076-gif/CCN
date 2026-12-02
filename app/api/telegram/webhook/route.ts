import { NextRequest, NextResponse } from 'next/server';
import { adminChatIds, telegramApi, telegramWebhookSecret, sendTelegramMessage } from '@/lib/telegram';
import { istTime, setAvailable, statusText } from '@/lib/availability';

export const dynamic = 'force-dynamic';

// Telegram calls this for every message / button press sent to the bot.
// Only the admin chats in TELEGRAM_CHAT_ID can change anything; everyone
// else is ignored. Telegram must get a 200 or it keeps retrying.

const YES = ['haan', 'han', 'ha', 'haa', 'yes', 'y', 'on', '/on', 'ok', 'available', 'chalu', '👍', '✅'];
const NO = ['nahi', 'nhi', 'na', 'no', 'n', 'off', '/off', 'band', 'offline', '⛔'];
const STATUS = ['status', '/status', 'kya haal', 'state'];

type Action = 'on' | 'off' | 'status' | 'help';

function parseText(raw: string): Action {
  const text = raw.trim().toLowerCase().replace(/[.!?]+$/, '');
  if (YES.includes(text)) return 'on';
  if (NO.includes(text)) return 'off';
  if (STATUS.includes(text)) return 'status';
  return 'help';
}

const HELP =
  'Main aapke online recharge ka switch hoon 🙂\n\n' +
  '• <b>haan</b> / /on — recharge kholo\n' +
  '• <b>nahi</b> / /off — recharge band karo\n' +
  '• <b>status</b> — abhi kya chal raha hai';

const ok = () => NextResponse.json({ ok: true });

export async function POST(request: NextRequest) {
  if (request.headers.get('x-telegram-bot-api-secret-token') !== telegramWebhookSecret()) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let update: {
    message?: { chat?: { id?: number }; text?: string };
    callback_query?: { id: string; data?: string; message?: { chat?: { id?: number } } };
  };
  try {
    update = await request.json();
  } catch {
    return ok();
  }

  const chatId = update.message?.chat?.id ?? update.callback_query?.message?.chat?.id;
  if (chatId === undefined || !adminChatIds().includes(String(chatId))) return ok();

  let action: Action;
  if (update.callback_query) {
    const data = update.callback_query.data;
    action = data === 'avail:on' ? 'on' : data === 'avail:off' ? 'off' : 'status';
    await telegramApi('answerCallbackQuery', { callback_query_id: update.callback_query.id });
  } else if (update.message?.text) {
    action = parseText(update.message.text);
  } else {
    return ok();
  }

  try {
    if (action === 'on' || action === 'off') {
      const changed = await setAvailable(action === 'on');
      if (changed.length === 0) {
        await sendTelegramMessage(chatId, 'Availability feature abhi chalu nahi hai. Admin → Pending page par "Telegram availability" ON karo.');
      } else if (action === 'on') {
        const until = changed.map((c) => c.until).sort((a, b) => a.getTime() - b.getTime())[0];
        await sendTelegramMessage(chatId, `✅ Online recharge <b>khul gaya</b> — ${istTime(until)} tak.\nUsse 20 min pehle main phir poochunga.`);
      } else {
        await sendTelegramMessage(chatId, '⛔ Online recharge <b>band</b> kar diya. Customers ko maintenance message dikhega.\nWapas kholne ke liye <b>haan</b> likho.');
      }
    } else if (action === 'status') {
      await sendTelegramMessage(chatId, await statusText());
    } else {
      await sendTelegramMessage(chatId, HELP);
    }
  } catch (error) {
    console.error('Telegram webhook error:', error);
    await sendTelegramMessage(chatId, 'Kuch gadbad ho gayi 😕 Admin panel se try karo.');
  }
  return ok();
}
