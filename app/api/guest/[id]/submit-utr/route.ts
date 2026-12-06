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

    if (!screenshot || !parseImageDataUrl(screenshot)) {
      return NextResponse.json({ error: 'Please upload a screenshot of your payment. (If you just updated the app, refresh the page and try again.)' }, { status: 400 });
    }

    const recharge = await db.select().from(recharges).where(eq(recharges.id, id)).limit(1);
    if (recharge.length === 0) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }
    if (recharge[0].status !== 'pending') {
      return NextResponse.json({ error: 'Order already processed' }, { status: 400 });
    }

    const typedUtr = utr && utr !== 'N/A' ? utr : null;
    const proof = await recordPaymentProof({
      rechargeId: id,
      operatorId: recharge[0].operator_id,
      amountPaise: recharge[0].amount,
      orderCreatedAt: new Date(recharge[0].created_at),
      imageData: screenshot,
      typedUtr,
    });

    await db
      .update(recharges)
      .set({ status: 'paid', upi_reference: proof.utr ?? 'screenshot', paid_at: new Date() })
      .where(eq(recharges.id, id));

    const customer = await db.select().from(customers).where(eq(customers.id, recharge[0].customer_id)).limit(1);
    if (customer.length > 0) {
      const c = customer[0];
      const amount = formatCurrency(recharge[0].amount);
      await notifyAdmin(recharge[0].operator_id, {
        title: '💳 UPI Payment Claimed — Verify & Activate',
        body: `${c.name} paid ${amount} for ${recharge[0].plan_name} via UPI${proof.utr ? ` (UTR: ${proof.utr})` : ''}, Quick Recharge.\n${proofSummary(proof, amount)}\nConfirm in PhonePe Business, then activate.`,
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
