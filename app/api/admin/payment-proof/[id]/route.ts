import { NextRequest, NextResponse } from 'next/server';
import { requireAdminAuth } from '@/lib/auth';
import { db } from '@/lib/db';
import { paymentProofs, recharges } from '@/lib/db/schema';
import { and, eq } from 'drizzle-orm';
import { parseImageDataUrl } from '@/lib/payments/proof';

export const dynamic = 'force-dynamic';

// The payment screenshot uploaded for a recharge (id = recharge id), as an
// image, only for the admin of the operator the order belongs to.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const admin = await requireAdminAuth();
    const { id } = await params;
    const [row] = await db
      .select({ image: paymentProofs.image_data })
      .from(paymentProofs)
      .innerJoin(recharges, eq(paymentProofs.recharge_id, recharges.id))
      .where(and(eq(paymentProofs.recharge_id, id), eq(recharges.operator_id, admin.operatorId)))
      .limit(1);
    const image = row ? parseImageDataUrl(row.image) : null;
    if (!image) return NextResponse.json({ error: 'No screenshot for this order' }, { status: 404 });

    return new NextResponse(new Uint8Array(Buffer.from(image.data, 'base64')), {
      headers: { 'Content-Type': image.mediaType, 'Cache-Control': 'private, no-store' },
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('Payment proof GET error:', error);
    return NextResponse.json({ error: 'Failed to load screenshot' }, { status: 500 });
  }
}
