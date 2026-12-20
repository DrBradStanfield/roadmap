// US-27 AC5b: a 401 on the list, thread or replies read drops the cached Google token, so the next tick
// fetches a new one; any other failed read of these keeps it.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('./youtube-bot-config.server', async (orig) => ({
  ...(await orig<typeof import('./youtube-bot-config.server')>()),
  CHANNEL_ID: 'UC_bot_channel',
}));

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const tokens = ['test-token-good', 'test-token-fresh'];

/** Google answers the token endpoint with the next token, and every Data API read with `status`. */
function google(status: number, body: string) {
  let issued = 0;
  const fetchMock = vi.fn(async (url: string | URL) => String(url) === TOKEN_URL
    ? new Response(JSON.stringify({ access_token: tokens[issued++], expires_in: 3600 }), { status: 200 })
    : new Response(body, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return { tokenCalls: () => fetchMock.mock.calls.filter(([url]) => String(url) === TOKEN_URL).length };
}

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
});

type Api = typeof import('./youtube-bot-api.server');
const readers: Array<[string, (api: Api, token: string) => Promise<unknown>]> = [
  ['listRecentThreads', (api, token) => api.listRecentThreads(token)],
  ['readThreadState', (api, token) => api.readThreadState(token, 'thread-1')],
  ['readReplies', (api, token) => api.readReplies(token, 'thread-1')],
];

describe('US-27 AC5b: a failed read and the cached Google token', () => {
  for (const [name, read] of readers) {
    it(`${name}: a 401 drops the cached token, so the next call fetches a fresh one`, async () => {
      const g = google(401, '{"error":{"errors":[{"reason":"authError"}]}}');
      const api = await import('./youtube-bot-api.server');
      expect(await api.getAccessToken()).toBe('test-token-good');
      await expect(read(api, 'test-token-good')).rejects.toThrow(/failed: 401/);
      expect(await api.getAccessToken()).toBe('test-token-fresh');
      expect(g.tokenCalls()).toBe(2);
    });

    for (const [status, body] of [[403, '{"error":{"errors":[{"reason":"quotaExceeded"}]}}'], [429, 'slow down'], [500, 'busy']] as const) {
      it(`${name}: a ${status} keeps the cached token`, async () => {
        const g = google(status, body);
        const api = await import('./youtube-bot-api.server');
        expect(await api.getAccessToken()).toBe('test-token-good');
        await expect(read(api, 'test-token-good')).rejects.toThrow(`failed: ${status}`);
        expect(await api.getAccessToken()).toBe('test-token-good');
        expect(g.tokenCalls()).toBe(1);
      });
    }
  }

  it('listRecentThreads: a failed list keeps its message, status then the first 200 characters of the body', async () => {
    google(500, 'b'.repeat(250));
    const api = await import('./youtube-bot-api.server');
    await expect(api.listRecentThreads('test-token-good')).rejects.toMatchObject({ message: `YouTube list failed: 500 ${'b'.repeat(200)}` });
  });
});
