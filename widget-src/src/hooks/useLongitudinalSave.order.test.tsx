// @vitest-environment jsdom
/**
 * US-03 AC9, US-06 AC15: the longitudinal save in every order of events. Pins
 * what the caller sees today (the writes, "Saving…", the form and the PSA day)
 * for a save that starts, a second save while one runs, a save that lands or
 * fails, the PSA row's commit, and an unmount mid-save.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from 'react';
import { renderHook } from '@testing-library/react';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { SaveTask } from '../lib/matrix-save';

vi.mock('../lib/roadmap-data', () => ({
  addMeasurement: vi.fn(async () => ({ status: 'inserted' })),
  bulkSaveMeasurements: vi.fn(),
  correctValue: vi.fn(async () => 'ok'),
  getBackendKind: () => 'cloud',
  getShownErase: () => 'erase-1',
  loadAllHistorySync: () => [],
}));
vi.mock('../lib/storage', () => ({ healthWritesAllowed: () => true }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));

import { addMeasurement } from '../lib/roadmap-data';
import { useLongitudinalSave } from './useLongitudinalSave';

function deferred() {
  let resolve!: () => void, reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const PAST = '2026-01-05';
const FUTURE = '2999-01-01';
const task = (date: string, weight: number): SaveTask => ({ date, values: { weight }, expected: { weight: null }, unit: 'si' });

function setup(inputs: Partial<HealthInputs> = {}) {
  const reloads: ReturnType<typeof deferred>[] = [];
  const reread = vi.fn(() => { const d = deferred(); reloads.push(d); return d.promise; });
  const setInputs = vi.fn();
  const hook = renderHook((props: { inputs: Partial<HealthInputs> }) => useLongitudinalSave({
    inputs: props.inputs, setInputs, history: [], unitOverrides: {}, unitSystem: 'si', reread,
    flushPendingProfileSave: async () => true, typedIn: { current: {} },
  }), { initialProps: { inputs } });
  return { hook, reloads, setInputs };
}

/** Lets queued promise steps run until `count` saves have reached their re-read. */
async function settle(reloads: unknown[], count: number) {
  for (let i = 0; i < 50 && reloads.length < count; i++) await act(async () => { await Promise.resolve(); });
  expect(reloads).toHaveLength(count);
}
const flushSteps = async () => { for (let i = 0; i < 20; i++) await act(async () => { await Promise.resolve(); }); };
/** Each write as [metric, day]. */
const writes = () => vi.mocked(addMeasurement).mock.calls.map(c => [c[0], String(c[2]).slice(0, 10)]);
/** Each PSA write as [value, day]. */
const psaWrites = () => vi.mocked(addMeasurement).mock.calls.filter(c => c[0] === 'psa').map(c => [c[1], String(c[2]).slice(0, 10)]);

beforeEach(() => {
  vi.mocked(addMeasurement).mockReset();
  vi.mocked(addMeasurement).mockImplementation(async () => ({ status: 'inserted' }) as Awaited<ReturnType<typeof addMeasurement>>);
});

describe('US-03 AC9: saves in order', () => {
  it('US-03 AC9: a save starts "Saving…" once it writes and ends it when its re-read lands', async () => {
    const { hook, reloads } = setup();
    expect(hook.result.current.isSavingLongitudinal).toBe(false);
    let done: Promise<unknown> = Promise.resolve();
    act(() => { done = hook.result.current.handleSaveLongitudinal([task(PAST, 80)]); });
    await settle(reloads, 1);
    expect(hook.result.current.isSavingLongitudinal).toBe(true);
    await act(async () => { reloads[0].resolve(); await done; });
    expect(hook.result.current.isSavingLongitudinal).toBe(false);
    await expect(done).resolves.toEqual(new Map());
  });

  it('US-03 AC9: a second save asked while one runs waits; it writes only after the first re-read lands', async () => {
    const { hook, reloads } = setup();
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 80)]); });
    act(() => { void hook.result.current.handleSaveLongitudinal([task('2026-01-06', 81)]); });
    await settle(reloads, 1);
    await flushSteps();
    expect(writes()).toEqual([['weight', PAST]]);
    expect(reloads).toHaveLength(1);
    await act(async () => { reloads[0].resolve(); });
    await settle(reloads, 2);
    expect(writes()).toEqual([['weight', PAST], ['weight', '2026-01-06']]);
    expect(hook.result.current.isSavingLongitudinal).toBe(true);
    await act(async () => { reloads[1].resolve(); });
    await flushSteps();
    expect(hook.result.current.isSavingLongitudinal).toBe(false);
  });

  it('US-03 AC9: a departure save beside a queued one keeps "Saving…" until both end, not until the first', async () => {
    const { hook, reloads } = setup();
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 80)]); });
    await settle(reloads, 1);
    act(() => { void hook.result.current.handleSaveLongitudinal([task('2026-01-06', 81)], 'erase-1', true); });
    await settle(reloads, 2);
    await act(async () => { reloads[1].resolve(); }); // the departure's lands first
    await flushSteps();
    expect(hook.result.current.isSavingLongitudinal).toBe(true);
    await act(async () => { reloads[0].resolve(); });
    await flushSteps();
    expect(hook.result.current.isSavingLongitudinal).toBe(false);
  });

  it('US-03 AC9: a save that fails rejects to its caller, ends "Saving…", and the next save still runs', async () => {
    const { hook, reloads } = setup();
    vi.mocked(addMeasurement).mockRejectedValueOnce(new Error('store down'));
    let first: Promise<unknown> = Promise.resolve();
    act(() => { first = hook.result.current.handleSaveLongitudinal([task(PAST, 80)]); });
    const caught = first.catch((e: Error) => e.message);
    act(() => { void hook.result.current.handleSaveLongitudinal([task('2026-01-06', 81)]); });
    await expect(caught).resolves.toBe('store down');
    await settle(reloads, 1); // only the second save reaches a re-read
    expect(writes()).toEqual([['weight', PAST], ['weight', '2026-01-06']]);
    await act(async () => { reloads[0].resolve(); });
    await flushSteps();
    expect(hook.result.current.isSavingLongitudinal).toBe(false);
  });

  it('US-03 AC9: a re-read that fails rejects the save and ends "Saving…"', async () => {
    const { hook, reloads } = setup();
    let done: Promise<unknown> = Promise.resolve();
    act(() => { done = hook.result.current.handleSaveLongitudinal([task(PAST, 80)]); });
    const caught = done.catch(() => 'rejected');
    await settle(reloads, 1);
    await act(async () => { reloads[0].reject(new Error('read failed')); });
    await expect(caught).resolves.toBe('rejected');
    expect(hook.result.current.isSavingLongitudinal).toBe(false);
  });

  it('US-03 AC9: a form save with nothing to save writes nothing, never shows "Saving…", and resolves empty', async () => {
    const { hook, reloads } = setup();
    let done: Promise<unknown> = Promise.resolve();
    act(() => { done = hook.result.current.handleSaveLongitudinal(); });
    await expect(done).resolves.toEqual(new Map());
    expect(reloads).toHaveLength(0);
    expect(hook.result.current.isSavingLongitudinal).toBe(false);
  });

  it('US-03 AC9: a landed form save takes the saved weight out of the form; a refused one leaves it', async () => {
    const { hook, reloads, setInputs } = setup({ weightKg: 80 });
    act(() => { void hook.result.current.handleSaveLongitudinal(); });
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    await flushSteps();
    const clear = setInputs.mock.calls[0][0] as (p: Partial<HealthInputs>) => Partial<HealthInputs>;
    expect(clear({ weightKg: 80, heightCm: 180 })).toEqual({ heightCm: 180 });
    expect(clear({ weightKg: 81 })).toEqual({ weightKg: 81 }); // typed again while it ran: stays
    vi.mocked(addMeasurement).mockResolvedValueOnce({ status: 'error' } as Awaited<ReturnType<typeof addMeasurement>>);
    act(() => { void hook.result.current.handleSaveLongitudinal(); });
    await settle(reloads, 2);
    await act(async () => { reloads[1].resolve(); });
    await flushSteps();
    const keep = setInputs.mock.calls[1][0] as (p: Partial<HealthInputs>) => Partial<HealthInputs>;
    expect(keep({ weightKg: 80 })).toEqual({ weightKg: 80 });
  });

  it('US-03 AC9: an unmount mid-save throws nothing; the save still resolves with what was refused', async () => {
    const { hook, reloads } = setup();
    let done: Promise<unknown> = Promise.resolve();
    act(() => { done = hook.result.current.handleSaveLongitudinal([task(PAST, 80)]); });
    await settle(reloads, 1);
    hook.unmount();
    await act(async () => { reloads[0].resolve(); });
    await expect(done).resolves.toEqual(new Map());
  });
});

describe('US-06 AC15: the PSA row commit', () => {
  it('US-06 AC15: an uncommitted PSA never rides on another field\'s save', async () => {
    const { hook, reloads } = setup({ weightKg: 80, psa: 1.2 });
    act(() => { void hook.result.current.handleSaveLongitudinal(); });
    await settle(reloads, 1);
    expect(writes().map(w => w[0])).toEqual(['weight']);
  });

  it('US-06 AC15: a committed PSA saves under the picked day, then the day goes back to today', async () => {
    const { hook, reloads } = setup({ psa: 1.2 });
    act(() => { hook.result.current.setPsaDate(PAST); });
    expect(hook.result.current.psaDate).toBe(PAST);
    act(() => { hook.result.current.commitPsa(true); });
    await settle(reloads, 1);
    expect(writes()).toEqual([['psa', PAST]]);
    expect(hook.result.current.psaDate).toBe(PAST); // until the save lands
    await act(async () => { reloads[0].resolve(); });
    await flushSteps();
    expect(hook.result.current.psaDate).toBeNull();
  });

  it('US-06 AC15: the commit is spent by the save that takes it; the next form save takes no PSA', async () => {
    const { hook, reloads } = setup({ weightKg: 80, psa: 1.2 });
    act(() => { hook.result.current.commitPsa(true); });
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    act(() => { void hook.result.current.handleSaveLongitudinal(); });
    await settle(reloads, 2);
    expect(writes().map(w => w[0])).toEqual(['weight', 'psa', 'weight']);
  });

  it('US-06 AC15: a PSA committed under a day after today saves nothing and the day stays; fixing the day and leaving the row saves it', async () => {
    const { hook, reloads } = setup({ psa: 1.2 });
    act(() => { hook.result.current.setPsaDate(FUTURE); });
    act(() => { hook.result.current.commitPsa(true); });
    await flushSteps();
    expect(writes()).toEqual([]);
    expect(reloads).toHaveLength(0);
    expect(hook.result.current.psaDate).toBe(FUTURE);
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { void hook.result.current.handleSaveLongitudinal(); });
    await flushSteps();
    expect(writes()).toEqual([]); // a day picked is not a commit
    act(() => { hook.result.current.commitPsa(false); }); // the row is left
    act(() => { hook.result.current.stagePendingSave(); });
    expect(psaWrites()).toEqual([[1.2, PAST]]);
  });

  it('US-06 AC15: a refused PSA keeps its picked day', async () => {
    const { hook, reloads } = setup({ psa: 1.2 });
    vi.mocked(addMeasurement).mockResolvedValueOnce({ status: 'error' } as Awaited<ReturnType<typeof addMeasurement>>);
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(true); });
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    await flushSteps();
    expect(hook.result.current.psaDate).toBe(PAST);
  });

  it('US-06 AC15: a matrix save leaves the commit for the next form save', async () => {
    const { hook, reloads } = setup({ psa: 1.2 });
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(false); }); // waits on the timer
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 80)]); });
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    act(() => { hook.result.current.stagePendingSave(); });
    await settle(reloads, 2);
    expect(writes()).toEqual([['weight', PAST], ['psa', PAST]]);
  });

  it('US-06 AC15: a departure stages a committed PSA at once', async () => {
    const { hook } = setup({ psa: 1.2 });
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(false); });
    act(() => { hook.result.current.stagePendingSave(); });
    expect(writes()).toEqual([['psa', PAST]]); // staged before stagePendingSave returned
  });

  it('US-06 AC15: a form save asked before the commit, running after it, dates the PSA by the day picked', async () => {
    const { hook, reloads } = setup({ weightKg: 80, psa: 1.2 });
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 79)]); }); // holds the queue
    act(() => { void hook.result.current.handleSaveLongitudinal(); }); // asked with no day picked
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(true); }); // the commit's own save queues behind it
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    await settle(reloads, 2);
    await act(async () => { reloads[1].resolve(); });
    await flushSteps();
    const today = writes()[1][1];
    expect(writes().slice(0, 3)).toEqual([['weight', PAST], ['weight', today], ['psa', PAST]]); // the queued save takes it
    expect(writes().filter(w => w[0] === 'psa')).toEqual([['psa', PAST]]); // once: the commit's own save finds it spent
  });

  it('US-06 AC15: a form save asked before the PSA was typed writes the committed PSA once', async () => {
    const { hook, reloads } = setup({ weightKg: 80 });
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 79)]); }); // holds the queue
    act(() => { void hook.result.current.handleSaveLongitudinal(); }); // asked before the PSA was typed
    hook.rerender({ inputs: { weightKg: 80, psa: 1.2 } });
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(true); });
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    await settle(reloads, 2);
    await act(async () => { reloads[1].resolve(); });
    await settle(reloads, 3);
    expect(writes().filter(w => w[0] === 'psa')).toEqual([['psa', PAST]]);
  });

  it('US-06 AC15: a PSA edited after a form save was queued saves as committed, under the day picked, once', async () => {
    const { hook, reloads } = setup({ weightKg: 80, psa: 1.2 });
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 79)]); }); // holds the queue
    act(() => { void hook.result.current.handleSaveLongitudinal(); }); // asked while the box held 1.2
    hook.rerender({ inputs: { weightKg: 80, psa: 2.5 } });
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(true); });
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    await settle(reloads, 2);
    await act(async () => { reloads[1].resolve(); });
    await flushSteps();
    expect(psaWrites()).toEqual([[2.5, PAST]]);
  });

  it('US-06 AC15: a PSA cleared after a form save was queued saves no PSA', async () => {
    const { hook, reloads } = setup({ weightKg: 80, psa: 1.2 });
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 79)]); }); // holds the queue
    act(() => { void hook.result.current.handleSaveLongitudinal(); }); // asked while the box held 1.2
    hook.rerender({ inputs: { weightKg: 80 } });
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(true); }); // an empty row: no commit
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    await settle(reloads, 2);
    await act(async () => { reloads[1].resolve(); });
    await flushSteps();
    expect(psaWrites()).toEqual([]);
  });

  it('US-06 AC15: a PSA out of range is no commit; corrected and committed again, it saves once', async () => {
    const { hook, reloads } = setup({ psa: 99999 });
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 79)]); }); // holds the queue
    act(() => { hook.result.current.commitPsa(true); }); // out of range: its save waits in the queue
    hook.rerender({ inputs: { psa: 2.5 } });
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(true); });
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    await settle(reloads, 2);
    await act(async () => { reloads[1].resolve(); });
    await flushSteps();
    expect(psaWrites()).toEqual([[2.5, PAST]]);
  });

  it('US-06 AC15: a commit, then the box cleared and the row left inside the wait: the later commit withdraws it, nothing is written', async () => {
    const { hook } = setup({ psa: 4.1 });
    act(() => { hook.result.current.commitPsa(false); }); // its save waits on the timer
    hook.rerender({ inputs: {} });
    act(() => { hook.result.current.commitPsa(false); }); // the empty row is left
    act(() => { hook.result.current.stagePendingSave(); });
    await flushSteps();
    expect(writes()).toEqual([]);
  });

  it('US-06 AC15: a commit under today, then a day after today picked and the row left: nothing is written, the day stays; fixed and left, it saves', async () => {
    const { hook } = setup({ psa: 4.1 });
    act(() => { hook.result.current.commitPsa(false); });
    act(() => { hook.result.current.setPsaDate(FUTURE); });
    act(() => { hook.result.current.commitPsa(false); });
    act(() => { hook.result.current.stagePendingSave(); });
    await flushSteps();
    expect(writes()).toEqual([]);
    expect(hook.result.current.psaDate).toBe(FUTURE);
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(false); });
    act(() => { hook.result.current.stagePendingSave(); });
    expect(psaWrites()).toEqual([[4.1, PAST]]);
  });

  it('US-16 AC2a, US-06 AC15: an erase drops a waiting commit; a later form save writes no PSA', async () => {
    const { hook, reloads } = setup({ psa: 4.1 });
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(false); });
    act(() => { hook.result.current.cancelPendingSave(); }); // the erase lands (usePageRecord forgetRecord)
    act(() => { void hook.result.current.handleSaveLongitudinal(); }); // even with the box still holding it
    await flushSteps();
    expect(psaWrites()).toEqual([]);
    expect(reloads).toHaveLength(0);
  });

  it('US-16 AC2a, US-06 AC15: an erase while the commit\'s save waits in the queue: that save writes no PSA', async () => {
    const { hook, reloads } = setup({ psa: 4.1 });
    act(() => { void hook.result.current.handleSaveLongitudinal([task(PAST, 79)]); }); // holds the queue
    act(() => { hook.result.current.commitPsa(true); }); // its save queues
    act(() => { hook.result.current.cancelPendingSave(); });
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    await flushSteps();
    expect(psaWrites()).toEqual([]);
  });

  it('US-06 AC15: an empty PSA row left is no commit; a value typed after it waits for its own commit', async () => {
    const { hook, reloads } = setup({ weightKg: 80 });
    act(() => { hook.result.current.commitPsa(false); }); // the empty row is left: the weight's save waits
    hook.rerender({ inputs: { weightKg: 80, psa: 1.2 } }); // typed, no day chosen yet
    act(() => { hook.result.current.stagePendingSave(); }); // the waiting save runs
    expect(writes()).toEqual([['weight', writes()[0]?.[1]]]);
    await settle(reloads, 1);
    await act(async () => { reloads[0].resolve(); });
    act(() => { hook.result.current.setPsaDate(PAST); });
    act(() => { hook.result.current.commitPsa(true); });
    await settle(reloads, 2);
    expect(psaWrites()).toEqual([[1.2, PAST]]);
  });
});
