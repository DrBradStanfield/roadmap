// @vitest-environment jsdom
/**
 * US-10 AC23: while an unreadable Google Drive copy holds a save whose record carries an erase the
 * readable copies lack, the storage line says the erase has not reached Google Drive, and Settings says
 * the whole text for the cause; any other held save says what it said before. Through the real data
 * layer, record session and web host event.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { PERSIST_DEBOUNCE_MS } from '@roadmap/health-core/record-session';
import { StorageError } from '@roadmap/health-core/adapter';
import { SchemaTooNewError } from '@roadmap/health-core/migrate';
import { withHeld, type HeldCause } from '@roadmap/health-core/erase-held';

vi.mock('./google-config', () => ({ googleDriveConfig: () => ({}) }));
vi.mock('../src/lib/server-api', async (original) => ({
  ...(await original<typeof import('../src/lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('./reminders', () => ({ remindersSupported: () => false }));
vi.mock('./reminders-control', () => ({ RemindersControl: () => null }));
vi.mock('./connect', () => ({
  storageState: (backend: string) => (backend === 'local' ? 'guest' : 'cloud'),
  prepareSwitch: vi.fn(),
  liftLocalInto: vi.fn(),
  adapterFor: () => null,
  finishFormConnect: vi.fn(),
  logOff: vi.fn(),
  connectRefusal: () => null,
  rememberSignIn: vi.fn(() => true),
  forgetBackend: vi.fn(),
}));

import { StorageBar, SyncControl } from './sync-control';
import { addMeasurement, getShownErase, initRoadmapStore } from '../src/lib/roadmap-data';

/** A cloud whose every write is refused as an unreadable copy's hold refuses it. */
class HeldCloud extends MemoryAdapter {
  constructor(private readonly cause: HeldCause, private readonly eraseAhead: boolean) { super(new MemoryCloud()); }
  async write(): Promise<never> {
    throw this.cause === 'too-new'
      ? withHeld(new SchemaTooNewError(9, 1), { held: 'too-new', eraseAhead: this.eraseAhead })
      : withHeld(new StorageError('A copy of the record in Google Drive could not be read, so saving is paused.', undefined, undefined, undefined, undefined, 'refused'), { held: 'damaged', eraseAhead: this.eraseAhead });
  }
}

const TOO_NEW = 'Your erase has not reached Google Drive yet. A newer version of this app wrote a copy of your record there. Update the app to send the erase. Until then, the copy in Google Drive is unchanged.';
const DAMAGED = 'Your erase has not reached Google Drive yet. A copy of your record there cannot be read, so saving is paused. The copy in Google Drive is unchanged.';
const LEAD = 'Your erase has not reached Google Drive yet.';

const line = () => document.querySelector('.hr-storage-state')?.textContent;
const settings = () => {
  render(<SyncControl backend="google-drive" />);
  return [...document.querySelectorAll('.hr-sync-detail')].map((el) => el.textContent);
};

async function heldSave(cause: HeldCause, eraseAhead: boolean) {
  await initRoadmapStore(new HeldCloud(cause, eraseAhead));
  vi.useFakeTimers();
  await act(async () => { await addMeasurement('weight', 80, '2026-06-01', getShownErase()); });
  await act(async () => { await vi.advanceTimersByTimeAsync(PERSIST_DEBOUNCE_MS); });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory');
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); });

describe('US-10 AC23: a save held with its erase ahead of the readable Drive copies', () => {
  it.each([['too-new', TOO_NEW], ['damaged', DAMAGED]] as const)('held by a %s copy: the line leads, Settings says the whole text', async (cause, words) => {
    await heldSave(cause, true);
    render(<StorageBar backend="google-drive" />);
    expect(line()).toBe(LEAD);
    cleanup();
    render(<StorageBar backend="google-drive" problemsOnly />); // a phone's My health shows it too
    expect(line()).toBe(LEAD);
    cleanup();
    expect(settings()).toEqual([words]); // in place of "still waiting to sync"
  });

  it.each(['too-new', 'damaged'] as const)('held by a %s copy with no erase ahead: the words it said before', async (cause) => {
    await heldSave(cause, false);
    render(<StorageBar backend="google-drive" />);
    expect(line()).toBe('Not synced yet. Your changes are on this browser.');
    cleanup();
    expect(settings()).toEqual(['Some data in this browser is still waiting to sync to your Google Drive. Your data is safe in this browser meanwhile.']);
  });
});
