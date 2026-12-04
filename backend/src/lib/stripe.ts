import 'server-only';
import Stripe from 'stripe';
import { env } from './env';
import { HttpError } from './http';

// Payments go through Stripe Checkout: the shopper is sent to a page hosted by
// Stripe and comes back to the storefront afterwards. Card details never reach
// this server, so the shop stays out of PCI scope, and Apple Pay, Google Pay
// and 3-D Secure come for free.
//
// An order is marked PAID in two places, whichever happens first:
//   /api/checkout/verify   — the shopper returned to the storefront
//   /api/webhooks/stripe   — Stripe tells us, even if they closed the tab
// Both re-check the amount against our own total before trusting it.

let client: Stripe | null = null;

export function stripe() {
  const key = env('STRIPE_SECRET_KEY');
  if (!key) throw new HttpError(503, 'Online payment is not set up yet.');
  client ??= new Stripe(key);
  return client;
}

/** True when payments can be taken at all. */
export const stripeConfigured = () => Boolean(env('STRIPE_SECRET_KEY'));

/**
 * Verifies a webhook call came from Stripe, using the raw request body.
 * Throws on a bad or missing signature, so an attacker cannot mark orders paid.
 */
export function stripeEvent(rawBody: string, signature: string | null) {
  const secret = env('STRIPE_WEBHOOK_SECRET');
  if (!secret) throw new HttpError(503, 'The webhook secret is not configured.');
  if (!signature) throw new HttpError(400, 'Missing signature.');
  try {
    return stripe().webhooks.constructEvent(rawBody, signature, secret);
  } catch (err) {
    throw new HttpError(400, `Invalid signature: ${err instanceof Error ? err.message : 'unknown'}`);
  }
}
