import { NextResponse } from 'next/server';
import { authenticate, sessionCookie } from '@/lib/auth';
import { publicOrigin, storefrontOrigins } from '@/lib/env';

// POST /admin/login/start
// The storefront's sign-in form posts here when the credentials belong to the
// shop owner, so they type their password once and land in the dashboard.
//
// It has to be a real form submission rather than a fetch: the session cookie
// is SameSite=Lax, and a browser only keeps a cookie set on a response to a
// top-level navigation when the request came from another site. A fetch from
// the storefront would have its cookie dropped.
//
// Being open to cross-site posts is not a CSRF hole: it only ever signs
// somebody in, and only with credentials they already had.
export async function POST(request: Request) {
  const form = await request.formData().catch(() => null);
  const email = String(form?.get('email') ?? '');
  const password = String(form?.get('password') ?? '');

  const result = await authenticate(email, password);

  if ('error' in result) {
    // Send them back where they came from, rather than to a second login page.
    const back = storefrontOrigins()[0] ?? publicOrigin(request);
    const url = new URL('/account', back);
    url.searchParams.set('signin', 'failed');
    return NextResponse.redirect(url, 303);
  }

  // 303, so the browser follows with GET and the Lax cookie rides along.
  const response = NextResponse.redirect(new URL('/admin', publicOrigin(request)), 303);
  const cookie = sessionCookie(result.token);
  response.cookies.set(cookie.name, cookie.value, cookie);
  return response;
}
