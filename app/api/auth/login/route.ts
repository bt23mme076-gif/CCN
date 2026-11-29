import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { customers } from '@/lib/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import { signToken, setAuthCookie } from '@/lib/auth';
import { getCurrentOperator } from '@/lib/db/tenant';
import { z } from 'zod';
import { clientIp, isRateLimited, rateLimit, resetRateLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

const loginSchema = z.object({
  mobile: z.string().regex(/^\d{10}$/, 'Mobile must be 10 digits'),
  pin: z.string().regex(/^\d{4}$/, 'PIN must be exactly 4 digits'),
});

// A 4-digit PIN has only 10,000 values, so failed attempts are capped per
// mobile number (stops guessing one account) and per IP (stops spraying one
// common PIN across many numbers). Only failures count.
const MOBILE_FAIL_LIMIT = 5;
const IP_FAIL_LIMIT = 20;
const FAIL_WINDOW_MS = 15 * 60 * 1000;

function tooManyAttempts(retryAfterSec: number) {
  const minutes = Math.max(1, Math.ceil(retryAfterSec / 60));
  return NextResponse.json(
    { error: `Too many wrong attempts. Please try again in ${minutes} minute${minutes > 1 ? 's' : ''}.` },
    { status: 429, headers: { 'Retry-After': String(retryAfterSec) } }
  );
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const validatedData = loginSchema.parse(body);

    // Scope to the operator this subdomain belongs to — otherwise a
    // customer registered under one operator could log in on any other
    // operator's site with the same mobile+PIN. An unknown subdomain has no
    // customers, so it must not fall back to searching every operator.
    const operator = await getCurrentOperator();
    if (!operator) {
      return NextResponse.json({ error: 'Invalid mobile number or PIN' }, { status: 401 });
    }

    const mobileKey = `login-fail:${operator.id}:${validatedData.mobile}`;
    const ipKey = `login-fail-ip:${clientIp(request)}`;
    for (const [key, limit] of [[mobileKey, MOBILE_FAIL_LIMIT], [ipKey, IP_FAIL_LIMIT]] as const) {
      const state = isRateLimited(key, limit);
      if (!state.ok) return tooManyAttempts(state.retryAfterSec);
    }

    const recordFailure = () => {
      rateLimit(mobileKey, MOBILE_FAIL_LIMIT, FAIL_WINDOW_MS);
      rateLimit(ipKey, IP_FAIL_LIMIT, FAIL_WINDOW_MS);
      return NextResponse.json({ error: 'Invalid mobile number or PIN' }, { status: 401 });
    };

    // Find customer
    const customer = await db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.mobile, validatedData.mobile),
          isNull(customers.deleted_at),
          eq(customers.operator_id, operator.id)
        )
      )
      .limit(1);

    if (customer.length === 0) {
      return recordFailure();
    }

    // Verify PIN
    const isValidPin = await bcrypt.compare(
      validatedData.pin,
      customer[0].pin_hash
    );

    if (!isValidPin) {
      return recordFailure();
    }

    resetRateLimit(mobileKey);

    // Generate JWT
    const token = signToken({
      customerId: customer[0].id,
      mobile: customer[0].mobile,
      role: 'customer',
    });

    await setAuthCookie(token);

    return NextResponse.json({
      success: true,
      customer: {
        id: customer[0].id,
        name: customer[0].name,
        mobile: customer[0].mobile,
      },
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: error.errors[0].message },
        { status: 400 }
      );
    }
    console.error('Login error:', error);
    return NextResponse.json({ error: 'Login failed' }, { status: 500 });
  }
}
