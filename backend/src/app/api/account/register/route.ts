import { z } from 'zod';
import { checkPassword, hashPassword, isAdminEmail, issueToken, publicCustomer } from '@/lib/customer-auth';
import { db } from '@/lib/db';
import { handle, HttpError, json, rateLimit, readJson } from '@/lib/http';

const schema = z.object({
  email: z.email().max(200),
  password: z.string().min(1).max(200),
  firstName: z.string().trim().min(1).max(80),
  lastName: z.string().trim().min(1).max(80),
  phone: z.string().trim().max(30).optional().default(''),
});

// POST /api/account/register — create a shopper account and sign them straight in.
export const POST = handle(async (request: Request) => {
  rateLimit(request, 'register', 10, 60 * 60_000);
  const body = await readJson(request, schema);
  const email = body.email.trim().toLowerCase();

  // The shop owner signs in on the admin site, not here.
  if (isAdminEmail(email)) throw new HttpError(409, 'This email is already in use.');
  checkPassword(body.password);

  const existing = await db.customer.findUnique({ where: { email } });
  // Deliberately the same wording as the admin clash above, so this page can't
  // be used to find out which emails have accounts.
  if (existing) throw new HttpError(409, 'This email is already in use.');

  const customer = await db.customer.create({
    data: {
      email,
      passwordHash: await hashPassword(body.password),
      firstName: body.firstName,
      lastName: body.lastName,
      phone: body.phone,
    },
  });

  // Orders placed as a guest with this email become part of the new account.
  await db.order.updateMany({ where: { email, customerId: null }, data: { customerId: customer.id } });

  return json({ token: await issueToken(customer.id), customer: publicCustomer(customer) }, 201);
});
