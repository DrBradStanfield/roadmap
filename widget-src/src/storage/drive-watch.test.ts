/**
 * @vitest-environment jsdom
 *
 * US-34 AC1 — Google Drive's change signal.
 *
 * Drive gives a browser no long-poll, so the signal is its changes feed read
 * on a three-second beat. These pin what that loop owes the store: a re-read
 * when the feed names OUR file and silence when it names someone else's, a
 * page token that moves forward, backoff on failure, and an abort that ends it.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GoogleDriveAdapter } from './drive';

const START = 'https://www.googleapis.com/drive/v3/changes/startPageToken';
const FILE_ID = 'file-abc';

let urls: string[] = [];
let answer: (url: string) => unknown = () => ({});
/** An answer that never comes. */
const STALL = Symbol('stall');
/** The signal of each request that got STALL, in order. */
let stalled: AbortSignal[] = [];

function adapter(): GoogleDriveAdapter {
  localStorage.setItem(
    'health_roadmap_gdrive',
    JSON.stringify({ fileIds: { 'health-roadmap.json': FILE_ID } }),
  );
  localStorage.setItem(
    'health_roadmap_gdrive_tokens',
    JSON.stringify({ accessToken: 'at', expiresAt: Date.now() + 3_600_000 }),
  );
  return new GoogleDriveAdapter({
    clientId: 'c',
    scope: 's',
    redirectUri: 'https://example.test/',
    exchangeUrl: 'https://example.test/exchange',
  });
}

const changesCalls = () => urls.filter((u) => u.includes('/changes?'));

async function settle(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.advanceTimersByTimeAsync(0);
}

describe('US-34 AC1 — GoogleDriveAdapter.watch', () => {
  beforeEach(() => {
    urls = [];
    stalled = [];
    vi.useFakeTimers();
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      urls.push(url);
      init.signal?.throwIfAborted();
      const json = answer(url);
      if (json === null) return Promise.reject(new TypeError('network down'));
      if (json === STALL) {
        // Drive took the request and never answers: only an abort ends it.
        stalled.push(init.signal!);
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        });
      }
      return Promise.resolve(new Response(JSON.stringify(json), { status: 200 }));
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('re-reads when the feed names our file, and moves the page token on', async () => {
    let pages = 0;
    answer = (url) => {
      if (url === START) return { startPageToken: 't1' };
      return ++pages === 1
        ? { changes: [{ fileId: FILE_ID }], newStartPageToken: 't2' }
        : { changes: [], newStartPageToken: 't2' };
    };
    const onChange = vi.fn();
    const stop = new AbortController();
    adapter().watch('health-roadmap.json', onChange, stop.signal);
    await settle();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(changesCalls()[0]).toContain('pageToken=t1');
    expect(changesCalls()[0]).toContain('fields=newStartPageToken,nextPageToken,changes(fileId)');

    // Three seconds is the beat; nothing happens before it.
    await settle(2_000);
    expect(changesCalls()).toHaveLength(1);
    await settle(1_500);
    expect(changesCalls()[1]).toContain('pageToken=t2');
    stop.abort();
  });

  it('says nothing when the change belongs to another file', async () => {
    answer = (url) =>
      url === START
        ? { startPageToken: 't1' }
        : { changes: [{ fileId: 'chat-history-file' }], newStartPageToken: 't2' };
    const onChange = vi.fn();
    const stop = new AbortController();
    adapter().watch('health-roadmap.json', onChange, stop.signal);
    await settle(10_000);

    expect(changesCalls().length).toBeGreaterThan(1);
    expect(onChange).not.toHaveBeenCalled();
    stop.abort();
  });

  it('US-34 AC1a: a good page resets the delay and abort ends the next wait', async () => {
    answer = url => {
      if (url === START) return { startPageToken: 't' };
      return changesCalls().length === 2 ? { changes: [] } : null;
    };
    const stop = new AbortController();
    adapter().watch('health-roadmap.json', vi.fn(), stop.signal);
    await settle(6_000); // failure, recovery at 3 s, another failure at 6 s
    expect(changesCalls()).toHaveLength(3);
    await settle(2_999);
    expect(changesCalls()).toHaveLength(3);
    await settle(1);
    expect(changesCalls()).toHaveLength(4);
    stop.abort();
    await settle(60_000);
    expect(changesCalls()).toHaveLength(4);
  });

  it('backs off, doubling, and starts from a fresh page token after a failure', async () => {
    answer = () => null;
    const stop = new AbortController();
    adapter().watch('health-roadmap.json', vi.fn(), stop.signal);
    await settle();
    expect(urls.filter((u) => u === START)).toHaveLength(1);

    await settle(3_100); // first retry: three seconds
    expect(urls.filter((u) => u === START)).toHaveLength(2);
    await settle(3_100); // the second waits six
    expect(urls.filter((u) => u === START)).toHaveLength(2);
    await settle(3_100);
    expect(urls.filter((u) => u === START)).toHaveLength(3);
    stop.abort();
  });

  it('after a failure, re-reads once on the fresh page token: a change made in the gap is not lost (US-34 AC1a)', async () => {
    // The feed read fails (the network dropped). Drive's fresh page token
    // starts at "now", so a change another device made before it never
    // appears in the feed: the watch has to say "look" itself, once.
    let down = false;
    answer = (url) => {
      if (down) return null;
      return url === START ? { startPageToken: 't1' } : { changes: [], newStartPageToken: 't1' };
    };
    const onChange = vi.fn();
    const stop = new AbortController();
    adapter().watch('health-roadmap.json', onChange, stop.signal);
    await settle();
    expect(onChange).not.toHaveBeenCalled(); // a clean start owes nothing: the store has just loaded

    down = true;
    await settle(3_000); // the next beat's read fails
    await settle(3_000); // the first retry fails too
    expect(onChange).not.toHaveBeenCalled(); // nothing to say while Drive cannot be asked
    down = false;
    await settle(6_000); // the second retry gets a fresh page token
    expect(urls.filter((u) => u === START)).toHaveLength(3);
    expect(onChange).toHaveBeenCalledTimes(1);

    await settle(30_000); // a quiet feed afterwards: no further re-reads
    expect(onChange).toHaveBeenCalledTimes(1);
    stop.abort();
  });

  it('one dropped beat, then a fresh page token: exactly one re-read (US-34 AC1a)', async () => {
    // The commonest blip: a single failed read, and the first retry works.
    let down = false;
    answer = (url) => {
      if (down) return null;
      return url === START ? { startPageToken: 't1' } : { changes: [], newStartPageToken: 't1' };
    };
    const onChange = vi.fn();
    const stop = new AbortController();
    adapter().watch('health-roadmap.json', onChange, stop.signal);
    await settle();

    down = true;
    await settle(3_000); // the next beat's read fails
    expect(onChange).not.toHaveBeenCalled();
    down = false;
    await settle(3_000); // the first retry gets a fresh page token
    expect(urls.filter((u) => u === START)).toHaveLength(2);
    expect(onChange).toHaveBeenCalledTimes(1);

    await settle(30_000);
    expect(onChange).toHaveBeenCalledTimes(1);
    stop.abort();
  });

  it('a failure, then an abort while the fresh page token is on its way: no re-read (US-34 AC1a)', async () => {
    // The tab is hidden (the watch is aborted) after a failure, while the
    // retry's token request is in the air. Its answer still arrives, but a
    // watch that has been stopped owes the store nothing.
    let down = false;
    const stop = new AbortController();
    answer = (url) => {
      if (down) return null;
      if (url !== START) return { changes: [], newStartPageToken: 't1' };
      if (urls.filter((u) => u === START).length === 2) stop.abort(); // the retry's request
      return { startPageToken: 't1' };
    };
    const onChange = vi.fn();
    adapter().watch('health-roadmap.json', onChange, stop.signal);
    await settle();

    down = true;
    await settle(3_000); // the next beat's read fails
    down = false;
    await settle(3_000); // the retry asks for a token, and the abort lands meanwhile
    expect(urls.filter((u) => u === START)).toHaveLength(2);
    expect(onChange).not.toHaveBeenCalled();
    await settle(300_000);
    expect(urls.filter((u) => u === START)).toHaveLength(2);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a token that answers while the feed keeps failing: re-reads follow the back-off (US-34 AC1a)', async () => {
    // Only a good changes read resets the back-off, so a working token on a
    // failing feed re-reads at 3, 9, 21, 45 and 93 s, then once a minute.
    answer = (url) => (url === START ? { startPageToken: 't1' } : null);
    const onChange = vi.fn();
    const stop = new AbortController();
    adapter().watch('health-roadmap.json', onChange, stop.signal);
    await settle();
    for (let i = 0; i < 60; i++) await settle(10_000); // ten minutes
    expect(onChange).toHaveBeenCalledTimes(13); // 5 while doubling, then 153 s, 213 s ... 573 s
    stop.abort();
  });

  describe('a feed read Drive never answers (US-34 AC1c)', () => {
    // AbortSignal.timeout runs on the real clock; this one runs on the fake one.
    beforeEach(() => {
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(new DOMException('synthetic deadline', 'TimeoutError')), ms);
        return controller.signal;
      });
    });
    afterEach(() => vi.restoreAllMocks());

    it('is given up at 30 s, then the watch starts over and a later change still reaches the store', async () => {
      let reads = 0;
      answer = (url) => {
        if (url === START) return { startPageToken: 't1' };
        reads++;
        if (reads === 1) return STALL;
        return reads === 3 ? { changes: [{ fileId: FILE_ID }], newStartPageToken: 't2' } : { changes: [], newStartPageToken: 't1' };
      };
      const onChange = vi.fn();
      const stop = new AbortController();
      adapter().watch('health-roadmap.json', onChange, stop.signal);
      await settle();
      expect(changesCalls()).toHaveLength(1);

      await settle(30_000 - 1); // still waiting on Drive, and nothing else asked
      expect(urls.filter((u) => u === START)).toHaveLength(1);
      expect(changesCalls()).toHaveLength(1);
      await settle(1); // the deadline gives the read up; the back-off's 3 s starts
      await settle(3_000);
      expect(urls.filter((u) => u === START)).toHaveLength(2);
      expect(onChange).toHaveBeenCalledTimes(1); // AC1a: the recovery re-reads once

      await settle(3_000); // the second read is quiet, the third names our file
      await settle(3_000);
      expect(onChange).toHaveBeenCalledTimes(2);
      stop.abort();
    });

    it('a tab hidden while the read hangs ends the watch at once, with no retry', async () => {
      answer = (url) => (url === START ? { startPageToken: 't1' } : STALL);
      const onChange = vi.fn();
      const stop = new AbortController();
      adapter().watch('health-roadmap.json', onChange, stop.signal);
      await settle();
      const madeSoFar = urls.length;
      stop.abort();
      expect(stalled.map((s) => s.aborted)).toEqual([true]); // the hanging read itself is cancelled, not left to its deadline
      await settle(300_000);
      expect(urls).toHaveLength(madeSoFar);
      expect(onChange).not.toHaveBeenCalled();
    });
  });

  it('makes no request once the signal is aborted', async () => {
    answer = (url) => (url === START ? { startPageToken: 't1' } : { changes: [], newStartPageToken: 't1' });
    const stop = new AbortController();
    adapter().watch('health-roadmap.json', vi.fn(), stop.signal);
    await settle();
    const madeSoFar = urls.length;

    stop.abort();
    await settle(300_000);
    expect(urls).toHaveLength(madeSoFar);
  });
});
