import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { plans, recharges, customerPriceOverrides, customerPlanDiscounts } from '@/lib/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { generateOrderId } from '@/lib/utils';
import { z } from 'zod';
import { calcDurationPricing, isValidMonths } from '@/lib/planDuration';
import { findCustomerByStbOrMobile } from '@/lib/guestLookup';
import { buildUpiLink, withUniquePaise } from '@/lib/payments/upi';
import { buildPayuTxnParams, isPayuEnabled } from '@/lib/payments/payu';
import { rechargesPausedResponse } from '@/lib/rechargePause';
import { getCurrentOperator } from '@/lib/db/tenant';
import { quoteCoupon, saveCouponForOrder } from '@/lib/couponOrder';
import { clientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const createOrderSchema = z.object({
  identifier: z.string().min(1),
  planId: z.string(),
  months: z.number().int().refine(isValidMonths, 'Invalid duration').optional(),
  couponCode: z.string().trim().max(20).optional(), // today's TV-channel coupon
});

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { identifier, planId, months = 1, couponCode } = createOrderSchema.parse(body);

    const operator = await getCurrentOperator();
    const match = operator ? await findCustomerByStbOrMobile(identifier, operator.id) : null;
    if (!match) {
      return NextResponse.json({ error: 'Invalid STB or mobile number. Please check and try again.' }, { status: 404 });
    }

    const paused = await rechargesPausedResponse(match.operator_id, match.stb_number);
    if (paused) return paused;

    if (match.outstanding_balance > 0) {
      return NextResponse.json(
        { error: `Recharge blocked. This connection has an outstanding due of ₹${match.outstanding_balance}. Please log in and clear it first.` },
        { status: 403 }
      );
    }

    const plan = await db.select().from(plans).where(and(eq(plans.id, planId), eq(plans.operator_id, match.operator_id!))).limit(1);
    if (plan.length === 0 || !plan[0].is_active) {
      return NextResponse.json({ error: 'Plan not found or inactive' }, { status: 404 });
    }

    const override = await db
      .select()
      .from(customerPriceOverrides)
      .where(and(eq(customerPriceOverrides.customer_id, match.customerId), eq(customerPriceOverrides.plan_id, planId)))
      .limit(1);

    let discountPercent = 0;
    if (months > 1) {
      const discountRow = await db
        .select()
        .from(customerPlanDiscounts)
        .where(
          and(
            eq(customerPlanDiscounts.customer_id, match.customerId),
            eq(customerPlanDiscounts.plan_id, planId),
            eq(customerPlanDiscounts.months, months)
          )
        )
        .limit(1);
      discountPercent = discountRow.length > 0 ? discountRow[0].discount_percent : 0;
    }

    const basePrice = override.length > 0 ? override[0].custom_price : plan[0].price;
    const { price: finalPrice, durationDays: finalDurationDays } = calcDurationPricing(
      basePrice,
      plan[0].duration_days,
      months,
      discountPercent
    );
    const displayPlanName = months > 1 ? `${plan[0].name} (${months} Months)` : plan[0].name;

    const coupon = await quoteCoupon(couponCode, clientIp(request), match.operator_id, match.customerId, finalPrice);
    if ('response' in coupon) return coupon.response;
    const usePayu = await isPayuEnabled(match.customerId);
    const discounted = finalPrice - (coupon.quote?.discountPaise ?? 0);
    const amount = usePayu ? discounted : withUniquePaise(discounted);

    // Clean up stale unpaid attempts for the same plan/connection
    await db
      .update(recharges)
      .set({ status: 'failed' })
      .where(
        and(
          eq(recharges.customer_id, match.customerId),
          eq(recharges.plan_id, planId),
          match.connectionId ? eq(recharges.connection_id, match.connectionId) : isNull(recharges.connection_id),
          eq(recharges.status, 'pending')
        )
      );

    const rechargeId = generateOrderId();

    await db.insert(recharges).values({
      id: rechargeId,
      operator_id: match.operator_id,
      customer_id: match.customerId,
      connection_id: match.connectionId,
      plan_id: plan[0].id,
      plan_name: displayPlanName,
      duration_days: months > 1 ? finalDurationDays : null,
      amount,
      status: 'pending',
    });

    if (coupon.quote) {
      const failed = await saveCouponForOrder(coupon.quote, match.operator_id, match.customerId, rechargeId);
      if (failed) return failed;
    }

    const upiLink = buildUpiLink(amount, `${match.name} - ${displayPlanName}`);

    const origin = request.nextUrl.origin;
    const payu = usePayu
      ? buildPayuTxnParams({
          txnid: rechargeId,
          amountPaise: amount,
          productinfo: displayPlanName,
          firstname: match.name,
          email: `${match.mobile}@ccn.atyant.in`,
          phone: match.mobile,
          udf1: 'recharges',
          udf2: 'guest',
          surl: `${origin}/api/payu/callback`,
          furl: `${origin}/api/payu/callback`,
        })
      : null;

    return NextResponse.json({
      orderId: rechargeId,
      upiLink,
      amount,
      couponDiscount: coupon.quote?.discountPaise ?? 0,
      currency: 'INR',
      payu,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0].message }, { status: 400 });
    }
    console.error('Guest create order error:', error);
    return NextResponse.json({ error: 'Failed to create order' }, { status: 500 });
  }
}
