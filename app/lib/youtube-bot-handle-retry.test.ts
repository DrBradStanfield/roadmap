// US-15 AC56a: a failed @handle lookup is asked again on the next call; only an answer is kept.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sentry = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('@sentry/react-router', () => sentry);
vi.mock('./youtube-bot-config.server', async (orig) => ({
  ...(await orig<typeof import('./youtube-bot-config.server')>()),
  CHANNEL_ID: 'UC_bot_channel',
}));

const ok = (snippet: object) => new Response(JSON.stringify({ items: [{ snippet }] }), { status: 200 });
const fresh = async () => import('./youtube-bot-api.server');

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  sentry.captureException.mockClear();
});

describe('US-15 AC56a: resolveHandle keeps an answer and asks again after a failure', () => {
  const failures: Array<[string, () => Promise<Response>]> = [
    ['a 503', async () => new Response('busy', { status: 503 })],
    ['a network error', async () => { throw new TypeError('fetch failed'); }],
    ['a 200 whose body is not JSON', async () => new Response('<html>', { status: 200 })],
  ];
  for (const [name, fail] of failures) {
    it(`after ${name}, the next call asks again and gets the handle`, async () => {
      const fetchMock = vi.fn().mockImplementationOnce(fail).mockResolvedValue(ok({ customUrl: '@viewer' }));
      vi.stubGlobal('fetch', fetchMock);
      const { resolveHandle } = await fresh();
      expect(await resolveHandle('tok', 'UC_viewer')).toBeNull();
      expect(sentry.captureException).toHaveBeenCalledTimes(1);
      expect(await resolveHandle('tok', 'UC_viewer')).toBe('@viewer');
      expect(await resolveHandle('tok', 'UC_viewer')).toBe('@viewer');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  }

  it('two failures in a row ask twice, and each is reported', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('busy', { status: 503 }));
    vi.stubGlobal('fetch', fetchMock);
    const { resolveHandle } = await fresh();
    expect(await resolveHandle('tok', 'UC_viewer')).toBeNull();
    expect(await resolveHandle('tok', 'UC_viewer')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentry.captureException).toHaveBeenCalledTimes(2);
  });

  it('a channel YouTube answers with no handle is kept as no handle and not asked again', async () => {
    const fetchMock = vi.fn().mockResolvedValue(ok({}));
    vi.stubGlobal('fetch', fetchMock);
    const { resolveHandle } = await fresh();
    expect(await resolveHandle('tok', 'UC_nohandle')).toBeNull();
    expect(await resolveHandle('tok', 'UC_nohandle')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentry.captureException).not.toHaveBeenCalled();
  });

  it("one channel's failure does not touch another channel's kept handle", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(ok({ customUrl: '@first' }))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValue(ok({ customUrl: '@second' }));
    vi.stubGlobal('fetch', fetchMock);
    const { resolveHandle } = await fresh();
    expect(await resolveHandle('tok', 'UC_first')).toBe('@first');
    expect(await resolveHandle('tok', 'UC_second')).toBeNull();
    expect(await resolveHandle('tok', 'UC_first')).toBe('@first');
    expect(await resolveHandle('tok', 'UC_second')).toBe('@second');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("US-15 AC56a: the bot's own handle is asked again after a failure", () => {
  it('a network error, then the handle, then kept', async () => {
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValue(ok({ customUrl: '@drbradstanfield' }));
    vi.stubGlobal('fetch', fetchMock);
    const { getChannelHandle } = await fresh();
    expect(await getChannelHandle('tok')).toBeNull();
    expect(await getChannelHandle('tok')).toBe('@drbradstanfield');
    expect(await getChannelHandle('tok')).toBe('@drbradstanfield');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('id=UC_bot_channel');
  });
});
