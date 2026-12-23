import { type ActionFunctionArgs } from 'react-router';
import * as z from '../../packages/health-core/src/zod-classic';
import { authenticate } from '../shopify.server';
import { getCustomerId } from '../lib/route-helpers.server';
import { BODY_TOO_LARGE, parseSimpleRequestJson } from '../lib/local-first-route.server';
import { createRateLimiter } from '../lib/rate-limiter';
import type { PlainKey } from '../lib/ip-key.server';
import { recordServerEvent } from '../lib/product-events.server';
import {
  subscriptionActionsEnabled,
  postSubscriptionAction,
  invalidateSubscriptions,
  SUBSCRIPTION_REASONS,
} from '../lib/subscription-gateway.server';

// The gateway limits changes to 3 a day. This limit guards against request loops.
const checkRateLimit = createRateLimiter<PlainKey>(10, 60 * 60_000, 10 * 60_000, { name: 'subscription actions per customer' });

const bodySchema = z.object({
  token: z.string().min(20).max(1300),
  reason: z.enum(SUBSCRIPTION_REASONS).optional().nullable(),
}).strict();

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') return Response.json({ success: false, error: 'Method not allowed' }, { status: 405 });
  // Keep subscription actions hidden on the education app.
  if (!subscriptionActionsEnabled()) return Response.json({ success: false, error: 'Not found' }, { status: 404 });

  // Shopify app proxy authentication throws a 400 for a missing or invalid signature.
  await authenticate.public.appProxy(request);
  const customerId = getCustomerId(request);
  if (!customerId) return Response.json({ success: false, error: 'login_required' }, { status: 401 });

  // Requiring JSON blocks plain cross-site forms. Another site cannot read the token in the chat response.
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) {
    return Response.json({ success: false, error: 'JSON required' }, { status: 415 });
  }
  const body = await parseSimpleRequestJson(request);
  if (body === BODY_TOO_LARGE) return Response.json({ success: false, error: 'Request too large' }, { status: 413 });
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ success: false, error: 'Invalid input' }, { status: 400 });

  if (!checkRateLimit(customerId)) return Response.json({ success: false, status: 'refused', code: 'busy' }, { status: 429 });

  // Forward this request as signed. The gateway rechecks Shopify’s signature,
  // the one-time token and eligibility before changing the subscription.
  const result = await postSubscriptionAction(request, parsed.data.token, parsed.data.reason ?? null);
  // The next chat turn must reread subscriptions whatever the outcome.
  invalidateSubscriptions(customerId);
  // Record only the event name. Only the server knows the store accepted the change.
  if (result.status === 'done' || result.status === 'accepted') void recordServerEvent('subscription_action_confirmed');
  return Response.json({ success: result.status !== 'refused' && result.status !== 'unconfirmed', ...result });
}

