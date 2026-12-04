/**
 * Data and service layer. The UI only talks to these functions.
 * With VITE_API_URL set they call the Amanah backend; without it the site runs
 * on the demo catalogue and every form says it is not connected.
 */
import { setCollections } from '../data/collections';
import { setContent } from '../data/content';
import { products, setCatalogue } from '../data/products';
import { site } from '../data/site';

export class NotConfiguredError extends Error {
  constructor(feature) {
    super(`${feature} is not connected yet.`);
    this.name = 'NotConfiguredError';
    this.feature = feature;
  }
}

/** The shopper came back from Stripe without paying. */
export class PaymentCancelledError extends Error {
  constructor() {
    super('Payment was cancelled. You have not been charged, and your bag has been kept.');
    this.name = 'PaymentCancelledError';
  }
}

async function request(url, feature, options = {}) {
  if (!url) throw new NotConfiguredError(feature);
  let res;
  try {
    res = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
  } catch {
    throw new Error('We could not reach the server. Please check your connection and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 503) throw new NotConfiguredError(feature);
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}). Please try again.`);
  return data;
}

const post = (url, feature, payload) => request(url, feature, { method: 'POST', body: JSON.stringify(payload) });

/** Loads the live catalogue (products and categories) into src/data. Called once at start-up. */
export async function loadCatalogue() {
  if (!site.endpoints.products) return false;
  // The site's edited text and photos load alongside; if they fail, the built-in copy is used.
  const contentRequest = request(site.endpoints.content, 'Site content')
    .then((c) => setContent(c.content))
    .catch((err) => console.warn('[content] Using the built-in copy:', err.message));
  const data = await request(site.endpoints.products, 'The catalogue');
  await contentRequest;
  setCatalogue(data.products);
  if (Array.isArray(data.categories) && data.categories.length) setCollections(data.categories, data.products);
  return true;
}

/** The catalogue is loaded before the app renders, so this just hands it over. */
export async function fetchProducts() {
  return products;
}

/** Remembers the shopper's email across the trip to Stripe, for the receipt message. */
const PENDING_KEY = 'amanah.pendingOrder';

export const rememberPendingOrder = (info) => {
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify(info));
  } catch {
    /* private mode: the receipt just won't show the email */
  }
};

export const takePendingOrder = () => {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

/**
 * Starts checkout: the backend prices the bag, saves a pending order and opens
 * a Stripe Checkout session. This function does not return normally — the
 * browser leaves for Stripe, which sends the shopper back to /checkout with a
 * session_id for confirmPayment() to verify.
 */
export async function placeOrder(order) {
  const { orderId, checkoutUrl } = await post(site.endpoints.orders, 'Online ordering', order);
  rememberPendingOrder({ orderId, email: order.customer.email });
  window.location.assign(checkoutUrl);
  // Give the browser a moment to navigate, so the caller never shows a result.
  await new Promise((resolve) => {
    setTimeout(resolve, 10_000);
  });
  throw new Error('We could not open the payment page. Please try again.');
}

/**
 * Confirms a payment after Stripe sends the shopper back. The backend reads the
 * session from Stripe, so nothing here is taken on trust.
 * Resolves to { orderId, reference, paid }.
 */
export async function confirmPayment(sessionId) {
  const result = await post(site.endpoints.verifyPayment, 'Online ordering', { sessionId });
  return {
    orderId: result.orderId,
    reference: result.orderId.slice(-8).toUpperCase(),
    paid: result.status === 'PAID',
  };
}

/** Checks a discount code against the bag. Resolves to { code, label, discount, total } in whole units. */
export const checkCoupon = (code, items) => post(site.endpoints.coupon, 'Discount codes', { code, items });

/** The delivery charge for an address: { shipping, days, zone, total } in whole units. */
export const quoteShipping = (payload) => post(site.endpoints.shipping, 'Shipping', payload);

export const sendContactMessage = (msg) => post(site.endpoints.contact, 'The contact form', msg);
export const subscribeNewsletter = (email) => post(site.endpoints.newsletter, 'Newsletter sign-up', { email });
