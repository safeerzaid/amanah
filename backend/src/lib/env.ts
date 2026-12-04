import 'server-only';

/** Reads an optional setting; empty strings count as unset. */
export function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

export const storeCurrency = () => env('STORE_CURRENCY') ?? 'CAD';
export const storeName = () => env('STORE_NAME') ?? 'Amanah Jewellery';

/** Origins allowed to call the public API from a browser (comma-separated). */
export const storefrontOrigins = () =>
  (env('STOREFRONT_ORIGIN') ?? 'http://localhost:5173')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);

/**
 * This backend's own public origin — where the admin lives. Taken from the
 * proxy's headers, so it is right without another setting to keep in step;
 * BACKEND_ORIGIN overrides it if the proxy ever reports something else.
 */
export function publicOrigin(request: Request) {
  const configured = env('BACKEND_ORIGIN');
  if (configured) return configured.replace(/\/$/, '');
  const headers = request.headers;
  const host = headers.get('x-forwarded-host') ?? headers.get('host');
  const proto = headers.get('x-forwarded-proto') ?? 'https';
  if (host) return `${proto}://${host}`;
  return new URL(request.url).origin;
}

/** Turns a storefront-relative image path (e.g. /images/x.jpg) into a full URL for admin previews. */
export const previewUrl = (url: string) => (url.startsWith('/') ? `${storefrontOrigins()[0] ?? ''}${url}` : url);
