import 'server-only';
import bcrypt from 'bcryptjs';
import { jwtVerify, SignJWT } from 'jose';
import { db } from './db';
import { env } from './env';
import { HttpError } from './http';

// Shoppers sign in from the storefront, which is a separate site on its own
// domain. A cookie set here would be a third-party cookie there and is blocked
// by modern browsers, so the storefront gets a bearer token and sends it back
// in the Authorization header.
//
// The admin keeps its own cookie session (lib/auth.ts); the two never mix. A
// customer token says `kind: 'customer'`, so one can never be used as the other.

const SESSION_DAYS = 30;
const MIN_PASSWORD = 8;

function secretKey() {
  const secret = env('AUTH_SECRET');
  if (!secret || secret.length < 32) throw new Error('AUTH_SECRET must be set to at least 32 characters.');
  return new TextEncoder().encode(secret);
}

export async function issueToken(customerId: string) {
  return new SignJWT({ kind: 'customer' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(customerId)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(secretKey());
}

/** The signed-in customer, or null. Never throws on a bad token. */
export async function customerFromRequest(request: Request) {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey(), { algorithms: ['HS256'] });
    if (payload.kind !== 'customer' || typeof payload.sub !== 'string') return null;
    return await db.customer.findUnique({ where: { id: payload.sub } });
  } catch {
    return null; // expired, tampered with, or the account is gone
  }
}

/** Same, but refuses the request when nobody is signed in. */
export async function requireCustomer(request: Request) {
  const customer = await customerFromRequest(request);
  if (!customer) throw new HttpError(401, 'Please sign in again.');
  return customer;
}

export function checkPassword(password: string) {
  if (password.length < MIN_PASSWORD) throw new HttpError(400, `Choose a password of at least ${MIN_PASSWORD} characters.`);
}

export const hashPassword = (password: string) => bcrypt.hash(password, 12);
export const verifyPassword = (password: string, hash: string) => bcrypt.compare(password, hash);

/** What the storefront is told about the signed-in shopper. Never the hash. */
export const publicCustomer = (c: { id: string; email: string; firstName: string; lastName: string; phone: string; address: unknown }) => ({
  id: c.id,
  email: c.email,
  firstName: c.firstName,
  lastName: c.lastName,
  phone: c.phone,
  address: (c.address as Record<string, string> | null) ?? null,
});

/** True when this email is the shop's admin, who signs in on the admin site instead. */
export const isAdminEmail = (email: string) => {
  const admin = env('ADMIN_EMAIL');
  return Boolean(admin) && email.trim().toLowerCase() === admin!.toLowerCase();
};
