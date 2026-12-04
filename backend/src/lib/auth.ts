import 'server-only';
import bcrypt from 'bcryptjs';
import { createHash, timingSafeEqual as nodeTimingSafeEqual } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { env } from './env';

// One admin account, configured through environment variables:
//   ADMIN_EMAIL, ADMIN_PASSWORD (or ADMIN_PASSWORD_HASH), AUTH_SECRET.
// The session is a signed, httpOnly cookie that lasts 12 hours.
//
// ADMIN_PASSWORD is the plain password: simplest to set up and to hand over.
// ADMIN_PASSWORD_HASH (from `npm run admin:hash`) keeps the real password out
// of the server's environment, and wins when both are set.

const COOKIE = 'amanah_admin';
const SESSION_HOURS = 12;

function secretKey() {
  const secret = env('AUTH_SECRET');
  if (!secret || secret.length < 32) throw new Error('AUTH_SECRET must be set to at least 32 characters.');
  return new TextEncoder().encode(secret);
}

/** The hash is stored base64-encoded, because `$` signs in a raw bcrypt hash get expanded in .env files. */
function passwordHash() {
  const raw = env('ADMIN_PASSWORD_HASH');
  if (!raw) return undefined;
  return raw.startsWith('$2') ? raw : Buffer.from(raw, 'base64').toString('utf8');
}

/** Constant-time string compare, so a wrong password doesn't leak how much of it was right. */
function timingSafeEqual(a: string, b: string) {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  // timingSafeEqual throws on different lengths, so compare fixed-size digests instead.
  const ah = createHash('sha256').update(ab).digest();
  const bh = createHash('sha256').update(bb).digest();
  return nodeTimingSafeEqual(ah, bh);
}

// Slow down password guessing: 5 attempts per IP per 15 minutes.
const attempts = new Map<string, { count: number; resetAt: number }>();

async function checkLoginRate() {
  const h = await headers();
  const ip = h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown';
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || a.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + 15 * 60_000 });
    return true;
  }
  a.count += 1;
  return a.count <= 5;
}

/**
 * Checks the admin's credentials and mints a session token, without touching
 * cookies — so the storefront's sign-in form can hand over to the admin site
 * too, which needs to set the cookie on its own response.
 * Returns the token, or the message to show.
 */
export async function authenticate(email: string, password: string): Promise<{ token: string } | { error: string }> {
  if (!(await checkLoginRate())) return { error: 'Too many attempts. Try again in 15 minutes.' };
  const adminEmail = env('ADMIN_EMAIL');
  const hash = passwordHash();
  const plain = env('ADMIN_PASSWORD');
  if (!adminEmail || (!hash && !plain)) return { error: 'The admin account is not configured on the server.' };

  const emailOk = email.trim().toLowerCase() === adminEmail.toLowerCase();
  // Always do the full comparison, so timing doesn't reveal whether the email matched.
  const passwordOk = hash ? await bcrypt.compare(password, hash) : timingSafeEqual(password, plain!);
  if (!emailOk || !passwordOk) return { error: 'Email or password is incorrect.' };

  const token = await new SignJWT({ sub: adminEmail })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_HOURS}h`)
    .sign(secretKey());
  return { token };
}

/** How the session cookie must be written, wherever it is set. */
export const sessionCookie = (token: string) => ({
  name: COOKIE,
  value: token,
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: SESSION_HOURS * 3600,
});

export async function login(email: string, password: string): Promise<string | null> {
  const result = await authenticate(email, password);
  if ('error' in result) return result.error;

  const token = result.token;

  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_HOURS * 3600,
  });
  return null;
}

export async function logout() {
  (await cookies()).delete(COOKIE);
}

export async function getAdmin(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secretKey(), { algorithms: ['HS256'] });
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

/** Call at the top of every admin page and server action. */
export async function requireAdmin() {
  const admin = await getAdmin();
  if (!admin) redirect('/admin/login');
  return admin;
}

export const ADMIN_COOKIE = COOKIE;
