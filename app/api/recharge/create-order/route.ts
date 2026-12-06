import { NextRequest, NextResponse } from 'next/server';
import { requireCustomerAuth } from '@/lib/auth';
import { db } from '@/lib/db';
import { plans, recharges, customers, customerPriceOverrides, customerPlanDiscounts } from '@/lib/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { generateOrderId } from '@/lib/utils';
import { z } from 'zod';
import { resolveConnection } from '@/lib/connections';
import { calcDurationPricing, isValidMonths } from '@/lib/planDuration';
import { buildUpiLink, withUniquePaise } from '@/lib/payments/upi';
import { buildPayuTxnParams, isPayuEnabled } from '@/lib/payments/payu';
import { rechargesPausedResponse } from '@/lib/rechargePause';
import { quoteCoupon, saveCouponForOrder } from '@/lib/couponOrder';
import { clientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const createOrderSchema = z.object({
  planId: z.string(),
  connectionId: z.string().optional(), // 'primary' or customer_connections.id
  months: z.number().int().refine(isValidMonths, 'Invalid duration').optional(),
  couponCode: z.string().trim().max(20).optional(), // today's TV-channel coupon
});

export async function POST(request: NextRequest) {
  try {
    const user = await requireCustomerAuth();
    const body = await request.json();
    const { planId, connectionId, months = 1, couponCode } = createOrderSchema.parse(body);

    const targetCustomerId = user.customerId;
    // Resolve which STB this recharge is for
    const connInfo = await resolveConnection(user.customerId, connectionId);
    if (!connInfo) return NextResponse.json({ error: 'Invalid connection' }, { status: 400 });
    const resolvedConnectionId = connInfo.connectionId; // null for primary

    // Plan, override, customer, and discount lookups are independent — run them together.
    const [plan, override, customer, discountRow] = await Promise.all([
      db.select().from(plans).where(eq(plans.id, planId)).limit(1),
      db
        .select()
        .from(customerPriceOverrides)
        .where(
          and(
            eq(customerPriceOverrides.customer_id, targetCustomerId),
            eq(customerPriceOverrides.plan_id, planId)
          )
        )
        .limit(1),
      db.select().from(customers).where(eq(customers.id, targetCustomerId)).limit(1),
      months > 1
        ? db
            .select()
            .from(customerPlanDiscounts)
            .where(
              and(
                eq(customerPlanDiscounts.customer_id, targetCustomerId),
                eq(customerPlanDiscounts.plan_id, planId),
                eq(customerPlanDiscounts.months, months)
              )
            )
            .limit(1)
        : Promise.resolve([]),
    ]);

    if (plan.length === 0 || !plan[0].is_active) {
      return NextResponse.json(
        { error: 'Plan not found or inactive' },
        { status: 404 }
      );
    }

    if (customer.length === 0) {
      return NextResponse.json(
        { error: 'Customer not found' },
        { status: 404 }
      );
    }

    const paused = await rechargesPausedResponse(customer[0].operator_id, connInfo.stb_number);
    if (paused) return paused;

    const discountPercent = discountRow.length > 0 ? discountRow[0].discount_percent : 0;

    const basePrice = override.length > 0 ? override[0].custom_price : plan[0].price;
    const { price: finalPrice, durationDays: finalDurationDays } = calcDurationPricing(
      basePrice,
      plan[0].duration_days,
      months,
      discountPercent
    );
    const displayPlanName = months > 1 ? `${plan[0].name} (${months} Months)` : plan[0].name;

    // Daily coupon: discount on the plan price only, never on a bundled due.
    const coupon = await quoteCoupon(couponCode, clientIp(request), customer[0].operator_id, targetCustomerId, finalPrice);
    if ('response' in coupon) return coupon.response;
    const planAmount = finalPrice - (coupon.quote?.discountPaise ?? 0);

    // Bundle any pre-existing due into this same payment instead of forcing
    // a separate transaction — customer pays plan + due together in one go.
    const dueAmountPaise = customer[0].outstanding_balance > 0 ? customer[0].outstanding_balance * 100 : 0;
    const usePayu = await isPayuEnabled(user.customerId);
    const totalAmount = usePayu ? planAmount + dueAmountPaise : withUniquePaise(planAmount + dueAmountPaise);

    // Clean up stale unpaid attempts for the same plan/connection.
    await db
      .update(recharges)
      .set({ status: 'failed' })
      .where(
        and(
          eq(recharges.customer_id, targetCustomerId),
          eq(recharges.plan_id, planId),
          resolvedConnectionId ? eq(recharges.connection_id, resolvedConnectionId) : isNull(recharges.connection_id),
          eq(recharges.status, 'pending')
        )
      );

    const rechargeId = generateOrderId();

    await db.insert(recharges).values({
      id: rechargeId,
      operator_id: customer[0].operator_id,
      customer_id: targetCustomerId,
      connection_id: resolvedConnectionId,
      plan_id: plan[0].id,
      plan_name: displayPlanName,
      duration_days: months > 1 ? finalDurationDays : null,
      amount: totalAmount,
      due_amount_paise: dueAmountPaise,
      status: 'pending',
    });

    if (coupon.quote) {
      const failed = await saveCouponForOrder(coupon.quote, customer[0].operator_id, targetCustomerId, rechargeId);
      if (failed) return failed;
    }

    const upiLink = buildUpiLink(totalAmount, `${customer[0].name} - ${displayPlanName}`);

    const origin = request.nextUrl.origin;
    const payu = usePayu
      ? buildPayuTxnParams({
          txnid: rechargeId,
          amountPaise: totalAmount,
          productinfo: displayPlanName,
          firstname: customer[0].name,
          email: `${customer[0].mobile}@ccn.atyant.in`,
          phone: customer[0].mobile,
          udf1: 'recharges',
          surl: `${origin}/api/payu/callback`,
          furl: `${origin}/api/payu/callback`,
        })
      : null;

    return NextResponse.json({
      orderId: rechargeId,
      upiLink,
      amount: totalAmount,
      planAmount,
      couponDiscount: coupon.quote?.discountPaise ?? 0,
      dueAmount: dueAmountPaise,
      currency: 'INR',
      payu,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.errors[0].message },
        { status: 400 }
      );
    }
    console.error('Create order error:', error);
    return NextResponse.json(
      { error: 'Failed to create order' },
      { status: 500 }
    );
  }
}
