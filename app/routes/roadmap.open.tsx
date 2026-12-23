import type { LoaderFunctionArgs } from 'react-router';
import { recordServerEvent } from '../lib/product-events.server';

// Never use the request for the destination. That would allow open redirects.
// Only this page hosts the widget. SHOPIFY_STORE_URL can lack a scheme.
export const ROADMAP_URL = 'https://drstanfield.com/pages/roadmap';

// Calendar events show the bare URL. from=email lets the widget explain an empty record.
export const EMAIL_LANDING_URL = `${ROADMAP_URL}?from=email`;

export async function loader({ request }: LoaderFunctionArgs) {
  const reminder = new URL(request.url).searchParams.get('src') === 'reminder';
  // Count anonymously. Never send an address, hash or query echo.
  // Supabase has no fetch timeout here. Do not delay the redirect.
  void recordServerEvent(reminder ? 'reminder_email_clicked' : 'report_email_clicked');
  return new Response(null, {
    status: 302,
    headers: {
      Location: EMAIL_LANDING_URL,
      // Prevent proxies from caching mail-scanner prefetches and hiding later clicks.
      'Cache-Control': 'no-store',
    },
  });
}
