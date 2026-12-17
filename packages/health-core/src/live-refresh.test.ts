/**
 * The US-34 live re-read in the engine, as the iPhone app will drive it:
 * visible()/hidden() from the scene phase, pushed() from the store's change
 * signal, timers and clock from the host. The widget's live-refresh tests pin
 * the same rules through the DOM.
 */
import { describe, expect, it, vi } from 'vitest';
import { LiveRefresh, transition } from './live-refresh';
import { REMOTE_POLL_MS, REMOTE_THROTTLE_MS, type RecordSession } from './record-session';
import type { RecordHost } from './record-host';
import { StorageError } from './adapter';
import { SchemaTooNewError } from './migrate';
import { MemoryAdapter } from './memory-adapter';

function rig(opts: { tier?: 'device' | 'cloud'; watch?: boolean; revision?: () => string | null } = {}) {
  let now = 1_000_000;
  let visible: boolean | 'throws' = true;
  const timers = new Map<number, { at: number; run: () => void }>();
  let nextId = 0;
  let watching = 0;
  let onChange: (() => void) | null = null;
  // Nothing owed: these tests pin the re-read; live-refresh.retry.test.ts pins the retry (US-09 AC30).
  const session = { lastRefreshAt: 0, seenRevision: 'r1' as string | null, retry: () => null };
  const reread = vi.fn(async () => { session.lastRefreshAt = now; });
  const base = {
    store: new MemoryAdapter(),
    clock: { now: () => now },
    timers: {
      set: (run: () => void, ms: number) => { timers.set(nextId, { at: now + ms, run }); return nextId++; },
      clear: (id: unknown) => void timers.delete(id as number),
    },
    ...(opts.watch ? { watch: (fn: () => void) => { watching++; onChange = fn; return () => { watching--; onChange = null; }; } } : {}),
    ...(opts.revision ? { sync: { revision: opts.revision, readSync: () => ({ body: null, version: null }), writeSync: () => ({ version: '' }) } } : {}),
  };
  const host = (opts.tier === 'device'
    ? { ...base, tier: 'device', clearNamedFiles: () => {} }
    : { ...base, tier: 'cloud' }) as unknown as RecordHost;
  const live = new LiveRefresh(session as unknown as RecordSession, host, { reread, isVisible: () => { if (visible === 'throws') throw new Error('scene phase unavailable'); return visible; } });
  /** Move the clock on, running every timer that falls due, in order. */
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = end;
  };
  return {
    live, reread, session, timers, advance, now: () => now,
    setVisible: (v: boolean | 'throws') => { visible = v; },
    push: () => onChange?.(),
    watching: () => watching,
  };
}

describe('LiveRefresh (US-34)', () => {
  it('polls every minute while visible, and reads nothing while hidden (AC1)', async () => {
    const r = rig();
    r.live.start();
    r.advance(REMOTE_POLL_MS);
    expect(r.reread).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    r.setVisible(false);
    r.live.hidden();
    r.advance(2 * REMOTE_POLL_MS);
    expect(r.reread).toHaveBeenCalledTimes(1);
    r.setVisible(true);
    r.advance(REMOTE_POLL_MS);
    expect(r.reread).toHaveBeenCalledTimes(2);
    r.live.stop();
    expect(r.timers.size).toBe(0);
  });

  it('runs no poll when the store has a change signal, and reads on a push (AC1)', () => {
    const r = rig({ watch: true });
    r.live.start();
    expect(r.watching()).toBe(1);
    expect(r.timers.size).toBe(0);
    r.push();
    expect(r.reread).toHaveBeenCalledTimes(1);
  });

  it('holds a push the throttle swallowed until the window is out', async () => {
    const r = rig({ watch: true });
    r.live.start();
    r.push();
    r.advance(1_000);
    r.push(); // inside the window: waits, never dropped
    expect(r.reread).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    r.advance(REMOTE_THROTTLE_MS);
    expect(r.reread).toHaveBeenCalledTimes(2);
  });

  it('drops a cloud watch while hidden and takes it up on return; the catch-up waits out the throttle', async () => {
    const r = rig({ watch: true });
    r.live.start();
    r.push();
    r.setVisible(false);
    r.live.hidden();
    expect(r.watching()).toBe(0);
    r.setVisible(true);
    r.live.visible();
    expect(r.watching()).toBe(1);
    // It read within the window just before hiding: the catch-up is queued, not dropped.
    expect(r.reread).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    r.advance(REMOTE_THROTTLE_MS);
    expect(r.reread).toHaveBeenCalledTimes(2);
  });

  it('keeps the device tier watching while hidden, and skips a return when the stored revision has not moved (AC6)', () => {
    let revision = 'r1';
    const r = rig({ tier: 'device', watch: true, revision: () => revision });
    r.setVisible(false);
    r.live.start();
    expect(r.watching()).toBe(1);
    r.live.hidden();
    expect(r.watching()).toBe(1);
    r.setVisible(true);
    r.live.visible();
    expect(r.reread).not.toHaveBeenCalled();
    revision = 'r2';
    r.advance(REMOTE_THROTTLE_MS);
    r.live.visible();
    expect(r.reread).toHaveBeenCalledTimes(1);
  });

  it('ignores a push while hidden', () => {
    const r = rig({ tier: 'device', watch: true });
    r.live.start();
    r.setVisible(false);
    r.push();
    expect(r.reread).not.toHaveBeenCalled();
  });

  it('keeps polling after a tick that throws', () => {
    const r = rig();
    r.live.start();
    r.setVisible('throws');
    expect(() => r.advance(REMOTE_POLL_MS)).toThrow('scene phase unavailable');
    r.setVisible(true);
    r.advance(REMOTE_POLL_MS);
    expect(r.reread).toHaveBeenCalledTimes(1);
  });
});

describe('US-34 AC15: a cloud change on an open page', () => {
  const reading = { kind: 'reading', attempt: 0 } as const;
  const retry = { kind: 'waiting', wait: 5_000, attempt: 1 } as const;
  const owed = { kind: 'owed' } as const;
  it.each([
    [reading, { wait: 0 }, owed],
    [reading, 'due', owed],
    [owed, { wait: 100 }, owed],
    [owed, { remaining: 0 }, reading],
    [owed, { remaining: 200 }, { kind: 'waiting', wait: 200, attempt: 0 }],
    [owed, { remaining: 0, retry: true }, reading],
    [owed, 'clear', { kind: 'draining' }],
    [{ kind: 'draining' }, { remaining: 0, retry: true }, { kind: 'quiet' }],
    [reading, { remaining: 0, retry: true }, retry],
    [retry, 'due', { kind: 'reading', attempt: 1 }],
    [retry, { wait: 0 }, reading],
    [retry, 'clear', { kind: 'quiet' }],
    [{ kind: 'reading', attempt: 3 }, { remaining: 0, retry: true }, { kind: 'quiet' }],
  ] as const)('moves from %j on %j to %j', (state, event, expected) => {
    expect(transition(state, event)).toEqual(expected);
  });

  // A change notice, or a return after hiding mid-read, owes one more read. A focus beside the read that its
  // own return began owes none (roadmap-store-two-tabs: a return reads once).
  it.each(['notice', 'focus', 'return', 'early focus'] as const)(
    'coalesces repeated %s events during a slow read: one follow-up for a notice or a return, none for a focus', async (trigger) => {
      const reads = trigger === 'notice' || trigger === 'return' ? 2 : 1;
      const r = rig({ watch: true });
      let finish!: () => void;
      r.reread.mockImplementationOnce(() => {
        r.session.lastRefreshAt = r.now();
        return new Promise<void>((resolve) => { finish = resolve; });
      });
      r.live.start();
      r.push();
      if (trigger === 'return') r.live.hidden();
      if (trigger !== 'early focus') r.advance(6_000);
      for (let i = 0; i < 3; i++) {
        if (trigger === 'notice') r.push();
        else r.live.visible();
      }
      r.advance(6_000);
      expect(r.reread).toHaveBeenCalledTimes(1);
      finish();
      await Promise.resolve();
      expect(r.reread).toHaveBeenCalledTimes(reads);
      await Promise.resolve();
      r.advance(60_000);
      expect(r.reread).toHaveBeenCalledTimes(reads);
      r.live.stop();
    },
  );

  it.each([
    new SchemaTooNewError(2, 1),
    new StorageError('grant', undefined, undefined, 401, 'reconnect', 'refused'),
    new StorageError('auth', undefined, undefined, 401, undefined, 'refused'),
    new StorageError('forbidden', undefined, undefined, 403, undefined, 'refused'),
    new StorageError('missing', undefined, undefined, undefined, 'not-found', 'refused'),
  ])('does not retry %s', async (error) => {
    const r = rig({ watch: true });
    r.reread.mockRejectedValueOnce(error);
    r.live.start();
    r.push();
    await Promise.resolve();
    r.advance(60_000);
    expect(r.reread).toHaveBeenCalledTimes(1);
    r.live.stop();
  });

  it('honours a notice during a failed retry without starting another backoff', async () => {
    const r = watched(2);
    await Promise.resolve();
    r.advance(5_000); // The retry has started. Its rejection has yet to settle.
    r.push();
    r.advance(6_000);
    expect(r.reread).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    expect(r.shown()).toBe('updated');
    await r.tick(60_000);
    expect(r.reread).toHaveBeenCalledTimes(3);
    r.live.stop();
  });

  it('retries a rate-limited 403 on focus', async () => {
    const r = rig({ watch: true });
    r.reread.mockRejectedValueOnce(new StorageError('limit', undefined, undefined, 403, 'rate-limited', 'refused'));
    r.live.start();
    r.live.visible();
    await Promise.resolve();
    r.advance(REMOTE_THROTTLE_MS);
    expect(r.reread).toHaveBeenCalledTimes(2);
    r.live.stop();
  });

  function watched(failures: number) {
    const r = rig({ watch: true });
    let shown = 'old';
    r.reread.mockImplementation(async () => {
      if (r.now() - r.session.lastRefreshAt < REMOTE_THROTTLE_MS) return;
      r.session.lastRefreshAt = r.now();
      if (failures-- > 0) throw new Error('offline');
      shown = 'updated';
    });
    r.live.start();
    r.push();
    return { ...r, shown: () => shown, tick: async (ms: number) => {
      await Promise.resolve();
      r.advance(ms);
      await Promise.resolve();
    } };
  }

  it('shows the change after one notice, even with a focus inside the pause', async () => {
    const r = watched(1);
    await r.tick(4_999);
    r.live.visible();
    expect(r.shown()).toBe('old');
    await r.tick(1);
    expect(r.shown()).toBe('updated');
    expect(r.timers.size).toBe(0);
    r.live.stop();
  });

  it('waits five, ten and twenty seconds, then leaves the watch alone', async () => {
    const r = watched(Infinity);
    for (const [i, delay] of [5_000, 10_000, 20_000].entries()) {
      await r.tick(delay - 1);
      expect(r.reread).toHaveBeenCalledTimes(i + 1);
      await r.tick(1);
      expect(r.reread).toHaveBeenCalledTimes(i + 2);
    }
    expect(r.timers.size).toBe(0);
    r.live.stop();
  });

  it.each(['hidden', 'stop'] as const)('%s cancels a retry and ignores a late failure', async (event) => {
    for (const pending of [true, false]) {
      const r = watched(1);
      if (!pending) {
        await r.tick(0);
        expect(r.timers.size).toBe(1);
      }
      if (event === 'hidden') r.setVisible(false);
      r.live[event]();
      await r.tick(60_000);
      expect(r.reread).toHaveBeenCalledTimes(1);
      expect(r.timers.size).toBe(0);
      r.live.stop();
    }
  });

  it('a fresh notice can succeed before the next retry', async () => {
    const r = watched(2);
    await r.tick(5_000);
    await r.tick(5_000);
    r.push();
    await r.tick(10_000);
    expect(r.shown()).toBe('updated');
    expect(r.reread).toHaveBeenCalledTimes(3);
    expect(r.timers.size).toBe(0);
    r.live.stop();
  });
});
