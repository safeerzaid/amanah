import type Stripe from 'stripe';
import { applyCoupon } from '@/lib/coupons';
import { customerFromRequest } from '@/lib/customer-auth';
import { db } from '@/lib/db';
import { storefrontOrigins, storeName } from '@/lib/env';
import { handle, HttpError, json, rateLimit, readJson } from '@/lib/http';
import { storeCurrency } from '@/lib/env';
import { checkoutSchema, priceCart } from '@/lib/orders';
import { quoteShipping } from '@/lib/shipping';
import { stripe } from '@/lib/stripe';

// POST /api/checkout
// Prices the bag from the database, saves a PENDING order and opens a Stripe
// Checkout session for the same amount. The storefront sends the shopper to
// the returned URL; Stripe brings them back to /checkout afterwards.

/** Where Stripe returns the shopper. The first configured storefront origin is the real one. */
const storefront = () => storefrontOrigins()[0] ?? 'http://localhost:5173';

export const POST = handle(async (request: Request) => {
  rateLimit(request, 'checkout', 20, 10 * 60_000);
  const client = stripe(); // fail fast (503) if payments are not set up
  const { customer, items, couponCode } = await readJson(request, checkoutSchema);
  // Signing in is optional: a guest order simply has no account attached.
  const account = await customerFromRequest(request);
  const { lines, subtotal: itemsTotal } = await priceCart(items);
  const currency = storeCurrency();
  // The coupon is re-checked here, so an expired or used-up code can't slip through.
  const coupon = couponCode ? await applyCoupon(couponCode, itemsTotal, currency) : null;
  const afterDiscount = itemsTotal - (coupon?.discount ?? 0);
  // Delivery is priced from the shipping zones; an address no zone covers is refused.
  const shipping = await quoteShipping(customer.postcode, customer.state, afterDiscount);
  const subtotal = afterDiscount + shipping.cost; // the amount charged

  const order = await db.order.create({
    data: {
      email: customer.email.toLowerCase(),
      customer,
      customerId: account?.id ?? null,
      subtotal,
      couponCode: coupon?.code ?? null,
      discount: coupon?.discount ?? 0,
      shipping: shipping.cost,
      shippingZone: shipping.zone,
      currency,
      items: { create: lines.map((l) => ({ ...l, variant: l.variant ?? undefined })) },
    },
  });

  // Keep the account's details in step with the latest order.
  if (account) {
    await db.customer
      .update({ where: { id: account.id }, data: { address: customer, phone: customer.phone } })
      .catch((err) => console.warn('[checkout] Could not save the address to the account:', err));
  }

  try {
    // Stripe shows these lines on its own page, so the shopper sees what they
    // are paying for rather than one lump sum.
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = lines.map((l) => ({
      quantity: l.qty,
      price_data: {
        currency,
        unit_amount: l.unitPrice,
        product_data: {
          name: l.name,
          ...(l.variant ? { description: Object.values(l.variant as Record<string, string>).join(', ') } : {}),
        },
      },
    }));
    if (shipping.cost > 0) {
      lineItems.push({
        quantity: 1,
        price_data: { currency, unit_amount: shipping.cost, product_data: { name: `Delivery${shipping.zone ? ` (${shipping.zone})` : ''}` } },
      });
    }

    // A discount cannot be a negative line, so it goes on as a one-off coupon.
    const discounts: Stripe.Checkout.SessionCreateParams.Discount[] = [];
    if (coupon && coupon.discount > 0) {
      const stripeCoupon = await client.coupons.create({
        amount_off: coupon.discount,
        currency,
        duration: 'once',
        name: `Code ${coupon.code}`,
      });
      discounts.push({ coupon: stripeCoupon.id });
    }

    // Guard against ever charging something other than what we calculated.
    const lineTotal = lineItems.reduce((sum, l) => sum + (l.price_data?.unit_amount ?? 0) * (l.quantity ?? 0), 0);
    if (lineTotal - (coupon?.discount ?? 0) !== subtotal) {
      throw new Error(`Line items total ${lineTotal - (coupon?.discount ?? 0)}, but the order is ${subtotal}.`);
    }

    const origin = storefront();
    const session = await client.checkout.sessions.create({
      mode: 'payment',
      line_items: lineItems,
      discounts,
      currency,
      customer_email: customer.email,
      client_reference_id: order.id,
      metadata: { orderId: order.id },
      payment_intent_data: {
        description: `${storeName()} order ${order.id.slice(-8).toUpperCase()}`,
        metadata: { orderId: order.id },
      },
      // The shopper comes back to the checkout page, which confirms the payment
      // with /api/checkout/verify and then shows the receipt.
      success_url: `${origin}/checkout?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/checkout?cancelled=1`,
      // An abandoned session stops being payable, so the order can't be paid days later.
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
    });

    if (!session.url) throw new Error('Stripe returned a session with no URL.');
    await db.order.update({ where: { id: order.id }, data: { stripeSessionId: session.id } });

    return json({ orderId: order.id, checkoutUrl: session.url });
  } catch (err) {
    await db.order.update({ where: { id: order.id }, data: { status: 'CANCELLED' } });
    console.error('[checkout] Stripe session failed:', err);
    throw new HttpError(502, 'We could not start the payment. You have not been charged. Please try again.');
  }
});
