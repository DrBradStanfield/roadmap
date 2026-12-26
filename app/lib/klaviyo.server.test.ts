import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The Klaviyo module captures KLAVIYO_API_KEY / KLAVIYO_LIST_ID into
// module-level consts at import time, so set them BEFORE importing it.
process.env.KLAVIYO_API_KEY = 'pk_test_dummy';
process.env.KLAVIYO_LIST_ID = 'TESTLIST';

import * as Sentry from '@sentry/react-router';
import {
  computeCaptureTrend,
  getKlaviyoCaptureStats,
  subscribeUnlessRefused,
  subscribeToKlaviyo,
  suppressInKlaviyo,
} from './klaviyo.server';

describe('computeCaptureTrend', () => {
  it('reports an increase', () => {
    expect(computeCaptureTrend(150, 100)).toEqual({
      trendPct: 50,
      trendDirection: 'up',
    });
  });

  it('reports a decrease', () => {
    expect(computeCaptureTrend(80, 100)).toEqual({
      trendPct: -20,
      trendDirection: 'down',
    });
  });

  it('reports flat when equal', () => {
    expect(computeCaptureTrend(100, 100)).toEqual({
      trendPct: 0,
      trendDirection: 'flat',
    });
  });

  it('avoids divide-by-zero: prior=0 with signups reads as up 100%', () => {
    expect(computeCaptureTrend(42, 0)).toEqual({
      trendPct: 100,
      trendDirection: 'up',
    });
  });

  it('avoids divide-by-zero: prior=0 and current=0 reads as flat', () => {
    expect(computeCaptureTrend(0, 0)).toEqual({
      trendPct: 0,
      trendDirection: 'flat',
    });
  });

  it('rounds the percentage', () => {
    // (133 - 100) / 100 = 33%
    expect(computeCaptureTrend(133, 100).trendPct).toBe(33);
    // (1 - 3) / 3 = -66.67 -> -67
    expect(computeCaptureTrend(1, 3).trendPct).toBe(-67);
  });
});

describe('US-18 AC10: signing in never undoes an unsubscribe', () => {
  const email = 'person@example.com';
  const profile = (marketing: object) => ({ data: [{ attributes: { subscriptions: { email: { marketing } } } }] });
  const run = async (status: number, body: unknown) => {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => (url.includes('/profiles/?') ? Response.json(body, { status }) : new Response(null, { status: 202 })));
    vi.stubGlobal('fetch', fetchMock);
    await subscribeUnlessRefused('Person@Example.com');
    vi.unstubAllGlobals();
    return fetchMock.mock.calls;
  };

  it.each([
    ['a new address', { data: [] }],
    ['one that never decided', profile({ consent: 'NEVER_SUBSCRIBED', suppression: [], list_suppressions: [] })],
  ])('joins %s, sending the address alone', async (_name, body) => {
    const calls = await run(200, body);
    expect(decodeURIComponent(calls[0][0])).toContain(`filter=equals(email,"${email}")`);
    expect(calls).toHaveLength(2);
    expect(JSON.parse(String(calls[1][1]?.body)).data.attributes.profiles.data[0].attributes).toEqual({ email, subscriptions: { email: { marketing: { consent: 'SUBSCRIBED' } } } });
  });

  it.each([
    ['unsubscribed', 200, profile({ consent: 'UNSUBSCRIBED', suppression: [], list_suppressions: [] })],
    ['suppressed', 200, profile({ consent: 'NEVER_SUBSCRIBED', suppression: [{ reason: 'USER_SUPPRESSED' }], list_suppressions: [] })],
    ['off this list', 200, profile({ consent: 'SUBSCRIBED', suppression: [], list_suppressions: [{ list_id: 'TESTLIST' }] })],
    ['unread, on a refusal', 403, {}],
    ['unread, on an answer in another shape', 200, { data: [{}] }],
  ])('leaves out an address that is %s', async (_name, status, body) => {
    expect(await run(status, body)).toHaveLength(1);
  });
});

// --- getKlaviyoCaptureStats (mocked fetch) ---

const REAL_FETCH = global.fetch;

// Build a profile row that joined N days ago, as Klaviyo's List Profiles
// endpoint returns it (sparse-fielded to joined_group_at).
function profileJoinedDaysAgo(days: number) {
  const joined = new Date(Date.now() - days * 86_400_000).toISOString();
  return { attributes: { joined_group_at: joined } };
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe('getKlaviyoCaptureStats', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });
  afterEach(() => {
    global.fetch = REAL_FETCH;
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  it('returns total + windowed counts + trend from list + a single profile page', async () => {
    const profiles = [
      profileJoinedDaysAgo(5), // last30
      profileJoinedDaysAgo(20), // last30
      profileJoinedDaysAgo(40), // prev30
      profileJoinedDaysAgo(55), // prev30
      profileJoinedDaysAgo(50), // prev30
      { attributes: { joined_group_at: null } }, // ignored
    ];
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/lists/TESTLIST/profiles/')) {
        return jsonResponse({ data: profiles, links: { next: null } });
      }
      // Get List
      return jsonResponse({ data: { attributes: { profile_count: 690 } } });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const stats = await getKlaviyoCaptureStats();
    expect(stats.total).toBe(690);
    expect(stats.last30d).toBe(2);
    expect(stats.prev30d).toBe(3);
    // (2 - 3) / 3 = -33%
    expect(stats.trendDirection).toBe('down');
    expect(stats.trendPct).toBe(-33);
  });

  it('follows the pagination cursor across pages', async () => {
    const page1 = [profileJoinedDaysAgo(5), profileJoinedDaysAgo(10)];
    const page2 = [profileJoinedDaysAgo(40)];
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/lists/TESTLIST/profiles/') && !url.includes('cursor=2')) {
        return jsonResponse({ data: page1, links: { next: 'https://a.klaviyo.com/next?cursor=2' } });
      }
      if (url.includes('cursor=2')) {
        return jsonResponse({ data: page2, links: { next: null } });
      }
      return jsonResponse({ data: { attributes: { profile_count: 3 } } });
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const stats = await getKlaviyoCaptureStats();
    expect(stats.total).toBe(3);
    expect(stats.last30d).toBe(2);
    expect(stats.prev30d).toBe(1);
  });

  it('throws when the Get List call fails (caller falls back)', async () => {
    global.fetch = vi.fn(async (url: string) => {
      if (url.includes('/profiles/')) return jsonResponse({ data: [] });
      return jsonResponse({}, false, 500);
    }) as unknown as typeof fetch;

    await expect(getKlaviyoCaptureStats()).rejects.toThrow(/Get List failed/);
  });

  it('throws when a profile page fails', async () => {
    global.fetch = vi.fn(async (url: string) => {
      if (url.includes('/profiles/')) return jsonResponse({}, false, 429);
      return jsonResponse({ data: { attributes: { profile_count: 5 } } });
    }) as unknown as typeof fetch;

    await expect(getKlaviyoCaptureStats()).rejects.toThrow(/List Profiles failed/);
  });

  it('propagates fetch rejection (timeout/network) so the caller can fall back', async () => {
    global.fetch = vi.fn(async () => {
      throw new Error('The operation was aborted due to timeout');
    }) as unknown as typeof fetch;

    await expect(getKlaviyoCaptureStats()).rejects.toThrow(/timeout/);
  });
});

// --- the console never carries the address (Fly logs are unscrubbed) ---

describe('Klaviyo failure logging keeps the address off the console', () => {
  const ADDRESS = 'synthetic@example.invalid';
  // A Klaviyo 400 echoes the submitted address back in its error detail.
  const ECHO = JSON.stringify({ errors: [{ detail: `Invalid email: ${ADDRESS}` }] });

  afterEach(() => {
    global.fetch = REAL_FETCH;
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  function failWith(body: string, status = 400) {
    global.fetch = vi.fn(async () => ({
      ok: false,
      status,
      text: async () => body,
      json: async () => JSON.parse(body),
    })) as unknown as typeof fetch;
  }

  it('logs status only when a subscription fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    failWith(ECHO);
    await subscribeToKlaviyo({ email: ADDRESS });
    expect(warn).toHaveBeenCalledWith('Klaviyo subscription failed: 400');
    for (const call of warn.mock.calls) {
      expect(JSON.stringify(call)).not.toContain(ADDRESS);
    }
  });

  it.each([190, 195, 199])('sends Sentry an error text with no part of the address when it starts at character %i', async (start) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const capture = vi.spyOn(Sentry, 'captureException').mockImplementation(() => '');
    failWith('x'.repeat(start - 1) + ' ' + ADDRESS + ' is not valid');
    await subscribeToKlaviyo({ email: ADDRESS });
    const { errorText } = (capture.mock.calls[0][1] as { extra: { errorText: string } }).extra;
    expect(errorText).toBe(('x'.repeat(start - 1) + ' [email] is not valid').slice(0, 200));
  });

  it('removes a submitted address the scrub pattern only partly matches', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const capture = vi.spyOn(Sentry, 'captureException').mockImplementation(() => '');
    const malformed = "o'synthetic@example.invalid";
    failWith(`Invalid email: ${malformed}`);
    await subscribeToKlaviyo({ email: malformed });
    expect((capture.mock.calls[0][1] as { extra: { errorText: string } }).extra.errorText).toBe('Invalid email: [email]');
  });

  it('sends Sentry an error text unchanged when it holds no address', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const capture = vi.spyOn(Sentry, 'captureException').mockImplementation(() => '');
    failWith('list is closed');
    await subscribeToKlaviyo({ email: ADDRESS });
    expect((capture.mock.calls[0][1] as { extra: { errorText: string } }).extra.errorText).toBe('list is closed');
  });

  it('logs status only when a suppression fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    failWith(ECHO);
    expect(await suppressInKlaviyo(ADDRESS)).toEqual({ status: 400, retryable: false });
    expect(error).toHaveBeenCalledWith('Klaviyo suppression failed: 400');
    for (const call of error.mock.calls) {
      expect(JSON.stringify(call)).not.toContain(ADDRESS);
    }
  });
});
