import { NextRequest, NextResponse } from 'next/server';
import { requireAdminAuth } from '@/lib/auth';
import { db } from '@/lib/db';
import { adminPushSubscriptions } from '@/lib/db/schema';
import { randomBytes } from 'crypto';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const admin = await requireAdminAuth();
    const { endpoint, keys } = await request.json();
    if (!endpoint || !keys?.p256dh || !keys?.auth) {
      return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 });
    }

    // Upsert on endpoint: the admin layout calls this on every load, so a
    // device that predates operator tagging (or that a different operator's
    // admin now uses) gets re-tagged to whoever is logged in on it.
    await db.insert(adminPushSubscriptions)
      .values({
        id: `apush_${randomBytes(8).toString('hex')}`,
        operator_id: admin.operatorId,
        endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
      })
      .onConflictDoUpdate({
        target: adminPushSubscriptions.endpoint,
        set: { operator_id: admin.operatorId, p256dh: keys.p256dh, auth: keys.auth },
      });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Admin push subscribe error:', error);
    return NextResponse.json({ error: 'Failed' }, { status: 500 });
  }
}
