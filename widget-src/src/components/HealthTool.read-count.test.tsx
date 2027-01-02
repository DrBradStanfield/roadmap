// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { createMeasurement, createLabValue } from '@roadmap/health-core/roadmap-file';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { REMOTE_CHANGED_EVENT, RoadmapStore } from '../storage/roadmap-store';
import { deleteUserData, getEraseIdentity, getShownErase, initRoadmapStore, loadAllHistorySync, loadLabValuesSync, saveChangedMeasurements } from '../lib/roadmap-data';
import { loadFromLocalStorage } from '../lib/storage';
import { recordOnDisk, seedGuest, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle } from '../testing/health-tool-harness';
import type { InputPanelProps } from './InputPanel';
import { HealthTool } from './HealthTool';

vi.mock('../lib/chat-api', async original => ({
  ...(await original<typeof import('../lib/chat-api')>()),
  listConversations: () => Promise.resolve(null), getChatGate: () => null,
}));

// Observe the form's rows without rendering thousands of cells.
let screen: InputPanelProps;
vi.mock('./InputPanel', () => ({ InputPanel: (props: InputPanelProps) => { screen = props; return null; } }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./FloatingChat', () => ({ FloatingChat: () => null }));
useHealthToolLifecycle();
afterEach(() => { stopLiveRefresh(); vi.useRealTimers(); });

it('US-34 AC14: one read on mount and fresh reads after a correction save, unit change, cloud change and erase', async () => {
  trackLiveRefresh();
  await seedGuest({ heightCm: 170, sex: 'female', birthYear: 1980, birthMonth: 3, unitSystem: 'si' });
  stopLiveRefresh();
  const file = await recordOnDisk();
  const adapter = new LocalStorageAdapter();
  const { version } = await adapter.read(ROADMAP_FILE_NAME);
  file.measurements = Array.from({ length: 10950 }, (_, i) => {
    const day = new Date(Date.UTC(1995, 0, i + 1)).toISOString();
    return createMeasurement({ id: 'w' + i, metricType: 'weight', value: 70 + i % 3, recordedAt: day, createdAt: day });
  });
  const day = '2026-01-01T00:00:00Z';
  file.labValues = [createLabValue({ id: 'lab', metricName: 'eGFR', unit: 'mL/min/1.73m²', value: 55, recordedAt: day, createdAt: day })];
  await adapter.write(ROADMAP_FILE_NAME, file, version);
  await initRoadmapStore(adapter);
  const history = loadAllHistorySync(), labs = loadLabValuesSync();
  expect(history).toHaveLength(10950);
  expect(labs).toHaveLength(1);
  const vitals = vi.spyOn(RoadmapStore.prototype, 'loadAllHistory');
  const extra = vi.spyOn(RoadmapStore.prototype, 'loadLabValues');
  function once(event: string) {
    expect.soft([vitals.mock.calls.length, extra.mock.calls.length], event).toEqual([1, 1]);
    vitals.mockClear();
    extra.mockClear();
  }
  // A form save still waiting its 500 ms comes due before React shows the refresh.
  // The store's 800 ms write never does: each edit starts it again.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const step = (run: () => unknown) => act(async () => { await run(); await vi.advanceTimersByTimeAsync(500); });
  await act(async () => { render(<HealthTool />); });
  once('mount');
  expect(screen.vitalsHistory).toEqual(history);
  expect(screen.labValues).toEqual(labs);
  expect(loadFromLocalStorage()?.labEgfr?.labEgfr).toBe(55);
  await step(() => screen.onCorrectValue!('w10949', 74, getShownErase()));
  once('save');
  expect(screen.vitalsHistory).toEqual(loadAllHistorySync());
  vitals.mockClear();
  expect(screen.previousMeasurements[0].value).toBe(74);
  expect(loadFromLocalStorage()?.previousMeasurements[0].value).toBe(74);

  const remote = (erase?: string) => step(() => window.dispatchEvent(new CustomEvent(REMOTE_CHANGED_EVENT, { detail: { erase } })));
  await saveChangedMeasurements({ unitSystem: 'conventional' }, { unitSystem: 'si' }, getShownErase());
  await remote();
  once('unit change');
  expect(screen.unitSystem).toBe('conventional');
  await saveChangedMeasurements({ heightCm: 175 }, { heightCm: 170 }, getShownErase());
  await remote();
  once('cloud change');
  expect(screen.inputs.heightCm).toBe(175);
  expect(screen.unitSystem).toBe('conventional');
  const before = getEraseIdentity();
  await deleteUserData();
  expect(getEraseIdentity()).not.toBe(before);
  await remote(getEraseIdentity());
  once('erase');
  expect(screen.vitalsHistory).toEqual([]);
  expect(screen.labValues).toEqual([]);
  expect(screen.previousMeasurements).toEqual([]);
  expect(loadFromLocalStorage()?.labEgfr ?? null).toBeNull();
  expect(loadFromLocalStorage()?.previousMeasurements ?? []).toEqual([]);
});
