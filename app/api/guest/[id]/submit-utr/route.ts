import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { recharges, customers } from '@/lib/db/schema';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { notifyAdmin } from '@/lib/push';
import { parseImageDataUrl, proofSummary, recordPaymentProof } from '@/lib/payments/proof';
import { formatCurrency } from '@/lib/utils';

export const dynamic = 'force-dynamic';
export const maxDuration = 60; // reading the screenshot can take several seconds

const schema = z.object({
  screenshot: z.string().optional(),
  utr: z.string().trim().max(50).optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const { screenshot, utr } = schema.parse(await request.json());

    // The website sends a plain confirm ({ utr: 'N/A' }); a screenshot is optional.
    if (screenshot && !parseImageDataUrl(screenshot)) {
      return NextResponse.json({ error: 'This screenshot could not be read. Please try another image.' }, { status: 400 });
    }
    if (!screenshot && !utr) {
      return NextResponse.json({ error: 'Required' }, { status: 400 });
    }

    const recharge = await db.select().from(recharges).where(eq(recharges.id, id)).limit(1);
    if (recharge.length === 0) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (recharge[0].status !== 'pending') {
      return NextResponse.json({ error: 'Order already processed' }, { status: 400 });
    }

    const typedUtr = utr && utr !== 'N/A' ? utr : null;
    const proof = screenshot
      ? await recordPaymentProof({
          rechargeId: id,
          operatorId: recharge[0].operator_id,
          amountPaise: recharge[0].amount,
          orderCreatedAt: new Date(recharge[0].created_at),
          imageData: screenshot,
          typedUtr,
        })
      : null;
    const reference = proof ? proof.utr ?? 'screenshot' : utr!;

    await db
      .update(recharges)
      .set({ status: 'paid', upi_reference: reference, paid_at: new Date() })
      .where(eq(recharges.id, id));

    const customer = await db.select().from(customers).where(eq(customers.id, recharge[0].customer_id)).limit(1);
    if (customer.length > 0) {
      const c = customer[0];
      const amount = formatCurrency(recharge[0].amount);
      await notifyAdmin(recharge[0].operator_id, {
        title: '💳 UPI Payment Claimed — Verify & Activate',
        body: proof
          ? `${c.name} paid ${amount} for ${recharge[0].plan_name} via UPI${proof.utr ? ` (UTR: ${proof.utr})` : ''}, Quick Recharge.\n${proofSummary(proof, amount)}\nConfirm in PhonePe Business, then activate.`
          : `${c.name} paid ${amount} for ${recharge[0].plan_name} via UPI (UTR: ${reference}, Quick Recharge). Confirm it in PhonePe Business, then activate.`,
        url: '/admin/pending',
        tag: `recharge-${id}`,
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.errors[0].message }, { status: 400 });
    }
    console.error('Submit guest UTR error:', error);
    return NextResponse.json({ error: 'Failed to submit' }, { status: 500 });
  }
}
