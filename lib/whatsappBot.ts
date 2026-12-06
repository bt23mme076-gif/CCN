import QRCode from 'qrcode';
import sharp from 'sharp';
import { db } from '@/lib/db';
import { customers, customerPriceOverrides, paymentProofs, plans, recharges, whatsappSessions } from '@/lib/db/schema';
import { and, asc, desc, eq, gt, isNull } from 'drizzle-orm';
import { getOperatorBySubdomain } from '@/lib/db/tenant';
import { findCustomerByStbOrMobile } from '@/lib/guestLookup';
import { getCustomerConnections, resolveConnection } from '@/lib/connections';
import { getAvailability, notifyCustomerWaiting } from '@/lib/availability';
import { getRechargePauses } from '@/lib/rechargePause';
import { msoForStb } from '@/lib/mso';
import { buildUpiLink, upiPayeeId, withUniquePaise } from '@/lib/payments/upi';
import { recordPaymentProof, proofSummary } from '@/lib/payments/proof';
import { clearDue } from '@/lib/payments/clearDue';
import { notifyAdmin } from '@/lib/push';
import { formatCurrency, formatDisplayEndDate, generateOrderId } from '@/lib/utils';
import {
  isWhatsAppConfigured,
  downloadWhatsAppMedia,
  sendWhatsAppButtons,
  sendWhatsAppImage,
  sendWhatsAppList,
  sendWhatsAppText,
  uploadWhatsAppImage,
} from '@/lib/whatsapp';

// The WhatsApp recharge bot. A customer messages the business number →
// picks a connection and a plan from a list → gets a UPI QR for an amount
// with unique paise → pays → sends the payment screenshot back in the chat.
// The screenshot goes through the same AI checks as the website, the order
// becomes "paid", and the admin activates it as usual (the customer is told
// on WhatsApp when it's activated). Every reply here is inside the 24-hour
// window the customer's own message opens, so none of them cost anything.

export interface InboundMessage {
  id: string;
  from: string;
  type: string;
  text?: { body?: string };
  interactive?: { list_reply?: { id: string }; button_reply?: { id: string } };
  image?: { id: string };
}

type Session = typeof whatsappSessions.$inferSelect;
type Customer = typeof customers.$inferSelect;

const DAY_MS = 24 * 60 * 60 * 1000;
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
const MENU_BUTTON = [{ id: 'menu', title: '📺 Recharge karein' }];

/* ---------------- session + lookups ---------------- */

async function loadSession(waId: string): Promise<Session | null> {
  const [row] = await db.select().from(whatsappSessions).where(eq(whatsappSessions.wa_id, waId)).limit(1);
  return row ?? null;
}

async function saveSession(waId: string, patch: Partial<Omit<Session, 'wa_id'>>) {
  const values = { ...patch, updated_at: new Date() };
  await db.insert(whatsappSessions).values({ wa_id: waId, ...values })
    .onConflictDoUpdate({ target: whatsappSessions.wa_id, set: values });
}

async function loadCustomer(id: string): Promise<Customer | null> {
  const [row] = await db.select().from(customers).where(and(eq(customers.id, id), isNull(customers.deleted_at))).limit(1);
  return row ?? null;
}

// WhatsApp sends 919876543210; customers are stored with the 10-digit number.
async function customerByWhatsAppNumber(waId: string): Promise<Customer | null> {
  const mobile = waId.replace(/\D/g, '').slice(-10);
  if (mobile.length !== 10) return null;
  const [row] = await db.select().from(customers).where(and(eq(customers.mobile, mobile), isNull(customers.deleted_at))).limit(1);
  return row ?? null;
}

// The bot's number belongs to one operator; strangers are looked up there.
function botOperator() {
  return getOperatorBySubdomain(process.env.WHATSAPP_OPERATOR_SUBDOMAIN || process.env.DEFAULT_OPERATOR_SUBDOMAIN || 'ccn');
}

/** Online recharge closed (admin unavailable) or this STB's MSO paused → message to send, else null. */
async function closedMessage(customer: Customer, stb: string | null): Promise<string | null> {
  const availability = await getAvailability(customer.operator_id);
  if (!availability.open) {
    if (customer.operator_id) await notifyCustomerWaiting(customer.operator_id);
    return `🛠️ ${availability.message}`;
  }
  if (stb) {
    const pause = (await getRechargePauses(customer.operator_id))[msoForStb(stb)];
    if (pause.paused) return `⛔ ${pause.message}`;
  }
  return null;
}

/* ---------------- entry point ---------------- */

export async function handleWhatsAppMessage(msg: InboundMessage) {
  const waId = msg.from;
  const session = await loadSession(waId);
  if (session?.last_message_id === msg.id) return; // Meta retried a webhook we already handled
  await saveSession(waId, { last_message_id: msg.id, last_inbound_at: new Date() });

  const text = msg.text?.body?.trim() ?? '';
  const choice = msg.interactive?.list_reply?.id ?? msg.interactive?.button_reply?.id ?? null;

  // 1. Who is this? Their WhatsApp number, an earlier answer, or ask for STB / mobile.
  let customer = session?.customer_id ? await loadCustomer(session.customer_id) : null;
  if (!customer) customer = await customerByWhatsAppNumber(waId);

  if (!customer) {
    if (session?.state === 'ask_identity' && text) {
      const operator = await botOperator();
      const match = operator ? await findCustomerByStbOrMobile(text, operator.id) : null;
      if (!match) {
        await sendWhatsAppText(waId, 'Ye STB / mobile number hamare record mein nahi mila 😕\nKripya sahi STB number ya registered mobile number dobara bhejein.');
        return;
      }
      customer = await loadCustomer(match.customerId);
      if (!customer) return;
      await saveSession(waId, { customer_id: customer.id, connection_id: match.connectionId ?? 'primary', state: 'idle' });
    } else {
      await saveSession(waId, { state: 'ask_identity' });
      await sendWhatsAppText(waId, 'Namaste! 🙏 Online recharge ke liye apna *STB number* ya *registered mobile number* bhejein.');
      return;
    }
  } else if (session?.customer_id !== customer.id) {
    await saveSession(waId, { customer_id: customer.id });
  }

  const current = await loadSession(waId);

  // 2. What do they want?
  if (msg.type === 'image' && msg.image?.id) return handleScreenshot(waId, current, customer, msg.image.id);
  if (choice?.startsWith('conn:')) {
    const connectionId = choice.slice(5);
    await saveSession(waId, { connection_id: connectionId });
    return showPlans(waId, customer, connectionId);
  }
  if (choice?.startsWith('plan:')) return createOrder(waId, customer, current?.connection_id ?? 'primary', choice.slice(5));

  const lower = text.toLowerCase();
  const digits = text.replace(/[\s-]/g, '');
  if (current?.state === 'awaiting_utr' && /^\d{6,30}$/.test(digits)) return saveTypedUtr(waId, current, customer, digits);
  if (current?.state === 'awaiting_utr' && !choice && lower !== 'menu' && lower !== 'recharge') {
    await sendWhatsAppText(waId, 'Kripya sirf *UTR / Reference number* (ankon mein) type karein — ye UPI app ke payment receipt mein dikhta hai.');
    return;
  }
  if (['status', 'plan', 'expiry', 'validity'].includes(lower)) return sendStatus(waId, customer);
  if (current?.state === 'awaiting_screenshot' && /^\d{6,}$/.test(text.replace(/\s/g, ''))) {
    await sendWhatsAppText(waId, 'Dhanyavaad! UTR ke saath payment ka *screenshot* bhi bhejein 📸 — screenshot se hi hum payment check karte hain.');
    return;
  }
  if (current?.state === 'awaiting_screenshot' && !choice && lower !== 'menu' && lower !== 'recharge') {
    await sendWhatsAppButtons(waId, 'Payment karne ke baad uska *screenshot* yahin bhejein 📸\nNaya plan chunna hai to neeche dabayein.', MENU_BUTTON);
    return;
  }
  return start(waId, customer);
}

/* ---------------- steps ---------------- */

async function start(waId: string, customer: Customer) {
  const closed = await closedMessage(customer, null);
  if (closed) {
    await sendWhatsAppText(waId, closed);
    return;
  }
  const connections = await getCustomerConnections(customer.id);
  if (connections.length > 1) {
    await saveSession(waId, { state: 'idle' });
    await sendWhatsAppList(
      waId,
      `Namaste ${firstName(customer.name)} ji! 🙏\nKis connection ka recharge karna hai?`,
      'Connection chunein',
      'Aapke connections',
      connections.map((c) => ({
        id: `conn:${c.id}`,
        title: c.label || (c.isPrimary ? 'Main connection' : 'Connection'),
        description: `STB ${c.stb_number}${c.area ? ` • ${c.area}` : ''}`,
      })),
    );
    return;
  }
  return showPlans(waId, customer, 'primary');
}

async function showPlans(waId: string, customer: Customer, connectionId: string) {
  const conn = await resolveConnection(customer.id, connectionId);
  if (!conn) return start(waId, customer);
  const closed = await closedMessage(customer, conn.stb_number);
  if (closed) {
    await sendWhatsAppText(waId, closed);
    return;
  }

  const [available, overrides] = await Promise.all([
    db.select().from(plans)
      .where(and(eq(plans.is_active, true), customer.operator_id ? eq(plans.operator_id, customer.operator_id) : undefined))
      .orderBy(asc(plans.price)),
    db.select().from(customerPriceOverrides).where(eq(customerPriceOverrides.customer_id, customer.id)),
  ]);
  const priceFor = new Map(overrides.map((o) => [o.plan_id, o.custom_price]));
  const list = available.filter((p) => p.price !== 100).slice(0, 10); // ₹1 = hidden test plan

  if (list.length === 0) {
    await sendWhatsAppText(waId, 'Abhi koi plan uplabdh nahi hai. Kripya thodi der baad try karein.');
    return;
  }

  await saveSession(waId, { state: 'idle', connection_id: connectionId });
  const due = customer.outstanding_balance > 0 ? `\n\n⚠️ Aapka ₹${customer.outstanding_balance} baaki hai — wo isi payment mein jud jayega.` : '';
  await sendWhatsAppList(
    waId,
    `Namaste ${firstName(customer.name)} ji! 🙏\nSTB: ${conn.stb_number}\n\nApna plan chunein 👇${due}`,
    'Plan chunein',
    'Plans',
    list.map((p) => ({
      id: `plan:${p.id}`,
      title: p.name,
      description: `${formatCurrency(priceFor.get(p.id) ?? p.price)} • ${p.duration_days} din`,
    })),
  );
}

async function createOrder(waId: string, customer: Customer, connectionId: string, planId: string) {
  const conn = await resolveConnection(customer.id, connectionId);
  if (!conn) return start(waId, customer);
  const closed = await closedMessage(customer, conn.stb_number);
  if (closed) {
    await sendWhatsAppText(waId, closed);
    return;
  }

  const [plan] = await db.select().from(plans)
    .where(and(eq(plans.id, planId), eq(plans.is_active, true), customer.operator_id ? eq(plans.operator_id, customer.operator_id) : undefined))
    .limit(1);
  if (!plan) {
    await sendWhatsAppText(waId, 'Ye plan ab uplabdh nahi hai. Kripya dobara chunein.');
    return showPlans(waId, customer, connectionId);
  }
  const [override] = await db.select().from(customerPriceOverrides)
    .where(and(eq(customerPriceOverrides.customer_id, customer.id), eq(customerPriceOverrides.plan_id, plan.id)))
    .limit(1);

  const planPrice = override?.custom_price ?? plan.price;
  const duePaise = customer.outstanding_balance > 0 ? customer.outstanding_balance * 100 : 0;
  const amount = withUniquePaise(planPrice + duePaise); // the bot is always manual UPI

  // Drop older unpaid attempts for the same plan + connection.
  await db.update(recharges).set({ status: 'failed' }).where(and(
    eq(recharges.customer_id, customer.id),
    eq(recharges.plan_id, plan.id),
    conn.connectionId ? eq(recharges.connection_id, conn.connectionId) : isNull(recharges.connection_id),
    eq(recharges.status, 'pending'),
  ));

  const rechargeId = generateOrderId();
  await db.insert(recharges).values({
    id: rechargeId,
    operator_id: customer.operator_id,
    customer_id: customer.id,
    connection_id: conn.connectionId,
    plan_id: plan.id,
    plan_name: plan.name,
    amount,
    due_amount_paise: duePaise,
    status: 'pending',
  });
  await saveSession(waId, { state: 'awaiting_screenshot', recharge_id: rechargeId, connection_id: connectionId });

  const amountLabel = formatCurrency(amount);
  const upiLink = buildUpiLink(amount, `${customer.name} - ${plan.name}`);
  const steps =
    `🧾 *${plan.name}* — *${amountLabel}*\nSTB: ${conn.stb_number}${duePaise ? `\n(Ismein ₹${customer.outstanding_balance} baaki bhi shamil hai)` : ''}\n\n` +
    `1️⃣ Is QR ko save karein aur PhonePe / Google Pay / Paytm mein *"Scan from gallery"* se pay karein — ya UPI ID *${upiPayeeId()}* par *bilkul ${amountLabel}* bhejein.\n` +
    `2️⃣ Payment hone ke baad uska *screenshot yahin bhejein* 📸`;

  try {
    const png = await QRCode.toBuffer(upiLink, { width: 640, margin: 2 });
    const mediaId = await uploadWhatsAppImage(new Uint8Array(png), 'image/png');
    if (mediaId && (await sendWhatsAppImage(waId, mediaId, steps))) return;
  } catch (error) {
    console.error('WhatsApp QR send failed:', error);
  }
  await sendWhatsAppText(waId, steps.replace('Is QR ko save karein aur PhonePe / Google Pay / Paytm mein *"Scan from gallery"* se pay karein — ya UPI', 'UPI'));
}

async function handleScreenshot(waId: string, session: Session | null, customer: Customer, mediaId: string) {
  if (!session?.recharge_id || session.state !== 'awaiting_screenshot') {
    if (session?.state === 'paid') {
      await sendWhatsAppText(waId, 'Aapka screenshot pehle hi mil chuka hai 👍 Plan chalu hote hi hum yahin bata denge.');
    } else {
      await sendWhatsAppButtons(waId, 'Pehle plan chunein, phir payment karke screenshot bhejein.', MENU_BUTTON);
    }
    return;
  }

  const [recharge] = await db.select().from(recharges)
    .where(and(eq(recharges.id, session.recharge_id), eq(recharges.customer_id, customer.id))).limit(1);
  if (!recharge || (recharge.status !== 'pending' && recharge.status !== 'payment_due')) {
    await saveSession(waId, { state: 'idle', recharge_id: null });
    await sendWhatsAppButtons(waId, 'Ye order pehle hi process ho chuka hai. Naya recharge karna hai?', MENU_BUTTON);
    return;
  }

  const media = await downloadWhatsAppMedia(mediaId);
  if (!media || !media.mime.startsWith('image/')) {
    await sendWhatsAppText(waId, 'Screenshot khul nahi paya 😕 Kripya dobara bhejein.');
    return;
  }
  let imageData: string;
  try {
    const jpeg = await sharp(media.bytes).rotate()
      .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 80 }).toBuffer();
    imageData = `data:image/jpeg;base64,${jpeg.toString('base64')}`;
  } catch {
    await sendWhatsAppText(waId, 'Ye photo padhi nahi ja saki 😕 Kripya payment ka screenshot dobara bhejein.');
    return;
  }

  const proof = await recordPaymentProof({
    rechargeId: recharge.id,
    operatorId: recharge.operator_id,
    amountPaise: recharge.amount,
    orderCreatedAt: new Date(recharge.created_at),
    imageData,
    typedUtr: null,
  });

  // Clearly not a payment screen → ask again instead of marking it paid.
  if (!proof.aiRead && proof.amountOk === false) {
    await sendWhatsAppText(waId, 'Ye payment ka screenshot nahi lag raha 🤔\nKripya UPI app ka woh screen bhejein jismein *rakam, tareekh aur UTR* dikhe.');
    return;
  }

  await db.update(recharges)
    .set({ status: 'paid', upi_reference: proof.utr ?? 'screenshot', paid_at: new Date() })
    .where(eq(recharges.id, recharge.id));
  await clearDue(customer.id, recharge.due_amount_paise);
  // No UTR read off the image → ask the customer to type it, so the admin portal always gets one.
  await saveSession(waId, { state: proof.utr ? 'paid' : 'awaiting_utr' });

  const amountLabel = formatCurrency(recharge.amount);
  await notifyAdmin(recharge.operator_id, {
    title: '💳 WhatsApp UPI Payment — Verify & Activate',
    body: `${customer.name} paid ${amountLabel} for ${recharge.plan_name} on WhatsApp${proof.utr ? ` (UTR: ${proof.utr})` : ''}.\n${proofSummary(proof, amountLabel)}\nConfirm in PhonePe Business, then activate.`,
    url: '/admin/pending',
    tag: `recharge-${recharge.id}`,
  });

  if (!proof.utr) {
    await sendWhatsAppText(
      waId,
      `🙏 Screenshot mil gaya! Usmein *UTR / Reference number* saaf nahi dikh raha.\nKripya UPI app mein dikhne wala *12 ankon ka UTR number* yahin type kar dein.`,
    );
    return;
  }
  await sendWhatsAppText(
    waId,
    `🎉 Dhanyavaad ${firstName(customer.name)} ji! ${amountLabel} ka payment mil gaya (UTR: ${proof.utr}).\nHum payment check karke aapka *${recharge.plan_name}* plan jaldi chalu kar denge — chalu hote hi yahin bata denge. 📺`,
  );
}

/** The customer typed the UTR the AI couldn't read off their screenshot. */
async function saveTypedUtr(waId: string, session: Session, customer: Customer, utr: string) {
  if (!session.recharge_id) return start(waId, customer);
  const [recharge] = await db.update(recharges)
    .set({ upi_reference: utr })
    .where(and(eq(recharges.id, session.recharge_id), eq(recharges.customer_id, customer.id)))
    .returning();
  if (!recharge) return start(waId, customer);
  try {
    await db.update(paymentProofs).set({ utr, typed_utr: utr }).where(eq(paymentProofs.recharge_id, recharge.id));
  } catch {
    // proof table missing — the UTR is already on the order itself
  }
  await saveSession(waId, { state: 'paid' });

  await notifyAdmin(recharge.operator_id, {
    title: '🧾 UTR received on WhatsApp',
    body: `${customer.name} — ${recharge.plan_name} ${formatCurrency(recharge.amount)}: UTR ${utr}. Check it in PhonePe Business, then activate.`,
    url: '/admin/pending',
    tag: `recharge-${recharge.id}`,
  });
  await sendWhatsAppText(
    waId,
    `✅ Dhanyavaad! UTR ${utr} mil gaya.\nHum payment check karke aapka *${recharge.plan_name}* plan jaldi chalu kar denge — chalu hote hi yahin bata denge. 📺`,
  );
}

async function sendStatus(waId: string, customer: Customer) {
  const [latest] = await db.select({ plan_name: recharges.plan_name, expires_at: recharges.expires_at })
    .from(recharges)
    .where(and(eq(recharges.customer_id, customer.id), eq(recharges.status, 'activated'), gt(recharges.expires_at, new Date())))
    .orderBy(desc(recharges.expires_at))
    .limit(1);
  const body = latest?.expires_at
    ? `📺 Aapka *${latest.plan_name}* plan *${formatDisplayEndDate(latest.expires_at)}* tak chalu hai.`
    : '📺 Abhi aapka koi plan chalu nahi hai.';
  await sendWhatsAppButtons(waId, body, MENU_BUTTON);
}

/**
 * Tells the customer on WhatsApp (e.g. "plan activated") if they talked to
 * the bot in the last ~day — WhatsApp only allows free-form messages inside
 * that window. Never throws.
 */
export async function notifyCustomerOnWhatsApp(customerId: string, text: string) {
  if (!isWhatsAppConfigured()) return;
  try {
    const recent = await db.select({ wa_id: whatsappSessions.wa_id }).from(whatsappSessions).where(and(
      eq(whatsappSessions.customer_id, customerId),
      gt(whatsappSessions.last_inbound_at, new Date(Date.now() - DAY_MS + 60 * 60 * 1000)),
    ));
    await Promise.allSettled(recent.map((r) => sendWhatsAppText(r.wa_id, text)));
  } catch (error) {
    console.error('WhatsApp customer notify failed:', error);
  }
}
