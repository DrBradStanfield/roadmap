import { type ActionFunctionArgs } from "react-router";
import { authenticate } from '../shopify.server';
import { createRateLimiter } from '../lib/rate-limiter';
import { isBotUA } from '../lib/bot-detect';
import { BODY_TOO_LARGE, parseSimpleRequestJson } from '../lib/local-first-route.server';
import { clientKey, type IpKey, type PlainKey } from '../lib/ip-key.server';
import { parseProductEvent, recordProductEvent } from '../lib/product-events.server';

const checkEventRateLimit = createRateLimiter<PlainKey>(20, 60_000, 5 * 60_000, { name: 'events per visitor' });
// Rotating the visitor id in the body defeats the per-visitor limit.
// The caller cannot choose the IP. The limit allows for CGNAT.
const checkEventIpRateLimit = createRateLimiter<IpKey>(600, 60 * 60_000, 10 * 60_000, { name: 'events per IP' });

export async function action({ request }: ActionFunctionArgs) {
  await authenticate.public.appProxy(request);

  if (isBotUA(request.headers.get('user-agent'))) {
    return Response.json({ success: false, error: 'bot' });
  }

  const body = await parseSimpleRequestJson(request);
  if (body === BODY_TOO_LARGE) return Response.json({ success: false, error: 'Request too large' }, { status: 413 });

  const event = parseProductEvent(body);
  if (!event) {
    return Response.json({ success: false, error: 'Invalid event' }, { status: 400 });
  }

  if (!checkEventIpRateLimit(clientKey(request, 'shopify')) || !checkEventRateLimit(event.visitorId)) {
    return Response.json({ success: false, error: 'Rate limited' }, { status: 429 });
  }

  await recordProductEvent(event);

  return Response.json({ success: true });
}
