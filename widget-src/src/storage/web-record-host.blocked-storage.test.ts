/**
 * @vitest-environment jsdom
 *
 * US-11 AC6b (Sentry JAVASCRIPT-REMIX-81, 2026-12-15): on a browser whose
 * storage the page cannot reach at all (touching `localStorage` throws a
 * SecurityError), the off-file clear has nothing to reach and reports nothing.
 * A partial failure, on storage the page can reach, still fails the clear and
 * reports once per erase per session (US-11 AC6).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecordSession } from '@roadmap/health-core/record-session';
import { LocalStorageAdapter } from './local-storage-adapter';
import { webRecordHost } from './web-record-host';
import { VITALS_DRAFT_KEY } from '../lib/storage';
import { Sentry } from '../lib/sentry';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

const clearReports = () => vi.mocked(Sentry.captureException).mock.calls
  .filter(([, ctx]) => (ctx as { tags?: { op?: string } } | undefined)?.tags?.op === 'clear-off-file');

/** A browser that blocks storage: the bare access to `localStorage` throws. */
function blockStorage(): () => void {
  const own = Object.getOwnPropertyDescriptor(window, 'localStorage');
  Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); }, configurable: true });
  return () => { if (own) Object.defineProperty(window, 'localStorage', own); else delete (window as { localStorage?: Storage }).localStorage; };
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(Sentry.captureException).mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('US-11 AC6b — storage the page cannot reach has nothing to clear', () => {
  it('a device session opened on blocked storage clears nothing and reports no upkeep failure', async () => {
    const restore = blockStorage();
    try {
      const session = await RecordSession.open(webRecordHost(new LocalStorageAdapter()));
      session.tryClear(); // the re-read's and the erase's clear: the same path again

      expect(clearReports()).toEqual([]);
      expect(console.warn).not.toHaveBeenCalledWith('Record upkeep failed');
    } finally {
      restore();
    }
  });

  it('a removal that throws on storage the page can reach still fails the clear and reports it once (US-11 AC6)', async () => {
    const session = await RecordSession.open(webRecordHost(new LocalStorageAdapter()));
    localStorage.setItem(VITALS_DRAFT_KEY, '{"draft":{"date":"2026-12-15","values":{"weight":"84"}}}');
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('denied', 'SecurityError'); });

    expect((await session.erase()).success).toBe(true);
    session.tryClear();

    expect(console.warn).toHaveBeenCalledWith('Record upkeep failed');
    expect(clearReports()).toHaveLength(1);
  });
});
