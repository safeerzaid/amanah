import { z } from 'zod';
import { db } from '@/lib/db';
import { handle, HttpError, json, rateLimit, readJson } from '@/lib/http';
import { markOrderPaid } from '@/lib/orders';
import { stripe } from '@/lib/stripe';

const verifySchema = z.object({ sessionId: z.string().trim().min(1).max(200) });

// POST /api/checkout/verify
// Called by the storefront when Stripe sends the shopper back. The session is
// read from Stripe — never trusted from the browser — and the order is marked
// PAID only when Stripe says it is paid for the exact amount we calculated.
export const POST = handle(async (request: Request) => {
  rateLimit(request, 'verify', 30, 10 * 60_000);
  const { sessionId } = await readJson(request, verifySchema);

  const order = await db.order.findUnique({ where: { stripeSessionId: sessionId } });
  if (!order) throw new HttpError(404, 'Order not found.');
  if (order.status !== 'PENDING') return json({ orderId: order.id, status: order.status });

  const session = await stripe().checkout.sessions.retrieve(sessionId);

  if (session.payment_status === 'unpaid') {
    // Still on its way (a delayed method), or the shopper never paid.
    return json({ orderId: order.id, status: 'PENDING' });
  }
  if (session.amount_total !== order.subtotal || session.currency?.toUpperCase() !== order.currency.toUpperCase()) {
    console.error(`[verify] Amount mismatch on order ${order.id}: Stripe says ${session.amount_total} ${session.currency}`);
    throw new HttpError(400, 'The payment does not match this order.');
  }

  const paymentIntent = typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent?.id ?? null);
  await markOrderPaid(order.id, paymentIntent);
  return json({ orderId: order.id, status: 'PAID' });
});
