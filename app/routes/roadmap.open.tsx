import type { LoaderFunctionArgs } from 'react-router';
import { clientKey, type IpKey } from '../lib/ip-key.server';
import { recordServerEvent } from '../lib/product-events.server';
import { createRateLimiter } from '../lib/rate-limiter';

// Many people can share one address.
const allowClickEvent = createRateLimiter<IpKey>(30, 60_000, 10 * 60_000, { name: 'email click events per IP' });

// Never use the request for the destination. That would allow open redirects.
// Only this page hosts the widget. SHOPIFY_STORE_URL can lack a scheme.
export const ROADMAP_URL = 'https://drstanfield.com/pages/roadmap';

// Calendar events show the bare URL. from=email lets the widget explain an empty record.
export const EMAIL_LANDING_URL = `${ROADMAP_URL}?from=email`;

export async function loader({ request }: LoaderFunctionArgs) {
  const reminder = new URL(request.url).searchParams.get('src') === 'reminder';
  // Count anonymously. Never send an address, hash or query echo.
  // Supabase has no fetch timeout here. Do not delay the redirect.
  if (allowClickEvent(clientKey(request, 'fly'))) void recordServerEvent(reminder ? 'reminder_email_clicked' : 'report_email_clicked');
  return new Response(null, {
    status: 302,
    headers: {
      Location: EMAIL_LANDING_URL,
      // Prevent proxies from caching mail-scanner prefetches and hiding later clicks.
      'Cache-Control': 'no-store',
    },
  });
}
