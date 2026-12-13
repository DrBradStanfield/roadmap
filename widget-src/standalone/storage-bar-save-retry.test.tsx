// @vitest-environment jsdom
/**
 * US-09 AC30 (lead A1 step e): a failed cloud save is retried when the
 * browser comes back online, through the real data layer, record session,
 * live refresh and web host. The line goes back to "Synced to Dropbox", and
 * one `save_retry` product event says how it went.
 * Settings promises an upload only when the automatic retry can help.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { PERSIST_DEBOUNCE_MS } from '@roadmap/health-core/record-session';
import { ROADMAP_FILE_NAME, StorageError } from '@roadmap/health-core/adapter';

vi.mock('./google-config', () => ({ googleDriveConfig: () => ({}) }));
vi.mock('../src/lib/server-api', async (original) => ({
  ...(await original<typeof import('../src/lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('./reminders', () => ({ remindersSupported: () => false }));
vi.mock('./reminders-control', () => ({ RemindersControl: () => null }));
vi.mock('./connect', () => ({
  storageState: (backend: string, signIn?: { kind: string }) =>
    (signIn?.kind === 'signedOut' || signIn?.kind === 'unreachable' ? 'reconnect' : backend === 'local' ? 'guest' : 'cloud'),
  prepareSwitch: vi.fn(),
  liftLocalInto: vi.fn(),
  adapterFor: () => null,
  finishFormConnect: vi.fn(),
  logOff: vi.fn(),
  connectRefusal: () => null,
  rememberSignIn: vi.fn(() => true),
  forgetBackend: vi.fn(),
  useBusyRun: () => ({ busy: false, error: null, setError: vi.fn(), run: (fn: () => Promise<void>) => fn() }),
}));

import { StorageBar, SyncControl } from './sync-control';
import { addMeasurement, currentRetryCanHelp, flushRoadmapStore, initRoadmapStore, getShownErase } from '../src/lib/roadmap-data';
import { trackProductEvent } from '../src/lib/server-api';
import { GitHubAdapter } from '../src/storage/github';

/** A cloud whose writes can fail with a chosen error, counting each one tried. */
class TestCloud extends MemoryAdapter {
  fail: Error | null = null;
  /** Thrown by the first read after a write lands: the save's verify read. */
  failVerify: Error | null = null;
  private landed = false;
  writes = 0;
  async read(...args: Parameters<MemoryAdapter['read']>) {
    if (this.landed && this.failVerify) { this.landed = false; throw this.failVerify; }
    return super.read(...args);
  }
  async write(...args: Parameters<MemoryAdapter['write']>) {
    this.writes += 1;
    if (this.fail) throw this.fail;
    const result = await super.write(...args);
    this.landed = true;
    return result;
  }
}
const LOG_OFF_ID_KEY = 'health_roadmap_log_off_id';
const OFFLINE = () => new StorageError('Dropbox did not answer', undefined, new TypeError('Failed to fetch'), undefined, undefined, 'may-have-landed');
const REVOKED = () => new StorageError('Dropbox call failed (401).', undefined, undefined, 401, undefined, 'refused');

const WAITING = 'Some data in this browser is still waiting to sync to your Dropbox.';
const RETRY_CLAUSE = 'It will upload automatically.';
const SAFE = 'Your data is safe in this browser meanwhile.';

const line = () => document.querySelector('.hr-storage-state')?.textContent;
/** Settings' waiting line, as a remount shows it. */
const settingsDetail = () => {
  cleanup();
  render(<SyncControl backend="dropbox" />);
  return document.querySelector('.hr-sync-detail')?.textContent ?? null;
};
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const online = () => act(async () => { window.dispatchEvent(new Event('online')); await vi.advanceTimersByTimeAsync(10); });
const saveRetries = () => vi.mocked(trackProductEvent).mock.calls.filter(([name]) => (name as string) === 'save_retry');

/** A page whose one cloud save failed with `error`. */
async function failedSave(error: Error) {
  const cloud = new TestCloud(new MemoryCloud());
  await initRoadmapStore(cloud);
  vi.useFakeTimers();
  render(<StorageBar backend="dropbox" />);
  cloud.fail = error;
  await act(async () => { await addMeasurement('weight', 80, '2026-06-01', getShownErase()); });
  await advance(PERSIST_DEBOUNCE_MS);
  expect(cloud.writes).toBe(1);
  expect(line()).toBe('Not synced yet. Your changes are on this browser.');
  return cloud;
}

/** The live refresh's window and document listeners each page adds. The data layer never
 *  tears a page down, so afterEach removes them: no earlier page answers a later test's events. */
const pageListeners: Array<[EventTarget, string, EventListenerOrEventListenerObject]> = [];
function recordListeners(target: Window | Document) {
  const add = target.addEventListener.bind(target);
  vi.spyOn(target, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
    if (!listener) return;
    pageListeners.push([target, type, listener]);
    add(type, listener, options);
  });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory'); // the page's cloud, as connect.ts remembers it
  vi.mocked(trackProductEvent).mockClear();
  recordListeners(window);
  recordListeners(document);
});
afterEach(() => {
  cleanup();
  for (const [target, type, listener] of pageListeners.splice(0)) target.removeEventListener(type, listener);
  vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear();
});

describe('US-09 AC30: a failed cloud save is retried when the browser comes back online (lead A1 step e)', () => {
  it('the online event lands the save: the line says Synced again, and one save_retry says landed', async () => {
    const cloud = await failedSave(OFFLINE());
    cloud.fail = null;
    await online();
    expect(cloud.writes).toBe(2);
    expect(line()).toBe('Synced to Dropbox');
    expect(saveRetries()).toEqual([['save_retry', { trigger: 'online', outcome: 'landed' }]]);
  });

  it('after a refused grant, the online event tries nothing and sends no save_retry', async () => {
    const cloud = await failedSave(REVOKED());
    cloud.fail = null;
    await online();
    expect(cloud.writes).toBe(1);
    expect(saveRetries()).toEqual([]);
  });

  it.each([
    ['refused token', 401, '{"message":"Bad credentials"}', 1],
    ['public repository', 200, '{"private":false}', 2],
  ] as const)('GitHub %s: Settings omits the upload sentence regardless of the retry', async (_, status, body, writes) => {
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => new Response(body, { status }));
    const refused = await new GitHubAdapter({ token: 'test-token-good', owner: 'synthetic', repo: 'health' })
      .write(ROADMAP_FILE_NAME, {}, null).then(() => null, (e: unknown) => e as Error).finally(() => { globalThis.fetch = realFetch; });
    expect(refused).toBeInstanceOf(StorageError);
    const cloud = await failedSave(refused!);
    expect(settingsDetail()).toBe(`${WAITING} ${SAFE}`);
    await online();
    expect(cloud.writes).toBe(writes);
    expect(saveRetries()).toHaveLength(writes - 1);
    expect(settingsDetail()).toBe(`${WAITING} ${SAFE}`);
  });
});

describe('US-09 AC30: Settings names an automatic upload only when a retry can help (W2-17)', () => {
  it.each([
    ['offline', OFFLINE(), true],
    ['provider unavailable', new StorageError('busy', undefined, undefined, 503, undefined, 'may-have-landed'), true],
    ['access refused', new StorageError('access', undefined, undefined, 403, undefined, 'refused'), false],
    ['refused grant', REVOKED(), false],
  ] as const)('shows the automatic upload sentence only for a temporary failure (%s)', async (_, error, automatic) => {
    await failedSave(error);
    expect(settingsDetail()).toBe(automatic ? `${WAITING} ${RETRY_CLAUSE} ${SAFE}` : `${WAITING} ${SAFE}`);
  });

  it('a log-off in another tab ends the due retry at once', async () => {
    await failedSave(OFFLINE());
    cleanup();
    render(<SyncControl backend="dropbox" />);
    const detail = () => document.querySelector('.hr-sync-detail')?.textContent ?? null;
    expect(currentRetryCanHelp()).toBe(true);
    expect(detail()).toBe(`${WAITING} ${RETRY_CLAUSE} ${SAFE}`);
    act(() => {
      localStorage.setItem(LOG_OFF_ID_KEY, 'logged-off-elsewhere');
      window.dispatchEvent(new StorageEvent('storage', { key: LOG_OFF_ID_KEY }));
    });
    expect(currentRetryCanHelp()).toBe(false);
    expect(detail()).toBe(`${WAITING} ${SAFE}`);
  });

  // Codex R2 (F3): a revoked grant met after the write landed keeps its reason through the rewrap.
  it('a revoked grant met by the verify read after the write landed never promises an upload', async () => {
    const cloud = new TestCloud(new MemoryCloud());
    await initRoadmapStore(cloud);
    vi.useFakeTimers();
    render(<StorageBar backend="dropbox" />);
    cloud.failVerify = new StorageError('Google Drive needs to be reconnected.', undefined, undefined, undefined, 'reconnect', 'refused');
    await act(async () => { await addMeasurement('weight', 80, '2026-06-01', getShownErase()); });
    await advance(PERSIST_DEBOUNCE_MS);
    expect(cloud.writes).toBe(1);
    expect(settingsDetail()).toBe(`${WAITING} ${SAFE}`);
  });

  it('once saved, there is no waiting line', async () => {
    const cloud = new TestCloud(new MemoryCloud());
    await initRoadmapStore(cloud);
    await act(async () => { await addMeasurement('weight', 80, '2026-06-01', getShownErase()); await flushRoadmapStore(); });
    expect(cloud.writes).toBe(1);
    expect(settingsDetail()).toBeNull();
  });
});
