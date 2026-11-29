import { db } from '@/lib/db';
import { recharges, accessoryOrders, customers, streamAdBookings } from '@/lib/db/schema';
import { and, eq, inArray } from 'drizzle-orm';
import { verifyPayuResponseHash } from '@/lib/payments/payu';
import { notifyAdmin } from '@/lib/push';
import { clearDue } from '@/lib/payments/clearDue';
import { adReceiptToken } from '@/lib/adReceipt';
import { sendPaymentAlertEmail } from '@/lib/email';

// Applies a hash-verified PayU result to its order. Shared by the browser
// callback (surl/furl) and the server-to-server webhook, which can both
// arrive for the same txn — the status='pending' guard on the UPDATE makes
// sure only the first one marks it, clears dues and notifies the admin.
// Returns false if the payload failed hash verification.
export async function settlePayuResult(fields: Record<string, string>): Promise<boolean> {
  const { txnid, udf1, status } = fields;
  if (!txnid || !verifyPayuResponseHash(fields)) {
    console.error('PayU: invalid hash or missing txnid', { txnid, udf1 });
    return false;
  }

  const success = status === 'success';
  const reference = fields.mihpayid || txnid;
  const update = { status: success ? 'paid' : 'failed', upi_reference: reference, paid_at: success ? new Date() : null };

  if (udf1 === 'accessory') {
    const updated = await db
      .update(accessoryOrders)
      .set(update)
      .where(and(eq(accessoryOrders.id, txnid), eq(accessoryOrders.status, 'pending')))
      .returning();

    if (success && updated.length > 0) {
      const order = updated[0];
      const customer = await db.select().from(customers).where(eq(customers.id, order.customer_id)).limit(1);
      if (customer.length > 0) {
        await notifyAdmin(order.operator_id, {
          title: '📦 Payment Received — Verify & Deliver',
          body: `${customer[0].name} paid ₹${(order.amount / 100).toFixed(0)} for ${order.accessory_name} via PayU. Please deliver.`,
          url: '/admin/deliveries',
          tag: `accessory-${order.id}`,
        });
        await sendPaymentAlertEmail({
          item: order.accessory_name,
          amountPaise: order.amount,
          orderId: order.id,
          payuId: reference,
          customerId: customer[0].id,
          customerName: customer[0].name,
          mobile: customer[0].mobile,
          stbNumber: customer[0].stb_number,
        });
      }
    }
    return true;
  }

  if (udf1 === 'stream_ad') {
    const updated = await db
      .update(streamAdBookings)
      .set(update)
      .where(and(eq(streamAdBookings.id, txnid), eq(streamAdBookings.status, 'pending')))
      .returning();

    if (success && updated.length > 0) {
      const booking = updated[0];
      await notifyAdmin(booking.operator_id, {
        title: '📢 Live Ad Booking — Payment Received',
        body: `${booking.advertiser_name} paid ₹${(booking.amount / 100).toFixed(0)} for the ${booking.package_name} ad via PayU. Please review the banner and approve.`,
        url: '/admin/stream-ads',
        tag: `stream-ad-${booking.id}`,
      });
      await sendPaymentAlertEmail({
        item: `Live Ad - ${booking.package_name}`,
        amountPaise: booking.amount,
        orderId: booking.id,
        payuId: reference,
        customerId: '-',
        customerName: booking.business_name ? `${booking.advertiser_name} (${booking.business_name})` : booking.advertiser_name,
        mobile: booking.phone,
        stbNumber: '-',
      });
    }
    return true;
  }

  // Everything else (recharge, due, alacarte, fast-recharge, guest) lives in `recharges`.
  const updated = await db
    .update(recharges)
    .set(update)
    // A failed retry must leave a 'payment_due' row as it is, so the customer keeps their pay-now banner.
    .where(and(eq(recharges.id, txnid), success ? inArray(recharges.status, ['pending', 'payment_due']) : eq(recharges.status, 'pending')))
    .returning();

  if (success && updated.length > 0) {
    const recharge = updated[0];
    await clearDue(recharge.customer_id, recharge.due_amount_paise);

    const customer = await db.select().from(customers).where(eq(customers.id, recharge.customer_id)).limit(1);
    if (customer.length > 0) {
      await notifyAdmin(recharge.operator_id, {
        title: '💳 Payment Received — Verify & Activate',
        body: `${customer[0].name} paid ₹${(recharge.amount / 100).toFixed(0)} for ${recharge.plan_name} via PayU. Please activate.`,
        url: '/admin/pending',
        tag: `recharge-${recharge.id}`,
      });
      await sendPaymentAlertEmail({
        item: recharge.plan_name,
        amountPaise: recharge.amount,
        orderId: recharge.id,
        payuId: reference,
        customerId: customer[0].id,
        customerName: customer[0].name,
        mobile: customer[0].mobile,
        stbNumber: customer[0].stb_number,
      });
    }
  }
  return true;
}

// Where to send the customer after a PayU result — shared by the browser
// callback and the bolt.js confirm endpoint so both land on the same screen.
// /dashboard?order_id= shows the "activation in progress" timer for a paid
// recharge; /recharge-status does the same for the no-login guest flow.
export async function payuReturnPath(fields: Record<string, string>, valid: boolean): Promise<string> {
  const { txnid = '', udf1, udf2, status } = fields;
  const id = encodeURIComponent(txnid);
  const failed = !valid || status !== 'success';

  if (udf1 === 'stream_ad') {
    return failed
      ? `/advertise/status?order_id=${id}&payment=failed`
      : `/advertise/status?order_id=${id}&t=${adReceiptToken(txnid)}`;
  }
  if (udf2 === 'guest') {
    return failed ? `/recharge-status?order_id=${id}&payment=failed` : `/recharge-status?order_id=${id}`;
  }
  if (failed) return '/dashboard?payment=failed';
  if (udf1 === 'accessory') return '/dashboard?payment=success&type=accessory';

  const [recharge] = await db.select({ plan_name: recharges.plan_name }).from(recharges).where(eq(recharges.id, txnid)).limit(1);
  return recharge?.plan_name === 'Due Payment' ? `/dashboard?order_id=${id}&type=due` : `/dashboard?order_id=${id}`;
}
