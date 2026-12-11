/**
 * The product-event route limited only on the body-supplied `visitorId`, so a
 * script that rotated it had no limit at all. The second limiter keys on the
 * shopper's IP — the one key the caller cannot choose (K5).
 */
import { describe, it, expect, vi } from 'vitest';
import crypto from 'node:crypto';

vi.mock('../shopify.server', () => ({
  authenticate: { public: { appProxy: vi.fn(async () => ({})) } },
}));
vi.mock('../lib/product-events.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recordProductEvent: vi.fn(async () => {}),
}));

import { action } from './api.events';
import { authenticate } from '../shopify.server';
import { recordProductEvent } from '../lib/product-events.server';
import { SMALL_BODY_CAP } from '../lib/capped-body.server';
import { streamingPost } from '../lib/capped-body.test-helpers';
import { ipKeyedLimitCases } from '../lib/ip-key.test-helpers';

const SHOPIFY_EGRESS = '35.1.2.3';

function emit(shopper: string) {
  return action({
    request: new Request('https://drstanfield.com/api/events', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'fly-client-ip': SHOPIFY_EGRESS,
        'x-forwarded-for': `${shopper}, ${SHOPIFY_EGRESS}`,
      },
      body: JSON.stringify({ eventName: 'results_viewed', visitorId: crypto.randomUUID() }),
    }),
    params: {},
  } as unknown as Parameters<typeof action>[0]);
}

describe('api.events', () => {
  it('bounds a rotating visitorId per IP, and only that IP', async () => {
    const shopper = '198.51.100.40';
    for (let i = 0; i < 600; i++) {
      expect((await emit(shopper)).status).toBe(200);
    }
    expect((await emit(shopper)).status).toBe(429);
    expect((await emit('198.51.100.41')).status).toBe(200);
  });
});

// The app-proxy signature is the route's only gate; the mock above passes it, so
// this case refuses once and holds that the route still asks (US-09, product events).
describe('US-09: an unsigned events request stops at the app-proxy check', () => {
  it('rethrows the refusal and records nothing', async () => {
    const refusal = new Response('Bad Request', { status: 400 });
    vi.mocked(authenticate.public.appProxy).mockRejectedValueOnce(refusal);
    vi.mocked(recordProductEvent).mockClear();
    await expect(emit('198.51.100.42')).rejects.toBe(refusal);
    expect(recordProductEvent).not.toHaveBeenCalled();
  });
});

describe('US-52 AC4k: the events limit per IP keys on the one per-IP bucket', () => {
  ipKeyedLimitCases({
    limit: 600, windowMs: 60 * 60_000, v6: '2001:db8:e1', v4: '100.72',
    allowed: async (ip) => (await emit(ip)).status !== 429,
  });
});

describe('api.events body cap (US-09 AC25)', () => {
  it('answers 413 to a chunked body over 64 KB and stops reading', async () => {
    const { request, pulled } = streamingPost('https://drstanfield.com/api/events', 100 * SMALL_BODY_CAP);
    const res = await action({ request, params: {} } as unknown as Parameters<typeof action>[0]);
    expect(res.status).toBe(413);
    expect(pulled.bytes).toBeLessThanOrEqual(SMALL_BODY_CAP + 2 * 16 * 1024);
  });
});
