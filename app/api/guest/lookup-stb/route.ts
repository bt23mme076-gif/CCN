import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { findCustomerByStbOrMobile, maskName } from '@/lib/guestLookup';
import { getCurrentOperator } from '@/lib/db/tenant';
import { clientIp, rateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const lookupSchema = z.object({
  identifier: z.string().min(1),
});

// No login needed, so it's limited per IP to stop anyone walking through
// mobile numbers to harvest customer names.
const LOOKUP_LIMIT = 10;
const LOOKUP_WINDOW_MS = 10 * 60 * 1000;

export async function POST(request: NextRequest) {
  try {
    const limited = rateLimit(`guest-lookup:${clientIp(request)}`, LOOKUP_LIMIT, LOOKUP_WINDOW_MS);
    if (!limited.ok) {
      return NextResponse.json(
        { error: 'Too many lookups. Please try again in a few minutes.' },
        { status: 429, headers: { 'Retry-After': String(limited.retryAfterSec) } }
      );
    }

    const body = await request.json();
    const { identifier } = lookupSchema.parse(body);

    const operator = await getCurrentOperator();
    const match = operator ? await findCustomerByStbOrMobile(identifier, operator.id) : null;
    if (!match) {
      return NextResponse.json({ error: 'Invalid STB or mobile number. Please check and try again.' }, { status: 404 });
    }

    // Masked: enough for the customer to recognise their own account
    // ("Ramesh K."), not enough to identify a stranger.
    return NextResponse.json({
      name: maskName(match.name),
      area: match.area,
      hasOutstandingBalance: match.outstanding_balance > 0,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'STB or mobile number required' }, { status: 400 });
    }
    console.error('Guest lookup error:', error);
    return NextResponse.json({ error: 'Failed to look up number' }, { status: 500 });
  }
}
