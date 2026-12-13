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
import { MAX_COUNTER, SchemaTooNewError } from '@roadmap/health-core/migrate';
import { withHeld, type HeldCause } from '@roadmap/health-core/erase-held';
import { DriveAdapter } from '@roadmap/health-core/drive-rest';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';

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
import { addMeasurement, deleteUserData, getShownErase, initRoadmapStore } from '../src/lib/roadmap-data';

/** A cloud whose writes are refused as an unreadable copy's hold refuses them, carrying `cause` (null: none),
 *  until `heal` lets them land. */
class HeldCloud extends MemoryAdapter {
  heal = false;
  constructor(private readonly cause: HeldCause | null) { super(new MemoryCloud()); }
  async write(...args: Parameters<MemoryAdapter['write']>) {
    if (this.heal) return super.write(...args);
    throw this.cause === 'damaged'
      ? withHeld(new StorageError('A copy of the record in Google Drive could not be read, so saving is paused.', undefined, undefined, undefined, undefined, 'refused'), 'damaged')
      : withHeld(new SchemaTooNewError(9, 1), this.cause);
  }
}

/** Drive's API for two copies of the record: `unreadable`, then a readable one; every upload is counted. */
function fakeDrive(unreadable: string) {
  const files = [unreadable, JSON.stringify(createEmptyFile({ deviceId: 'web', now: '2026-12-01T00:00:00.000Z' }))];
  const uploads: string[] = [];
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    const q = url.searchParams.get('q');
    if (q !== null) return Response.json({ files: q.includes('health-roadmap.json') ? files.map((_, id) => ({ id: String(id) })) : [] });
    const id = Number(url.pathname.split('/').at(-1));
    if (init?.method === 'PATCH') { uploads.push(String(id)); return Response.json({ id: String(id), version: '2' }); }
    return url.searchParams.has('alt') ? new Response(files[id]) : Response.json({ version: '1' });
  });
  return uploads;
}

const TOO_NEW = 'Your erase has not reached Google Drive yet. A newer version of this app wrote a copy of your record there. Update the app to send the erase. Until then, the copy in Google Drive is unchanged.';
const DAMAGED = 'Your erase has not reached Google Drive yet. A copy of your record there cannot be read, so saving is paused. The copy in Google Drive is unchanged.';
const LEAD = 'Your erase has not reached Google Drive yet.';

const line = () => document.querySelector('.hr-storage-state')?.textContent;
const settings = () => {
  render(<SyncControl backend="google-drive" />);
  return [...document.querySelectorAll('.hr-sync-detail')].map((el) => el.textContent);
};

async function heldSave(cause: HeldCause | null, cloud = new HeldCloud(cause)) {
  await initRoadmapStore(cloud);
  vi.useFakeTimers();
  await act(async () => { await addMeasurement('weight', 80, '2026-06-01', getShownErase()); });
  await act(async () => { await vi.advanceTimersByTimeAsync(PERSIST_DEBOUNCE_MS); });
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory');
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe('US-10 AC23: a save held with its erase ahead of the readable Drive copies', () => {
  it.each([['too-new', TOO_NEW], ['damaged', DAMAGED]] as const)('held by a %s copy: the line leads, Settings says the whole text', async (cause, words) => {
    await heldSave(cause);
    render(<StorageBar backend="google-drive" />);
    expect(line()).toBe(LEAD);
    cleanup();
    render(<StorageBar backend="google-drive" problemsOnly />); // a phone's My health shows it too
    expect(line()).toBe(LEAD);
    cleanup();
    expect(settings()).toEqual([words]); // in place of "still waiting to sync"
  });

  it('held with no erase ahead: the words it said before', async () => {
    await heldSave(null);
    render(<StorageBar backend="google-drive" />);
    expect(line()).toBe('Not synced yet. Your changes are on this browser.');
    cleanup();
    expect(settings()).toEqual(['Some data in this browser is still waiting to sync to your Google Drive. Your data is safe in this browser meanwhile.']);
  });

  it('once the hold resolves and a save lands, the line says Synced again', async () => {
    const cloud = new HeldCloud('damaged');
    await heldSave('damaged', cloud);
    render(<StorageBar backend="google-drive" />);
    expect(line()).toBe(LEAD);
    cloud.heal = true;
    await act(async () => { await addMeasurement('weight', 81, '2026-06-02', getShownErase()); });
    await act(async () => { await vi.advanceTimersByTimeAsync(PERSIST_DEBOUNCE_MS); });
    expect(line()).toBe('Synced to Google Drive');
    cleanup();
    expect(settings()).toEqual([]);
  });

  it('the erase\'s own save, refused at the erase counter\'s cap, never says the erase is on its way', async () => {
    const copy = createEmptyFile({ deviceId: 'web', now: '2026-12-01T00:00:00.000Z' });
    const uploads = fakeDrive(JSON.stringify({ ...copy, schemaVersion: 999, meta: { ...copy.meta, eraseEpoch: MAX_COUNTER } }));
    localStorage.setItem('health_roadmap_backend', 'google-drive');
    await initRoadmapStore(new DriveAdapter('test-token-good'));
    const erase = await act(() => deleteUserData());
    expect(erase).toMatchObject({ success: false, reason: 'failed' });
    expect(uploads).toEqual([]);
    render(<StorageBar backend="google-drive" />);
    expect(line()).toBe('Not synced yet. Your changes are on this browser.');
    cleanup();
    expect(settings()).toEqual(['Some data in this browser is still waiting to sync to your Google Drive. Your data is safe in this browser meanwhile.']);
  });
});
