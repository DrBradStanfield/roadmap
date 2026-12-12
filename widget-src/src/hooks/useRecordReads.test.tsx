// @vitest-environment jsdom
/**
 * US-21, US-07 AC7, US-15 AC10: the page's reads of the record. Page
 * journeys: HealthTool.record-read-pins.test.tsx; these check the hook's own
 * rules.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LoadedData } from '../lib/storage';
import { act } from 'react';
import { renderHook } from '@testing-library/react';

const data = vi.hoisted(() => ({
  /** Hold lab reads until the test answers them; otherwise each answers `labRows` at once. */
  hold: false,
  erase: 'original',
  labRows: [] as unknown,
  labReads: [] as Array<{ resolve: (rows: unknown) => void }>,
  latest: null as unknown,
  history: [] as unknown[],
  syncHistory: [] as unknown[],
}));
vi.mock('../lib/roadmap-data', () => ({
  getEraseIdentity: () => data.erase,
  loadLabValues: () => (data.hold
    ? new Promise(resolve => { data.labReads.push({ resolve }); })
    : Promise.resolve(data.labRows)),
  loadAllHistorySync: () => data.syncHistory,
  loadLatestMeasurements: async () => data.latest,
  loadLatestMeasurementsSync: () => data.latest,
  loadLabValuesSync: () => data.labRows,
}));
const mirror = vi.hoisted(() => ({ saved: [] as LoadedData[], cached: null as unknown }));
vi.mock('../lib/storage', () => ({
  saveToLocalStorage: (_erase: string, m: LoadedData) => {
    mirror.saved.push(m);
  },
  tabMirror: () => mirror.cached,
}));

import { useRecordReads } from './useRecordReads';

const egfrRow = (value: number) => ({ id: `r${value}`, metricName: 'eGFR', value, unit: 'mL/min/1.73m²', recordedAt: '2026-11-01T00:00:00Z', status: 'active' });

function setup() {
  const setters = { setPreviousMeasurements: vi.fn(), setHistory: vi.fn(), setLabValueHistory: vi.fn() };
  const view = renderHook(() => useRecordReads(setters as never));
  return { view, setters };
}

beforeEach(() => {
  data.erase = 'original'; data.labReads = []; data.latest = null; data.history = []; data.hold = true; data.labRows = []; data.syncHistory = [];
  mirror.saved = []; mirror.cached = null;
});

describe('US-21: the lab rows', () => {
  it('an older read that answers after a newer one is dropped', async () => {
    const { view, setters } = setup();
    let first!: Promise<void>, second!: Promise<void>;
    act(() => { first = view.result.current.refreshLabValues(); second = view.result.current.refreshLabValues(); });
    await act(async () => { data.labReads[1].resolve([egfrRow(50)]); await second; });
    await act(async () => { data.labReads[0].resolve([egfrRow(40)]); await first; });
    expect(setters.setLabValueHistory).toHaveBeenCalledTimes(1);
    expect(setters.setLabValueHistory).toHaveBeenCalledWith([egfrRow(50)]);
  });

  it('a failed read (null) keeps the rows shown', async () => {
    const { view, setters } = setup();
    let read!: Promise<void>;
    act(() => { read = view.result.current.refreshLabValues(); });
    await act(async () => { data.labReads[0].resolve(null); await read; });
    expect(setters.setLabValueHistory).not.toHaveBeenCalled();
  });

  it('US-07 AC7, US-34 AC11: a changed lab eGFR is written into an existing chat mirror, its PSA flag worked out again; an unchanged one is not', async () => {
    const { view } = setup();
    const screenings = [{ screeningKey: 'prostate_psa_value', value: '6.5' }, { screeningKey: 'prostate_last_date', value: '2026-03' }];
    mirror.cached = { inputs: { birthYear: 1962 }, medications: [], screenings, labEgfr: null };
    data.syncHistory = [{ id: 'vague', metricType: 'psa', value: 5, comparator: '<', recordedAt: '2026-06-01T00:00:00Z', status: 'active' }];
    let read!: Promise<void>;
    act(() => { read = view.result.current.refreshLabValues(); });
    await act(async () => { data.labReads[0].resolve([egfrRow(40)]); await read; });
    expect(mirror.saved).toHaveLength(1);
    const { inputs, screenings: kept, labEgfr, psa } = mirror.saved[0];
    expect([inputs, kept]).toEqual([{ birthYear: 1962 }, screenings]); // the mirror's own profile and lists
    expect(labEgfr).toMatchObject({ labEgfr: 40 });
    expect(psa).toMatchObject({ id: 'vague', raisedBefore: true });
    mirror.cached = { ...(mirror.cached as object), labEgfr };
    act(() => { read = view.result.current.refreshLabValues(); });
    await act(async () => { data.labReads[1].resolve([egfrRow(40)]); await read; });
    expect(mirror.saved).toHaveLength(1);
  });
});

describe('US-15 AC10: reloadValues', () => {
  it('replaces the plan\'s values, writes the mirror, re-reads labs and history, and hands back what it read', async () => {
    const { view, setters } = setup();
    const latest = { inputs: { heightCm: 170 }, previousMeasurements: [{ metricType: 'weight', value: 70 }], medications: [], screenings: [] };
    data.latest = latest;
    data.history = [{ metricType: 'weight', value: 70 }];
    data.hold = false;
    data.labRows = [egfrRow(40)];
    const psa = { id: 'p1', metricType: 'psa', value: 1.2, recordedAt: '2026-10-01T00:00:00Z', status: 'active' };
    data.history.push(psa);
    Object.assign(latest, { history: data.history });
    let got: unknown;
    await act(async () => { got = await view.result.current.reloadValues(); });
    expect(got).toBe(latest);
    expect(setters.setPreviousMeasurements).toHaveBeenCalledWith(latest.previousMeasurements);
    expect(mirror.saved).toHaveLength(1);
    expect(mirror.saved[0]).toMatchObject({ inputs: latest.inputs, previousMeasurements: latest.previousMeasurements, medications: [], screenings: [] });
    // The lab eGFR and the newest usable PSA ride in the mirror too (US-07 AC7).
    expect(mirror.saved[0].labEgfr).toMatchObject({ labEgfr: 40 });
    expect(mirror.saved[0].psa).toMatchObject({ id: 'p1', value: 1.2 });
    expect(setters.setHistory).toHaveBeenCalledWith(data.history);
    expect(setters.setLabValueHistory).toHaveBeenCalledWith([egfrRow(40)]);
  });

  it('US-34 AC9 (H15): the mirror carries the profile the page shows, asked as it is written; none given, the record\'s', async () => {
    const latest = { inputs: { heightCm: 170, birthYear: 1981 }, previousMeasurements: [], medications: [], screenings: [] };
    data.latest = latest;
    const page = { heightCm: 170, birthYear: 1980 };
    // Held while the mirror's lab read waits: the page's profile.
    let shown: () => { inputs: typeof page; medications: []; screenings: [] } | undefined = () => ({ inputs: page, medications: [], screenings: [] });
    const { view } = setup();
    let read!: Promise<unknown>;
    act(() => { read = view.result.current.reloadValues(() => shown() as never); });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { data.labReads[0].resolve([]); await read; });
    expect(mirror.saved.map(m => m.inputs)).toEqual([page]);
    // The hold ends while the read is on its way: the mirror takes the record read, not the profile from before.
    act(() => { read = view.result.current.reloadValues(() => shown() as never); });
    await act(async () => { await Promise.resolve(); });
    shown = () => undefined;
    await act(async () => { data.labReads[1].resolve([]); await read; });
    expect(mirror.saved.map(m => m.inputs)).toEqual([page, latest.inputs]);
  });

  it('US-34 AC10 (H16b): a copy of what the page shows gives the mirror its profile and lists, beside the values read', async () => {
    const statin = { medicationKey: 'statin', doseValue: 20 };
    data.latest = { inputs: { birthYear: 1981 }, previousMeasurements: [{ metricType: 'ldl', value: 1.9 }], medications: [statin], screenings: [{ screeningKey: 'colorectal_method' }] };
    data.hold = false;
    const { view } = setup();
    const page = { inputs: { birthYear: 1980 }, medications: [], screenings: [] };
    await act(async () => { await view.result.current.reloadValues(() => page as never); });
    expect(mirror.saved).toMatchObject([{ inputs: page.inputs, previousMeasurements: [{ metricType: 'ldl', value: 1.9 }], medications: [], screenings: [] }]);
  });

  it('US-34 AC10 (H16): a read the page does not show (null) replaces and writes nothing; one that stops being shown while its lab read waits writes nothing from then on', async () => {
    data.latest = { inputs: { heightCm: 170 }, previousMeasurements: [{ metricType: 'weight', value: 70 }], medications: [], screenings: [] };
    data.hold = false;
    const { view, setters } = setup();
    let got: unknown;
    await act(async () => { got = await view.result.current.reloadValues(() => null); });
    expect(got).toBe(data.latest); // handed back, so the save that waits on it ends
    expect(setters.setPreviousMeasurements).not.toHaveBeenCalled();
    expect(setters.setHistory).not.toHaveBeenCalled();
    expect(setters.setLabValueHistory).not.toHaveBeenCalled();
    expect(mirror.saved).toEqual([]);
    // Shown when read, not when the mirror is written: from the move on, no mirror, lab rows, matrices or lab eGFR patch.
    data.hold = true;
    data.history = [{ metricType: 'weight', value: 70 }];
    mirror.cached = { labEgfr: null }; // a changed lab eGFR would be patched in
    let shown: () => null | undefined = () => undefined;
    let read!: Promise<unknown>;
    act(() => { read = view.result.current.reloadValues(() => shown()); });
    await act(async () => { await Promise.resolve(); });
    expect(setters.setPreviousMeasurements).toHaveBeenCalledTimes(1); // written before the store moved
    shown = () => null;
    await act(async () => { data.labReads[0].resolve([egfrRow(40)]); await read; });
    expect(mirror.saved).toEqual([]); // nor the lab eGFR's write
    expect(setters.setLabValueHistory).not.toHaveBeenCalled();
    expect(setters.setHistory).not.toHaveBeenCalled();
  });

  it('US-34 AC14: a save that answers late cannot replace the newer history or mirror', async () => {
    const { view, setters } = setup();
    const record = (value: number) => {
      const history = [{ metricType: 'weight', value }];
      return { inputs: {}, previousMeasurements: history, history, medications: [], screenings: [] };
    };
    data.latest = record(70);
    const old = view.result.current.reloadValues();
    await Promise.resolve();
    const latest = record(72);
    data.latest = latest;
    const fresh = view.result.current.reloadValues();
    await Promise.resolve();
    data.labReads[1].resolve([egfrRow(50)]);
    await fresh;
    data.labReads[0].resolve([egfrRow(40)]);
    await old;
    expect(setters.setHistory.mock.calls).toEqual([[latest.history]]);
    expect(setters.setLabValueHistory.mock.calls).toEqual([[[egfrRow(50)]]]);
    expect(mirror.saved.map(m => m.previousMeasurements)).toEqual([latest.previousMeasurements]);
  });

  it.each(['reloadValues', 'refreshLabValues'] as const)('US-34 AC14: an erase drops a pending %s even without a newer read', async method => {
    const { view, setters } = setup();
    const history = [{ metricType: 'weight', value: 70 }];
    data.latest = { inputs: {}, previousMeasurements: history, history, medications: [], screenings: [] };
    mirror.cached = { labEgfr: null };
    const read = view.result.current[method]();
    await Promise.resolve();
    expect(data.labReads).toHaveLength(1);
    setters.setPreviousMeasurements.mockClear();
    data.erase = 'erased';
    data.labReads[0].resolve([egfrRow(40)]);
    await read;
    expect(setters.setPreviousMeasurements).not.toHaveBeenCalled();
    expect(setters.setHistory).not.toHaveBeenCalled();
    expect(setters.setLabValueHistory).not.toHaveBeenCalled();
    expect(mirror.saved).toEqual([]);
  });

  it('nothing on record: no values replaced and no mirror written, but labs and history are still read', async () => {
    const { view, setters } = setup();
    data.hold = false;
    await act(async () => { await view.result.current.reloadValues(); });
    expect(setters.setPreviousMeasurements).not.toHaveBeenCalled();
    expect(mirror.saved).toEqual([]);
    expect(setters.setHistory).toHaveBeenCalled();
  });
});
