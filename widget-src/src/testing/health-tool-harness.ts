// vi.mock calls must stay in each test file because Vitest hoists them per file.

import { beforeEach, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent } from '@testing-library/react';
import { openSettings } from './settings';
import type { HealthInputs } from '@roadmap/health-core/types';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { RoadmapStore } from '../storage/roadmap-store';
import {
  addMeasurement,
  bulkSaveMeasurements,
  flushRoadmapStore,
  initRoadmapStore,
  saveChangedMeasurements,
  saveMedication, getShownErase,
} from '../lib/roadmap-data';

// Keep microtasks and promises real. jsdom runs animation frames on setInterval.
const FAKED = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] as const;

// Register once at suite level. Fake timers also advance with wall time so waitFor can finish.
export function useHealthToolLifecycle({ fakeTimers = false }: { fakeTimers?: boolean } = {}): void {
  beforeEach(() => {
    if (fakeTimers) vi.useFakeTimers({ shouldAdvanceTime: true, toFake: [...FAKED] });
    localStorage.clear();
    sessionStorage.clear();
    vi.stubGlobal('matchMedia', (q: string) => ({
      matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {},
    }));
    Element.prototype.scrollIntoView ??= () => {}; // jsdom has no layout to scroll.
  });
  afterEach(async () => {
    cleanup();
    // Restore spies before flushing so a stuck spy cannot hang flushRoadmapStore or stack-overflow the next test.
    vi.restoreAllMocks();
    await flushRoadmapStore();
    // Vitest 4 restoreAllMocks only undoes vi.spyOn. resetAllMocks clears vi.fn state too.
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    if (fakeTimers) {
      // Cancel pending rAF callbacks before restoring real timers, or jsdom hangs waiting on a fake interval.
      const last = requestAnimationFrame(() => {});
      for (let handle = 1; handle <= last; handle++) cancelAnimationFrame(handle);
      vi.useRealTimers();
    }
  });
}

// Fake timers only.
export const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

export const drain = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };

export const settle = async (ms = 0) => { await act(async () => { await new Promise(r => setTimeout(r, ms)); await drain(); }); };

const liveRefreshStops: Array<() => void> = [];
// The last store to start live refresh represents the open page.
let liveStore: RoadmapStore | null = null;

/**
 * Call in beforeEach and pair with stopLiveRefresh() in afterEach to prevent leaked listeners across tests.
 * Pass the re-imported RoadmapStore when using vi.resetModules().
 */
export function trackLiveRefresh(Store: typeof RoadmapStore = RoadmapStore): void {
  const start = Store.prototype.startLiveRefresh;
  vi.spyOn(Store.prototype, 'startLiveRefresh').mockImplementation(function (this: RoadmapStore) {
    liveStore = this;
    const stop = start.call(this);
    liveRefreshStops.push(stop);
    return stop;
  });
}

export function stopLiveRefresh(): void {
  for (const stop of liveRefreshStops.splice(0)) stop();
}

// A record with no saves has no file. Read it as empty.
export async function recordOnDisk(): Promise<RoadmapFile> {
  await act(async () => { await flushRoadmapStore(); });
  const { body } = await new LocalStorageAdapter().read(ROADMAP_FILE_NAME);
  return (body ?? createEmptyFile({ deviceId: 'test', now: new Date().toISOString() })) as RoadmapFile;
}

/** Medication doses are in mg. Supply both blood pressure readings together. */
export async function seedGuest(
  profile: Partial<HealthInputs>,
  measurements: Array<[metric: string, value: number]> = [],
  meds: Array<[key: string, drug: string, dose?: number]> = [],
  day = '2026-09-01',
): Promise<void> {
  await initRoadmapStore(new LocalStorageAdapter());
  await saveChangedMeasurements(profile, {}, getShownErase());
  const pressure = Object.fromEntries(measurements.filter(([metric]) => metric.endsWith('_bp')));
  for (const [metric, value] of measurements) if (!metric.endsWith('_bp')) await addMeasurement(metric, value, day, getShownErase());
  if (pressure.systolic_bp !== undefined) await addPressure(pressure.systolic_bp, pressure.diastolic_bp, day);
  for (const [key, drug, dose] of meds) await saveMedication(key, drug, dose ?? null, dose ? 'mg' : null, getShownErase());
  await flushRoadmapStore();
}

export async function addPressure(systolic: number, diastolic: number, recordedAt: string): Promise<void> {
  const half = (metricType: string, value: number) => ({ metricType, value, recordedAt, source: 'manual' as const });
  const { saved } = await bulkSaveMeasurements([half('systolic_bp', systolic), half('diastolic_bp', diastolic)], getShownErase());
  if (saved.length !== 2) throw new Error('addPressure: the record refused the pair');
}

/** Normal writes refuse a lone BP reading. Use trackLiveRefresh() unless reopening. */
export async function placeHalfAlone(metricType: string, value: number, recordedAt: string, reopen = false): Promise<void> {
  await flushRoadmapStore();
  const adapter = new LocalStorageAdapter();
  const { body, version } = await adapter.read(ROADMAP_FILE_NAME);
  const file = (body ?? createEmptyFile({ deviceId: 'test', now: new Date().toISOString() })) as RoadmapFile;
  const row = createMeasurement({ id: crypto.randomUUID(), metricType, value, recordedAt, createdAt: new Date().toISOString() });
  await adapter.write(ROADMAP_FILE_NAME, { ...file, measurements: [...file.measurements, row] }, version);
  if (reopen) { await initRoadmapStore(new LocalStorageAdapter()); return; }
  // Automatic rereads are throttled for five seconds.
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10_000);
  try { await liveStore?.refreshFromRemote(); } finally { clock.mockRestore(); }
  if (!liveStore?.file.measurements.some((m) => m.id === row.id)) throw new Error('placeHalfAlone: the open record did not take the half in');
}

export function showTables(root: ParentNode = document): void {
  const button = [...root.querySelectorAll('button')].find(b => b.textContent === 'All results as a table');
  if (button) fireEvent.click(button);
}

export function openAboutYou(root: ParentNode = document): void {
  if (!root.querySelector('.about-card') && root.querySelector('button[aria-label="Settings"], [role="tab"]')) openSettings(root);
  root.querySelectorAll<HTMLButtonElement>('.about-row').forEach(b => fireEvent.click(b));
}
