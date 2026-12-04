import { z } from 'zod';
import { authenticate } from '@/lib/auth';
import { isAdminEmail, issueToken, publicCustomer, verifyPassword } from '@/lib/customer-auth';
import { db } from '@/lib/db';
import { publicOrigin } from '@/lib/env';
import { handle, HttpError, json, rateLimit, readJson } from '@/lib/http';

const schema = z.object({
  email: z.email().max(200),
  password: z.string().min(1).max(200),
});

// POST /api/account/login
// One sign-in form serves both the shop owner and shoppers. When the email is
// the admin's, no password is checked here: the answer just points the browser
// at the admin site, where signing in sets the admin's own cookie on its own
// domain. Shoppers get a bearer token.
export const POST = handle(async (request: Request) => {
  rateLimit(request, 'account-login', 10, 15 * 60_000);
  const { email, password } = await readJson(request, schema);
  const addr = email.trim().toLowerCase();

  // The owner's password is checked here too, so this cannot be used to find
  // out which address runs the shop. The storefront then posts the same
  // credentials to /admin/login/start, which is what sets the admin cookie —
  // it has to be a top-level form post, not a fetch, for the browser to keep it.
  if (isAdminEmail(addr)) {
    const result = await authenticate(addr, password);
    if ('error' in result) throw new HttpError(401, 'Email or password is incorrect.');
    return json({ role: 'admin', handoffUrl: `${publicOrigin(request)}/admin/login/start` });
  }

  const customer = await db.customer.findUnique({ where: { email: addr } });
  // Hash a throwaway value when there is no account, so a missing email and a
  // wrong password take about the same time to answer.
  const hash = customer?.passwordHash ?? '$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidin';
  const ok = await verifyPassword(password, hash);
  if (!customer || !ok) throw new HttpError(401, 'Email or password is incorrect.');

  return json({ role: 'customer', token: await issueToken(customer.id), customer: publicCustomer(customer) });
});
