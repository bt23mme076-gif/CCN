import crypto from 'crypto';
import { db } from '@/lib/db';
import { isRateLimited, rateLimit } from '@/lib/rateLimit';
import { couponRedemptions, couponSettings, recharges } from '@/lib/db/schema';
import { and, eq, gte, inArray, sql } from 'drizzle-orm';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
// No 0/O, 1/I/L — the code is read off a TV screen and typed on a phone.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
// Orders in these states have really used the coupon. 'pending'/'failed' don't,
// so abandoning a checkout leaves the customer's monthly coupon unused.
export const USED_STATUSES = ['paid', 'activated', 'payment_due'];

export interface CouponTerms {
  enabled: boolean;
  percent: number;
  maxDiscountPaise: number;
}

const DEFAULT_TERMS: CouponTerms = { enabled: false, percent: 5, maxDiscountPaise: 0 };

/** Today's date in IST as YYYY-MM-DD — the coupon rolls over at IST midnight. */
export function istDate(now = new Date()): string {
  return new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** First instant (UTC) of the current IST calendar month. */
export function istMonthStart(now = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), 1) - IST_OFFSET_MS);
}

/**
 * The operator's code for a given IST date. Derived with an HMAC keyed by
 * JWT_SECRET, so it can't be predicted from outside and needs no storage.
 */
export function dailyCouponCode(operatorId: string, date = istDate()): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  const digest = crypto.createHmac('sha256', secret).update(`daily-coupon:${operatorId}:${date}`).digest();
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[digest[i] % CODE_ALPHABET.length];
  return code;
}

/** Start of the next IST day (UTC) — when today's code stops working. */
export function nextIstMidnight(now = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + 1) - IST_OFFSET_MS);
}

/**
 * Secret key in the TV overlay link (/tv/coupon?key=…). Anyone with the link
 * can read today's code, so it's only shared with whoever runs the channel.
 * Derived, not stored: it changes only if JWT_SECRET changes.
 */
export function tvOverlayKey(operatorId: string): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set');
  return crypto.createHmac('sha256', secret).update(`tv-overlay:${operatorId}`).digest('hex').slice(0, 32);
}

export function isValidTvOverlayKey(operatorId: string, key: string): boolean {
  const expected = Buffer.from(tvOverlayKey(operatorId));
  const given = Buffer.from(key);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export function normalizeCouponCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** Missing row or table (not migrated yet) reads as "coupons off". */
export async function getCouponTerms(operatorId: string | null): Promise<CouponTerms> {
  if (!operatorId) return DEFAULT_TERMS;
  try {
    const [row] = await db.select().from(couponSettings).where(eq(couponSettings.operator_id, operatorId)).limit(1);
    if (!row) return DEFAULT_TERMS;
    return { enabled: row.enabled, percent: row.discount_percent, maxDiscountPaise: row.max_discount_paise };
  } catch (error) {
    console.error('Coupon settings read failed (migration not run?):', error);
    return DEFAULT_TERMS;
  }
}

async function usedThisMonth(customerId: string): Promise<boolean> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(couponRedemptions)
    .innerJoin(recharges, eq(couponRedemptions.recharge_id, recharges.id))
    .where(and(
      eq(couponRedemptions.customer_id, customerId),
      gte(couponRedemptions.created_at, istMonthStart()),
      inArray(recharges.status, USED_STATUSES),
    ));
  return (row?.n ?? 0) > 0;
}

export type CouponCheck =
  | { ok: true; code: string; percent: number; maxDiscountPaise: number }
  | { ok: false; error: string; invalidCode?: boolean };

/** Full check: coupons on, code is today's, and this customer hasn't used one this month. */
export async function checkCoupon(operatorId: string | null, customerId: string, rawCode: string): Promise<CouponCheck> {
  const terms = await getCouponTerms(operatorId);
  if (!operatorId || !terms.enabled) return { ok: false, error: 'Coupons are not available right now.' };

  const code = normalizeCouponCode(rawCode);
  if (code !== dailyCouponCode(operatorId)) {
    return { ok: false, error: 'Invalid or expired coupon code. Check today\'s code on our channel.', invalidCode: true };
  }

  if (await usedThisMonth(customerId)) {
    return { ok: false, error: 'You have already used a coupon this month. Try again next month!' };
  }

  return { ok: true, code, percent: terms.percent, maxDiscountPaise: terms.maxDiscountPaise };
}

export async function recordCouponRedemption(input: {
  operatorId: string | null;
  customerId: string;
  rechargeId: string;
  code: string;
  percent: number;
  discountPaise: number;
}) {
  await db.insert(couponRedemptions).values({
    id: `cpn_${crypto.randomBytes(8).toString('hex')}`,
    operator_id: input.operatorId,
    customer_id: input.customerId,
    recharge_id: input.rechargeId,
    code: input.code,
    discount_percent: input.percent,
    discount_paise: input.discountPaise,
  });
}

// Wrong-code guesses are limited per IP so the 6-character code can't be
// brute-forced through the check or order endpoints.
const COUPON_FAIL_LIMIT = 10;
const COUPON_FAIL_WINDOW_MS = 10 * 60 * 1000;

/** checkCoupon plus the wrong-guess limit. Use this from every route. */
export async function checkCouponLimited(ip: string, operatorId: string | null, customerId: string, rawCode: string): Promise<CouponCheck> {
  const key = `coupon-fail:${ip}`;
  if (!isRateLimited(key, COUPON_FAIL_LIMIT).ok) {
    return { ok: false, error: 'Too many wrong coupon codes. Please try again in a few minutes.' };
  }
  const result = await checkCoupon(operatorId, customerId, rawCode);
  if (!result.ok && result.invalidCode) rateLimit(key, COUPON_FAIL_LIMIT, COUPON_FAIL_WINDOW_MS);
  return result;
}
