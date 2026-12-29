import { afterEach, expect, it, vi } from 'vitest';
import { sendFeedback } from './server-api';
import { Sentry } from './sentry';
vi.mock('./sentry', () => ({ Sentry: { captureException: vi.fn() } }));

it.each(['network', 'parse'])('US-19 reports feedback %s failure once in fixed words', async failure => {
  vi.mocked(Sentry.captureException).mockClear();
  vi.stubGlobal('fetch', async () => {
    if (failure === 'network') throw new Error('private');
    return new Response('private', { headers: { 'Content-Type': 'application/json' } });
  });
  expect(await sendFeedback('test@example.com', 'private')).toBe('unknown');
  expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(new Error('Error sending feedback'));
});

import { sendGuestReport } from './roadmap-data';
vi.mock('./build-flags', () => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));
afterEach(() => { vi.unstubAllGlobals(); });

it.each([403, 503, 0])('US-18 US-19 email and feedback after %i', async status => {
  vi.stubGlobal('fetch', async () => {
    if (!status) throw new TypeError();
    return Response.json({ success: false, error: 'Denied' }, { status });
  });
  expect(await sendFeedback('test@example.com', 'hello')).toBe(status === 403 ? false : 'unknown');
  expect((await sendGuestReport('test@example.com')).error).toBe(status === 403 ? 'Denied' : 'We may not have received your email. Please try again.');
});
