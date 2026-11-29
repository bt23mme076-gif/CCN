import { NextRequest, NextResponse } from 'next/server';
import { getCurrentOperator } from '@/lib/db/tenant';
import { dailyCouponCode, getCouponTerms, isValidTvOverlayKey, nextIstMidnight } from '@/lib/coupon';

export const dynamic = 'force-dynamic';

// Feeds the TV overlay page. Needs the operator's secret overlay key; returns
// the code only while the coupon is switched on, so turning it off in the admin
// panel also takes it off the channel.
export async function GET(request: NextRequest) {
  const key = request.nextUrl.searchParams.get('key') ?? '';
  const operator = await getCurrentOperator();
  if (!operator || !key || !isValidTvOverlayKey(operator.id, key)) {
    return NextResponse.json({ error: 'Invalid overlay link' }, { status: 403 });
  }

  const terms = await getCouponTerms(operator.id);
  const noStore = { 'Cache-Control': 'no-store' };
  if (!terms.enabled) return NextResponse.json({ enabled: false }, { headers: noStore });

  return NextResponse.json({
    enabled: true,
    code: dailyCouponCode(operator.id),
    percent: terms.percent,
    maxDiscountPaise: terms.maxDiscountPaise,
    validUntil: nextIstMidnight().toISOString(),
    operatorName: operator.name,
    site: request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '',
  }, { headers: noStore });
}
