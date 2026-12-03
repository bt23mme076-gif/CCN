import { db } from '@/lib/db';
import { availabilitySettings } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { isTelegramConfigured, sendToAdmins } from '@/lib/telegram';
import { istTime } from '@/lib/availability';

// The admin's good-morning message: a greeting, the thought of the day, and —
// when the Telegram availability switch is on — today's "open online recharge?"
// question with Haan / Nahi buttons. Sent by the daily cron (vercel.json).

const THOUGHTS = [
  'हर सुबह एक नया मौका है — कल जो नहीं हुआ, वो आज हो सकता है।',
  'छोटे-छोटे कदम भी मंज़िल तक पहुँचा देते हैं, बस चलते रहना ज़रूरी है।',
  'ग्राहक की मुस्कान ही सबसे अच्छी कमाई है।',
  'मेहनत का कोई शॉर्टकट नहीं होता, पर उसका फल हमेशा मीठा होता है।',
  'जो आज की शुरुआत अच्छे मन से करता है, उसका पूरा दिन अच्छा जाता है।',
  'मुश्किलें हमें रोकने नहीं, मज़बूत बनाने आती हैं।',
  'भरोसा एक दिन में नहीं बनता — हर दिन की ईमानदारी से बनता है।',
  'आज का काम आज करो, कल नया मौका लेकर आएगा।',
  'सोच बड़ी रखो, शुरुआत छोटी करो, और रुको मत।',
  'जो सीखना नहीं छोड़ता, वो कभी पीछे नहीं रहता।',
  'धैर्य और लगन से हर काम आसान हो जाता है।',
  'हर ग्राहक एक नया रिश्ता है — उसे प्यार से निभाओ।',
  'गलतियाँ बताती हैं कि आप कोशिश कर रहे हो।',
  'अपनी तुलना दूसरों से नहीं, अपने कल से करो।',
  'सकारात्मक सोच से आधी मुश्किलें वैसे ही हल हो जाती हैं।',
  'सफलता रोज़ के छोटे-छोटे प्रयासों का जोड़ है।',
  'जिस काम में मन लगाओ, वो काम खुद बोलने लगता है।',
  'समय सबसे कीमती पूँजी है — इसे सही काम में लगाओ।',
  'आज थोड़ा बेहतर, कल थोड़ा और बेहतर — यही तरक्की है।',
  'मुस्कुराकर की गई शुरुआत दिन को हल्का बना देती है।',
  'मंज़िल उन्हीं को मिलती है जिनके सपनों में जान होती है।',
  'हार तब होती है जब हम कोशिश करना छोड़ देते हैं।',
  'अच्छी सेवा सबसे अच्छा विज्ञापन है।',
  'जो बदल नहीं सकते उसकी चिंता छोड़ो, जो कर सकते हो उस पर ध्यान दो।',
  'हर दिन कुछ नया सीखो, हर दिन कुछ अच्छा करो।',
  'मेहनत इतनी खामोशी से करो कि सफलता शोर मचा दे।',
  'एक अच्छा विचार पूरा दिन बदल सकता है।',
  'ईमानदारी से कमाया एक रुपया भी सुकून देता है।',
  'जो दूसरों की मदद करता है, उसकी मदद भगवान करता है।',
  'खुद पर भरोसा रखो — आधी जीत वहीं हो जाती है।',
  'आज का दिन आपकी मेहनत का इंतज़ार कर रहा है।',
  'सपने देखो, योजना बनाओ, और फिर पूरे दिल से जुट जाओ।',
  'छोटा काम कोई नहीं होता, छोटी सोच होती है।',
  'शांत मन से लिया गया फैसला अक्सर सबसे सही होता है।',
  'हर सुबह खुद से कहो — आज मैं अपना सबसे अच्छा दूँगा।',
  'जो वक्त की कद्र करता है, वक्त उसकी कद्र करता है।',
  'मुश्किल रास्ते अक्सर खूबसूरत मंज़िलों तक ले जाते हैं।',
  'आपकी लगन ही आपकी सबसे बड़ी ताकत है।',
  'धन्यवाद कहना सीखो — ये हर रिश्ते को मज़बूत करता है।',
  'जो आज बोओगे, वही कल काटोगे — तो आज अच्छा बोओ।',
];

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** A different thought every day, cycling through the list. */
export function thoughtOfTheDay(now = new Date()): string {
  const istDay = Math.floor((now.getTime() + IST_OFFSET_MS) / DAY_MS);
  return THOUGHTS[istDay % THOUGHTS.length];
}

export async function sendGoodMorning(): Promise<{ sent: boolean; reason?: string }> {
  if (!isTelegramConfigured()) return { sent: false, reason: 'Telegram is not configured' };

  const dateLabel = new Date().toLocaleDateString('hi-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  let text = `🌅 <b>सुप्रभात! Good Morning</b> ☀️\n${dateLabel}\n\n💡 <b>आज का सुविचार</b>\n<i>${thoughtOfTheDay()}</i>`;

  // Only ask about recharge if the availability switch is on somewhere.
  let rows: (typeof availabilitySettings.$inferSelect)[] = [];
  try {
    rows = await db.select().from(availabilitySettings).where(eq(availabilitySettings.enabled, true));
  } catch {
    rows = []; // table not migrated yet — still send the greeting
  }

  if (rows.length === 0) {
    await sendToAdmins(text);
    return { sent: true };
  }

  const now = new Date();
  const openUntil = rows
    .map((r) => (r.available_until ? new Date(r.available_until) : null))
    .filter((d): d is Date => d !== null && d > now)
    .sort((a, b) => a.getTime() - b.getTime())[0];

  text += openUntil
    ? `\n\n✅ Online recharge abhi khula hai (${istTime(openUntil)} tak). Aaj ke liye phir se time badhana hai?`
    : '\n\n🛒 Online recharge abhi <b>band</b> hai. Aaj ka din shuru karein — recharge kholna hai?';

  await sendToAdmins(text, [
    { text: '✅ Haan, khol do', callback_data: 'avail:on' },
    { text: '⛔ Abhi nahi', callback_data: 'avail:off' },
  ]);
  return { sent: true };
}
