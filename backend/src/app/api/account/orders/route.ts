import { requireCustomer } from '@/lib/customer-auth';
import { db } from '@/lib/db';
import { handle, json } from '@/lib/http';

// GET /api/account/orders — the signed-in shopper's own orders, newest first.
// Pending orders are left out: an order that was never paid for is not history.
export const GET = handle(async (request: Request) => {
  const customer = await requireCustomer(request);

  const orders = await db.order.findMany({
    where: { customerId: customer.id, status: { not: 'PENDING' } },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { items: true },
  });

  return json({
    orders: orders.map((o) => ({
      id: o.id,
      reference: o.id.slice(-8).toUpperCase(),
      status: o.status,
      placedAt: o.createdAt,
      currency: o.currency,
      // Whole units, to match how the storefront prints prices everywhere else.
      total: Math.round(o.subtotal / 100),
      shipping: Math.round(o.shipping / 100),
      discount: Math.round(o.discount / 100),
      couponCode: o.couponCode,
      items: o.items.map((i) => ({
        name: i.name,
        variant: i.variant,
        qty: i.qty,
        price: Math.round(i.unitPrice / 100),
      })),
    })),
  });
});
