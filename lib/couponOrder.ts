import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { recharges } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { checkCouponLimited, recordCouponRedemption } from '@/lib/coupon';
import { couponDiscountPaise } from '@/lib/couponMath';

export interface CouponQuote {
  code: string;
  percent: number;
  discountPaise: number;
}

/**
 * For the order routes: validates an optional coupon against the plan price.
 * Returns the quote (null when no code was sent) or a 400 response to return.
 */
export async function quoteCoupon(
  rawCode: string | undefined,
  ip: string,
  operatorId: string | null,
  customerId: string,
  planPricePaise: number,
): Promise<{ quote: CouponQuote | null } | { response: NextResponse }> {
  if (!rawCode?.trim()) return { quote: null };
  const check = await checkCouponLimited(ip, operatorId, customerId, rawCode);
  if (!check.ok) return { response: NextResponse.json({ error: check.error }, { status: 400 }) };
  return {
    quote: {
      code: check.code,
      percent: check.percent,
      discountPaise: couponDiscountPaise(planPricePaise, check.percent, check.maxDiscountPaise),
    },
  };
}

/**
 * Records the redemption for an order that was just inserted at the discounted
 * price. If that fails, the order is voided — a discounted order with no
 * redemption row would dodge the once-a-month limit.
 */
export async function saveCouponForOrder(
  quote: CouponQuote,
  operatorId: string | null,
  customerId: string,
  rechargeId: string,
): Promise<NextResponse | null> {
  try {
    await recordCouponRedemption({ operatorId, customerId, rechargeId, code: quote.code, percent: quote.percent, discountPaise: quote.discountPaise });
    return null;
  } catch (error) {
    console.error('Coupon redemption insert failed:', error);
    await db.update(recharges).set({ status: 'failed' }).where(eq(recharges.id, rechargeId));
    return NextResponse.json({ error: 'Could not apply the coupon. Please try again without it.' }, { status: 500 });
  }
}
