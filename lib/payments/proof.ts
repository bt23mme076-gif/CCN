import Anthropic from '@anthropic-ai/sdk';
import crypto from 'crypto';
import { db } from '@/lib/db';
import { paymentProofs, recharges } from '@/lib/db/schema';
import { and, eq, ne, or } from 'drizzle-orm';

// Manual UPI (scan QR → pay → confirm) can't be verified by a bank callback,
// so the customer uploads the payment screenshot. Claude (Haiku 5.5) reads the UTR,
// amount, date and status off it, and we flag anything that doesn't add up:
// wrong amount, not today's payment, or a UTR already used on another order.
// The admin still makes the final call; this just makes fakes easy to spot.

export const MAX_SCREENSHOT_CHARS = 2_500_000; // ~1.8 MB image as a data URL
const IMAGE_DATA_URL = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export interface ScreenshotReading {
  isPaymentReceipt: boolean;
  status: 'success' | 'failed' | 'pending' | 'unknown';
  utr: string | null;
  amountPaise: number | null;
  date: string | null; // YYYY-MM-DD
}

export interface ProofResult {
  utr: string | null;
  aiRead: boolean;
  amountOk: boolean | null;
  dateOk: boolean | null;
  utrReused: boolean;
  status: ScreenshotReading['status'];
}

export function parseImageDataUrl(value: string): { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string } | null {
  if (value.length > MAX_SCREENSHOT_CHARS) return null;
  const m = IMAGE_DATA_URL.exec(value);
  return m ? { mediaType: m[1] as 'image/jpeg' | 'image/png' | 'image/webp', data: m[2] } : null;
}

const READING_SCHEMA = {
  type: 'object',
  properties: {
    is_payment_receipt: { type: 'boolean', description: 'true if this is a UPI / bank payment confirmation screen or receipt' },
    status: { type: 'string', enum: ['success', 'failed', 'pending', 'unknown'] },
    utr: { type: 'string', description: 'UPI transaction / UTR / reference number exactly as shown (digits only), or "" if not visible' },
    amount_rupees: { type: 'number', description: 'amount paid in rupees including paise (e.g. 349.63), or 0 if not visible' },
    date: { type: 'string', description: 'payment date as YYYY-MM-DD, or "" if not visible' },
  },
  required: ['is_payment_receipt', 'status', 'utr', 'amount_rupees', 'date'],
  additionalProperties: false,
} as const;

/** Reads a payment screenshot with Claude. Null when no API key or the read fails. */
export async function readPaymentScreenshot(dataUrl: string): Promise<ScreenshotReading | null> {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const image = parseImageDataUrl(dataUrl);
  if (!image) return null;

  try {
    const client = new Anthropic({ timeout: 30_000, maxRetries: 1 });
    // Haiku: reading a payment screen is simple, and it keeps each check to a few paise.
    // (Haiku has no server-side refusal fallback; a refusal just means "not auto-checked".)
    const response = await client.messages.create({
      model: 'claude-haiku-5-5',
      max_tokens: 4000,
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: READING_SCHEMA },
      },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } },
          {
            type: 'text',
            text:
              'This is a screenshot a customer uploaded as proof of a UPI payment (PhonePe, Google Pay, Paytm, a bank app, etc.). ' +
              'Read what it actually shows. Copy the UTR / UPI reference / transaction ID digits exactly; if several IDs are shown, ' +
              'prefer the 12-digit UPI reference / UTR. Do not guess anything that is not visible — use "" or 0 instead. ' +
              'If it is not a payment screen at all, set is_payment_receipt to false.',
          },
        ],
      }],
    });

    if (response.stop_reason === 'refusal' || response.stop_reason === 'max_tokens') return null;
    const text = response.content.find((b) => b.type === 'text');
    if (!text || text.type !== 'text') return null;
    const raw = JSON.parse(text.text) as {
      is_payment_receipt: boolean; status: ScreenshotReading['status']; utr: string; amount_rupees: number; date: string;
    };

    const utr = raw.utr.replace(/\D/g, '');
    return {
      isPaymentReceipt: raw.is_payment_receipt,
      status: raw.status,
      utr: utr.length >= 6 ? utr : null,
      amountPaise: raw.amount_rupees > 0 ? Math.round(raw.amount_rupees * 100) : null,
      date: /^\d{4}-\d{2}-\d{2}$/.test(raw.date) ? raw.date : null,
    };
  } catch (error) {
    if (error instanceof Anthropic.APIError) console.error(`Screenshot read failed (${error.status}):`, error.message);
    else console.error('Screenshot read failed:', error);
    return null;
  }
}

const istDay = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/** Was this UTR already used on a different order (as its reference or a proof)? */
async function utrUsedElsewhere(utr: string, rechargeId: string): Promise<boolean> {
  const [inRecharges] = await db.select({ id: recharges.id }).from(recharges)
    .where(and(eq(recharges.upi_reference, utr), ne(recharges.id, rechargeId))).limit(1);
  if (inRecharges) return true;
  const [inProofs] = await db.select({ id: paymentProofs.id }).from(paymentProofs)
    .where(and(or(eq(paymentProofs.utr, utr), eq(paymentProofs.typed_utr, utr)), ne(paymentProofs.recharge_id, rechargeId))).limit(1);
  return Boolean(inProofs);
}

/**
 * Reads the screenshot, runs the checks and stores everything against the
 * order (replacing an earlier proof for the same order, e.g. a re-payment).
 */
export async function recordPaymentProof(input: {
  rechargeId: string;
  operatorId: string | null;
  amountPaise: number;
  orderCreatedAt: Date;
  imageData: string;
  typedUtr: string | null;
}): Promise<ProofResult> {
  const reading = await readPaymentScreenshot(input.imageData);
  const utr = reading?.utr ?? input.typedUtr;
  const days = new Set([istDay(new Date()), istDay(input.orderCreatedAt)]);

  const result: ProofResult = {
    utr,
    aiRead: Boolean(reading?.isPaymentReceipt),
    amountOk: reading?.amountPaise != null ? reading.amountPaise === input.amountPaise : null,
    dateOk: reading?.date ? days.has(reading.date) : null,
    utrReused: utr ? await utrUsedElsewhere(utr, input.rechargeId).catch(() => false) : false,
    status: reading?.status ?? 'unknown',
  };
  if (reading && !reading.isPaymentReceipt) {
    // Not a payment screen at all — treat every check as failed.
    result.amountOk = false;
    result.dateOk = false;
  }

  const values = {
    operator_id: input.operatorId,
    image_data: input.imageData,
    utr,
    typed_utr: input.typedUtr,
    read_amount_paise: reading?.amountPaise ?? null,
    read_date: reading?.date ?? null,
    read_status: result.status,
    ai_read: result.aiRead,
    amount_ok: result.amountOk,
    date_ok: result.dateOk,
    utr_reused: result.utrReused,
    created_at: new Date(),
  };
  try {
    await db.insert(paymentProofs)
      .values({ id: `prf_${crypto.randomBytes(8).toString('hex')}`, recharge_id: input.rechargeId, ...values })
      .onConflictDoUpdate({ target: paymentProofs.recharge_id, set: values });
  } catch (error) {
    // Table not migrated yet (or a DB hiccup): never block the customer's
    // payment confirmation over the proof — the admin alert still carries the checks.
    console.error('Saving payment proof failed (has the payment_proofs migration run?):', error);
  }

  return result;
}

/** One line for the admin's Telegram / push alert. */
export function proofSummary(r: ProofResult, amountLabel: string): string {
  if (!r.aiRead) {
    return r.status === 'unknown' && r.amountOk === null
      ? '📸 Screenshot mila (AI se padha nahi gaya — khud dekh lo)'
      : '⚠️ Screenshot payment ka nahi lagta';
  }
  const parts = [
    r.amountOk === null ? '❔ Rakam nahi dikhi' : r.amountOk ? `✅ Rakam ${amountLabel} sahi` : '⚠️ Rakam alag hai',
    r.dateOk === null ? '❔ Tareekh nahi dikhi' : r.dateOk ? '✅ Aaj ki tareekh' : '⚠️ Purani tareekh',
    r.utrReused ? '⚠️ UTR pehle use ho chuka' : r.utr ? '✅ Naya UTR' : '❔ UTR nahi mila',
  ];
  if (r.status === 'failed' || r.status === 'pending') parts.push(`⚠️ Status: ${r.status}`);
  return parts.join(' · ');
}

/** True when every check passed — the admin can activate without a second look. */
export const proofLooksClean = (r: ProofResult) =>
  r.aiRead && r.amountOk === true && r.dateOk === true && !r.utrReused && Boolean(r.utr) && r.status === 'success';
