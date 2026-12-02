import { NextResponse } from 'next/server';
import { getCurrentOperator } from '@/lib/db/tenant';
import { getRechargePauses } from '@/lib/rechargePause';
import { getAvailability } from '@/lib/availability';
import { MSOS } from '@/lib/mso';

export const dynamic = 'force-dynamic';

// Public: is online recharge closed right now (admin not available), and which
// MSOs are paused — for the customer-facing banner.
export async function GET() {
  try {
    const operator = await getCurrentOperator();
    const [availability, pauses] = await Promise.all([getAvailability(operator?.id), getRechargePauses(operator?.id)]);
    return NextResponse.json({
      offline: availability.open ? null : { message: availability.message },
      paused: MSOS.filter((m) => pauses[m.id].paused).map((m) => ({ id: m.id, name: m.name, message: pauses[m.id].message })),
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ offline: null, paused: [] });
  }
}
