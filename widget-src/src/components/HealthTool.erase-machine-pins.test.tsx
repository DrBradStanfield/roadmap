// @vitest-environment jsdom
/**
 * Untangle fix 4, PR 2b-2 (the erase machine wired into useErase): the pins
 * this PR adds at the page. The PR 1221 pins (HealthTool.erase-event-pins)
 * and the other erase pages run unedited beside them.
 *
 * Loop safety rests on the first: a refused save re-reads (Q3: every refused
 * save while an erase is heard), so a re-read that asked a save of its own,
 * refused in turn, would re-read again, without end.
 *
 * The whole widget over a REAL RoadmapStore on jsdom's localStorage.
 * Synthetic data only.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, act } from '@testing-library/react';
import { migrateFile } from '@roadmap/health-core/migrate';
import { REMOTE_THROTTLE_MS } from '@roadmap/health-core/record-session';
import { rowRootIds } from '@roadmap/health-core/merge';
import { CURRENT_SCHEMA_VERSION } from '@roadmap/health-core/roadmap-file';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { RoadmapStore } from '../storage/roadmap-store';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { BACKEND_KEY } from '../storage/web-record-host';
import { deleteButton, settingsShown } from '../testing/settings';
import { flushRoadmapStore, getEraseIdentity, getShownErase, initRoadmapStore, saveChangedMeasurements } from '../lib/roadmap-data';
import { WRITE_REFUSED } from '../lib/erase-copy';
import { openAboutYou, seedGuest, useHealthToolLifecycle, trackLiveRefresh, stopLiveRefresh } from '../testing/health-tool-harness';

/** The harness's drain and settle on the fake clock: twenty macrotask hops,
 *  each running the timers due now, and `ms` jumped at once. */
const drain = async () => { for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(0); };
const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); await drain(); }); };

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));

import { HealthTool } from './HealthTool';

const FILE_KEY = 'health_roadmap_file_v2';
const PROFILE = { sex: 'male' as const, heightCm: 180, birthYear: 1974, birthMonth: 1 };


type File = ReturnType<typeof migrateFile>;
/** Another tab writes the record, as its own store would, and this tab hears the storage event. */
async function anotherTabWrites(change: (file: File, now: string) => File) {
  const adapter = new LocalStorageAdapter();
  const { body, version } = await adapter.read(ROADMAP_FILE_NAME);
  const now = new Date(Date.now() + 1000).toISOString();
  const file = change(migrateFile(body, { deviceId: 'other-device', now }), now);
  // Its store stamps the file's last write too. Without it, a seed that ran
  // inside one millisecond (always, on the fake clock) leaves the new stamp
  // clamped back to a tie with the old one (migrate.ts sanitizeStamp).
  // Why: a real store's save sets meta.updatedAt with the write; without it the profile stamp is newer than the file's last write, merge.ts/migrate.ts sanitizeStamp clamps it back, and the stamps tie.
  file.meta = { ...file.meta, updatedAt: now };
  await adapter.write(ROADMAP_FILE_NAME, file, version);
  window.dispatchEvent(new StorageEvent('storage', { key: FILE_KEY }));
}
/** Another writer's erase, as its deleteUserData writes it (HealthTool.erase-event-pins anotherWriterErases). */
function erased(prior: File, now: string): File {
  const file = migrateFile(null, { deviceId: 'other-device', now });
  const epoch = (prior.meta.eraseEpoch ?? 0) + 1;
  file.schemaVersion = CURRENT_SCHEMA_VERSION;
  file.erasedRows = { fromEpoch: epoch, ids: [...new Set(rowRootIds(prior))].sort() };
  file.meta.eraseEpoch = epoch;
  file.meta.erasedAt = now;
  return file;
}

let alerts: string[];
/** Every write the page asked of the store: each write method asks `refuses` first (roadmap-store.ts). */
let asks: ReturnType<typeof vi.spyOn>;
// Fake timers that move with the clock: settle(ms) jumps the saves and re-reads
// at once, with the same durations, and its 20-hop drain still runs.
useHealthToolLifecycle({ fakeTimers: true });
beforeEach(() => {
  alerts = [];
  vi.stubGlobal('alert', (m: string) => { alerts.push(m); });
  vi.stubGlobal('confirm', () => true);
  trackLiveRefresh();
  asks = vi.spyOn(RoadmapStore.prototype as unknown as { refuses: (erase?: string) => boolean }, 'refuses');
});
afterEach(() => { stopLiveRefresh(); });

async function openPage() {
  await seedGuest(PROFILE, [['weight', 82]]);
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.health-input-panel')).not.toBeNull());
  await settle(1000);
  return view;
}

describe('fix 4 (2b-2, Fable): a re-read never asks a save (US-34 AC4, US-16 AC2a)', () => {
  it('another writer\'s change: its re-read shows it and asks the store for no write', async () => {
    const view = await openPage();
    asks.mockClear();

    await act(async () => { await anotherTabWrites((file, now) => ({ ...file, profile: { ...file.profile, heightCm: 172, updatedAt: now } })); await drain(); });
    await settle(1000);
    openAboutYou(view.container);
    expect(view.container.querySelector<HTMLInputElement>('#heightCm')?.value).toBe('172'); // the re-read showed it
    expect(asks).not.toHaveBeenCalled();
    expect(alerts).toEqual([]);
  });

  it('another writer\'s erase: its re-read shows it and asks the store for no write', async () => {
    await openPage();
    asks.mockClear();
    const before = getEraseIdentity();
    await act(async () => { await anotherTabWrites(erased); await drain(); });
    await settle(1000);
    expect(getEraseIdentity()).not.toBe(before);
    expect(getShownErase()).toBe(getEraseIdentity()); // the re-read showed the erase
    expect(asks).not.toHaveBeenCalled();
    expect(alerts).toEqual([]);
  });

  it('a refused save\'s re-read asks for no write: one refusal, one alert, and nothing after', async () => {
    const view = await openPage();
    openAboutYou(view.container);
    asks.mockClear();
    asks.mockReturnValueOnce(true); // the store refuses the next write asked of it

    fireEvent.change(view.container.querySelector('#heightCm')!, { target: { value: '190' } });
    fireEvent.blur(view.container.querySelector('#heightCm')!);
    await settle(700); // the profile save (500 ms), refused, then its re-read
    await settle(1000);

    expect(alerts).toEqual([WRITE_REFUSED]);
    expect(asks).toHaveBeenCalledTimes(1); // the refused save; its re-read asked nothing
    expect(view.container.querySelector<HTMLInputElement>('#heightCm')?.value).toBe('180'); // the record shown again
  });
});

it.each(['another erase', 'Delete here'])('US-16 AC7: a heard erase hides the record through recovery by %s', async recovery => {
  const view = await openPage();
  openAboutYou(view.container);
  expect(view.container.querySelector<HTMLInputElement>('#heightCm')?.value).toBe('180');
  const shown = getShownErase();
  vi.spyOn(RoadmapStore.prototype, 'loadLatestMeasurements').mockImplementationOnce(() => { throw new Error('Synthetic read'); });
  await act(async () => { await anotherTabWrites(erased); await drain(); });
  expect(getEraseIdentity()).not.toBe(shown);
  expect(getShownErase()).toBe(shown);
  expect(document.querySelector('#heightCm')).toBeNull();
  expect(view.getByRole('alert').textContent).toBe('Your record did not load');
  expect(view.getByRole('button', { name: 'Delete all my data' })).toBeTruthy();
  expect(alerts).toEqual([]);

  if (recovery === 'Delete here') {
    fireEvent.click(view.getByRole('button', { name: 'Delete all my data' }));
    expect(view.getByRole('alert').textContent).toBe('Your record did not load');
    await settle(100);
  } else {
    await settle(REMOTE_THROTTLE_MS);
    await act(async () => { await anotherTabWrites(erased); await drain(); });
  }
  expect(getShownErase()).toBe(getEraseIdentity());
  expect(view.queryByText('Your record did not load')).toBeNull();
  expect(view.container.querySelector('.health-input-panel')).not.toBeNull();
});

it('US-16 AC7: a failed read of an ordinary profile edit keeps the shown record', async () => {
  const view = await openPage();
  openAboutYou(view.container);
  const read = vi.spyOn(RoadmapStore.prototype, 'loadLatestMeasurements').mockImplementationOnce(() => { throw new Error('Synthetic read'); });
  await act(async () => {
    await anotherTabWrites((file, now) => ({ ...file, profile: { ...file.profile, heightCm: 172, updatedAt: now } }));
    await drain();
  });
  expect(read).toHaveBeenCalled();
  expect(view.container.querySelector<HTMLInputElement>('#heightCm')?.value).toBe('180');
  expect(view.queryByText('Your record did not load')).toBeNull();
});

it.each(['phone', 'desktop'])('US-62 AC34 and AC24: an erase awaiting upload on %s', async layout => {
  if (layout === 'phone') {
    vi.stubGlobal('scrollTo', vi.fn());
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {},
    }));
  }
  localStorage.setItem(BACKEND_KEY, 'memory');
  const adapter = new MemoryAdapter();
  await initRoadmapStore(adapter);
  await saveChangedMeasurements({ ...PROFILE, weightKg: 82 }, {}, getShownErase());
  await flushRoadmapStore();
  const view = render(<HealthTool/>);
  await settle(1000);
  const before = getShownErase();
  const write = adapter.write.bind(adapter);
  vi.spyOn(adapter, 'write').mockImplementation((name, ...args) =>
    name === ROADMAP_FILE_NAME ? Promise.reject(new Error('Offline')) : write(name, ...args));
  fireEvent.click(deleteButton());
  await settle(100);
  expect(alerts).toEqual([expect.stringContaining('Cloud sync failed')]);
  expect(getShownErase()).not.toBe(before);
  expect(settingsShown()).toBe(layout === 'desktop');
  if (layout === 'phone') {
    expect(view.getByRole('tab', { name: 'My health' }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(view.container.querySelector('.mh-title')));
  }
});
