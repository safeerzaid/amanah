import type Stripe from 'stripe';
import { db } from '@/lib/db';
import { handle, json } from '@/lib/http';
import { markOrderPaid } from '@/lib/orders';
import { stripeEvent } from '@/lib/stripe';

// POST /api/webhooks/stripe
// Stripe's own confirmation, so an order is still marked PAID when the shopper
// closed the tab before coming back. Subscribe to:
//   checkout.session.completed
//   checkout.session.async_payment_succeeded
//   checkout.session.expired
//
// The body must be read as text: the signature is computed over the raw bytes.
export const POST = handle(async (request: Request) => {
  const rawBody = await request.text();
  const event = stripeEvent(rawBody, request.headers.get('stripe-signature'));

  if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    const session = event.data.object as Stripe.Checkout.Session;
    // A delayed payment method can complete the session before the money arrives.
    if (session.payment_status === 'unpaid') return json({ ok: true, note: 'not paid yet' });

    const order = await db.order.findUnique({ where: { stripeSessionId: session.id } });
    if (!order) return json({ ok: true, note: 'unknown order' });

    if (session.amount_total !== order.subtotal || session.currency?.toUpperCase() !== order.currency.toUpperCase()) {
      console.error(`[webhook] Amount mismatch on order ${order.id}: paid ${session.amount_total} ${session.currency}`);
      return json({ ok: true, note: 'amount mismatch' });
    }

    const paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent?.id ?? null);
    await markOrderPaid(order.id, paymentIntent);
  } else if (event.type === 'checkout.session.expired') {
    const session = event.data.object as Stripe.Checkout.Session;
    // The shopper never paid: free the order up rather than leave it pending for ever.
    await db.order.updateMany({ where: { stripeSessionId: session.id, status: 'PENDING' }, data: { status: 'CANCELLED' } });
  }

  // Always 200 for a valid signature, so Stripe doesn't keep retrying.
  return json({ ok: true });
});
