import { NextRequest, NextResponse } from 'next/server';
import { sendGoodMorning } from '@/lib/morning';

export const dynamic = 'force-dynamic';

// Daily, ~8 AM IST (see vercel.json "crons"): sends the admin a good-morning
// message with the thought of the day and the "open online recharge?" buttons.
// Vercel calls this with "Authorization: Bearer $CRON_SECRET".
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET is not set' }, { status: 500 });
  if (request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    return NextResponse.json(await sendGoodMorning());
  } catch (error) {
    console.error('Good-morning cron error:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
