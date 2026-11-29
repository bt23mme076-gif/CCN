import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUser } from '@/lib/auth';
import { getCurrentOperator } from '@/lib/db/tenant';
import { findCustomerByStbOrMobile } from '@/lib/guestLookup';
import { checkCouponLimited, getCouponTerms } from '@/lib/coupon';
import { clientIp } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

// GET: is the daily coupon switched on for this site? The UI shows the coupon
// box only when it is. Never reveals the code.
export async function GET() {
  const operator = await getCurrentOperator();
  const terms = await getCouponTerms(operator?.id ?? null);
  return NextResponse.json(
    { enabled: terms.enabled, percent: terms.enabled ? terms.percent : 0 },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

const schema = z.object({
  code: z.string().trim().min(1, 'Enter a coupon code').max(20),
  identifier: z.string().trim().min(1).optional(), // guest Quick Recharge: STB or mobile
});

// POST: preview — would this code work for this customer right now? The order
// routes re-check everything, so this only drives the "applied" message.
export async function POST(request: NextRequest) {
  try {
    const { code, identifier } = schema.parse(await request.json());
    const operator = await getCurrentOperator();
    if (!operator) return NextResponse.json({ error: 'Coupons are not available right now.' }, { status: 400 });

    let customerId: string | null = null;
    const user = await getCurrentUser();
    if (user?.role === 'customer') {
      customerId = user.customerId;
    } else if (identifier) {
      customerId = (await findCustomerByStbOrMobile(identifier, operator.id))?.customerId ?? null;
    }
    if (!customerId) return NextResponse.json({ error: 'Please log in or enter your STB / mobile number first.' }, { status: 400 });

    const result = await checkCouponLimited(clientIp(request), operator.id, customerId, code);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });

    return NextResponse.json({ code: result.code, percent: result.percent, maxDiscountPaise: result.maxDiscountPaise });
  } catch (error) {
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.errors[0].message }, { status: 400 });
    console.error('Coupon check error:', error);
    return NextResponse.json({ error: 'Could not check the coupon. Please try again.' }, { status: 500 });
  }
}
