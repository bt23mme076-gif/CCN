import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdminAuth } from '@/lib/auth';
import { db } from '@/lib/db';
import { couponRedemptions, couponSettings, customers, recharges } from '@/lib/db/schema';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { dailyCouponCode, getCouponTerms, istDate, istMonthStart, tvOverlayKey, USED_STATUSES } from '@/lib/coupon';

export const dynamic = 'force-dynamic';

// Today's code (to put on the channel), the on/off + discount terms, and how
// the coupon is doing this month.
export async function GET() {
  try {
    const admin = await requireAdminAuth();
    const terms = await getCouponTerms(admin.operatorId);

    let recent: {
      id: string; code: string; discount_paise: number; created_at: Date;
      customer_name: string | null; plan_name: string | null; amount: number | null; status: string | null;
    }[] = [];
    try {
      recent = await db
        .select({
          id: couponRedemptions.id,
          code: couponRedemptions.code,
          discount_paise: couponRedemptions.discount_paise,
          created_at: couponRedemptions.created_at,
          customer_name: customers.name,
          plan_name: recharges.plan_name,
          amount: recharges.amount,
          status: recharges.status,
        })
        .from(couponRedemptions)
        .leftJoin(customers, eq(couponRedemptions.customer_id, customers.id))
        .leftJoin(recharges, eq(couponRedemptions.recharge_id, recharges.id))
        .where(and(
          eq(couponRedemptions.operator_id, admin.operatorId),
          gte(couponRedemptions.created_at, istMonthStart()),
          inArray(recharges.status, USED_STATUSES),
        ))
        .orderBy(desc(couponRedemptions.created_at))
        .limit(200);
    } catch (error) {
      console.error('Coupon redemptions read failed (migration not run?):', error);
      return NextResponse.json({ error: 'Coupon tables are missing. Ask the super admin to run migrations.' }, { status: 503 });
    }

    return NextResponse.json({
      todayCode: dailyCouponCode(admin.operatorId),
      overlayKey: tvOverlayKey(admin.operatorId),
      date: istDate(),
      settings: terms,
      month: {
        uses: recent.length,
        discountPaise: recent.reduce((sum, r) => sum + r.discount_paise, 0),
      },
      recent: recent.slice(0, 30),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Admin coupon GET error:', error);
    return NextResponse.json({ error: 'Failed to load coupon' }, { status: 500 });
  }
}

const updateSchema = z.object({
  enabled: z.boolean(),
  percent: z.number().int().min(1, 'Discount must be at least 1%').max(50, 'Discount can be at most 50%'),
  maxDiscountRupees: z.number().int().min(0).max(10000), // 0 = no cap
});

export async function PUT(request: NextRequest) {
  try {
    const admin = await requireAdminAuth();
    const { enabled, percent, maxDiscountRupees } = updateSchema.parse(await request.json());
    const values = {
      enabled,
      discount_percent: percent,
      max_discount_paise: maxDiscountRupees * 100,
      updated_at: new Date(),
    };
    await db.insert(couponSettings)
      .values({ operator_id: admin.operatorId, ...values })
      .onConflictDoUpdate({ target: couponSettings.operator_id, set: values });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.errors[0].message }, { status: 400 });
    if (error instanceof Error && error.message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Admin coupon PUT error:', error);
    return NextResponse.json({ error: 'Failed to save. If this is new, ask the super admin to run migrations.' }, { status: 500 });
  }
}
