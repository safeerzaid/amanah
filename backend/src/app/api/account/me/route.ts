import { z } from 'zod';
import { customerFromRequest, publicCustomer, requireCustomer } from '@/lib/customer-auth';
import { db } from '@/lib/db';
import { handle, json, rateLimit, readJson } from '@/lib/http';

// GET /api/account/me — who is signed in. 200 with null when nobody is, so the
// storefront can ask on every load without treating it as an error.
export const GET = handle(async (request: Request) => {
  const customer = await customerFromRequest(request);
  return json({ customer: customer ? publicCustomer(customer) : null });
});

const updateSchema = z.object({
  firstName: z.string().trim().min(1).max(80).optional(),
  lastName: z.string().trim().min(1).max(80).optional(),
  phone: z.string().trim().max(30).optional(),
  address: z.record(z.string(), z.string()).nullable().optional(),
});

// PATCH /api/account/me — update the shopper's own details.
export const PATCH = handle(async (request: Request) => {
  rateLimit(request, 'account-update', 30, 10 * 60_000);
  const customer = await requireCustomer(request);
  const body = await readJson(request, updateSchema);

  const updated = await db.customer.update({
    where: { id: customer.id },
    data: {
      ...(body.firstName !== undefined ? { firstName: body.firstName } : {}),
      ...(body.lastName !== undefined ? { lastName: body.lastName } : {}),
      ...(body.phone !== undefined ? { phone: body.phone } : {}),
      ...(body.address !== undefined ? { address: body.address ?? undefined } : {}),
    },
  });
  return json({ customer: publicCustomer(updated) });
});
