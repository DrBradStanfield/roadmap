// @vitest-environment jsdom
/**
 * US-74 AC4: the waist-to-height widget's save queue in every order of
 * events. Pins what each save writes, what it may replace, what it does to the
 * boxes and what it resolves, for a save that lands, a second save while one
 * runs, a conflict or own write found by an earlier save, a save that fails or
 * throws, a refused entry, the saved count, and an unmount mid-save.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from 'react';
import { renderHook } from '@testing-library/react';
import type { Box, Boxes, Field, Measured } from './boxes';
import type { SaveOutcome, Seen } from './body-measures';

vi.mock('./FollowErase', () => ({ useTreeErase: () => 'erase-1' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
// The record helpers read the store; here each Seen is a trace of how it was made, so a test reads what a save may replace.
vi.mock('./body-measures', () => ({
  seenNow: vi.fn(() => ({ trace: 'now' })),
  seenWith: vi.fn((seen: { trace: string; pending?: unknown }, fields: ReadonlySet<string>) => ({ ...seen, trace: `${seen.trace}+with(${[...fields].join(',')})` })),
  seenAfterFailure: vi.fn((seen: { trace: string }, _values: unknown, entered: Set<string>, staged: { saved: string[] }) => ({
    ...seen, trace: `${seen.trace}+failed(${[...entered].join(',')})`, pending: staged,
  })),
  saveMeasured: vi.fn(),
  recordMeasured: vi.fn(() => ({ heightCm: 180, weightKg: 80, waistCm: 90 })),
  recordDays: vi.fn(() => ({ weight: '2026-01-05', waist: '2026-01-05' })),
  resultsFor: vi.fn(() => ({ whtr: { value: '0.5' }, target: '' })),
}));

import { trackProductEvent } from '../lib/server-api';
import { saveMeasured, resultsFor } from './body-measures';
import { pageView, useWidgetSave } from './useWidgetSave';

const box = (text: string): Box => ({ text, inches: '', entered: true });
const filled = (base: number): Box => ({ text: String(base), inches: '', base, entered: false });
const BOXES: Boxes = { height: box('180'), weight: box('80'), waist: box('90') };
/** Boxes that still say what the record filled them with: no entry, so a save asked over them settles only what waits. */
const FILLED: Boxes = { height: filled(180), weight: filled(80), waist: filled(90) };
const stored = (o: Partial<{ saved: Field[]; changed: Field[]; refused: Field[] }> = {}): SaveOutcome =>
  ({ kind: 'stored', saved: o.saved ?? [], changed: o.changed ?? [], refused: o.refused ?? [] });

function deferred<T>() {
  let resolve!: (v: T) => void, reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Each call to the store's save waits on its own deferred, in order. */
function storeCalls() {
  const calls: { fields: Field[]; seen: string; pending: unknown; done: ReturnType<typeof deferred<SaveOutcome>> }[] = [];
  vi.mocked(saveMeasured).mockImplementation((_values: Measured, entered: Set<Field>, seen: Seen) => {
    const done = deferred<SaveOutcome>();
    const traced = seen as Seen & { trace: string };
    calls.push({ fields: [...entered], seen: traced.trace, pending: traced.pending, done });
    return done.promise;
  });
  return calls;
}

function setup(boxes: Boxes = BOXES) {
  const now = { current: { boxes, system: 'si' as const } };
  const setBoxes = vi.fn(), setDays = vi.fn();
  const hook = renderHook(() => useWidgetSave({ now, setBoxes, setDays }));
  return { hook, now, setBoxes, setDays };
}

const steps = async () => { for (let i = 0; i < 20; i++) await act(async () => { await Promise.resolve(); }); };

beforeEach(() => {
  vi.mocked(saveMeasured).mockReset();
  vi.mocked(trackProductEvent).mockClear();
  vi.mocked(resultsFor).mockReturnValue({ whtr: { value: '0.5' }, target: '' } as unknown as ReturnType<typeof resultsFor>);
  pageView.mounted = 0;
  pageView.savedCounted = false;
});

describe('US-74 AC4: the widget save queue', () => {
  it('US-74 AC4: a save with no entry among its fields writes nothing and resolves true', async () => {
    const calls = storeCalls();
    const { hook } = setup(FILLED);
    await expect(hook.result.current(['weight'])).resolves.toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('US-74 AC4: a save that lands writes only its entries, settles their boxes and days, and resolves true', async () => {
    const calls = storeCalls();
    const { hook, setBoxes, setDays } = setup();
    const done = hook.result.current(['weight']);
    await steps();
    expect(calls.map(c => [c.fields, c.seen])).toEqual([[['weight'], 'now+with()']]);
    await act(async () => { calls[0].done.resolve(stored({ saved: ['weight'] })); });
    await expect(done).resolves.toBe(true);
    const boxesAfter = (setBoxes.mock.calls[0][0] as (b: Boxes) => Boxes)(BOXES);
    expect(boxesAfter.weight.entered).toBe(false);
    expect(boxesAfter.waist).toBe(BOXES.waist);
    expect((setDays.mock.calls[0][0] as (d: object) => object)({})).toEqual({ weight: '2026-01-05' });
  });

  it('US-74 AC4: a box typed in while its save ran keeps the new text', async () => {
    const calls = storeCalls();
    const { hook, setBoxes } = setup();
    void hook.result.current(['weight']);
    await steps();
    await act(async () => { calls[0].done.resolve(stored({ saved: ['weight'] })); });
    const typedSince = { ...BOXES, weight: box('81') };
    expect((setBoxes.mock.calls[0][0] as (b: Boxes) => Boxes)(typedSince).weight).toBe(typedSince.weight);
  });

  it('US-74 AC4: a second save asked while one runs waits for it, then writes', async () => {
    const calls = storeCalls();
    const { hook } = setup();
    void hook.result.current(['weight']);
    const second = hook.result.current(['waist']);
    await steps();
    expect(calls).toHaveLength(1);
    await act(async () => { calls[0].done.resolve(stored({ saved: ['weight'] })); });
    await steps();
    expect(calls.map(c => c.fields)).toEqual([['weight'], ['waist']]);
    await act(async () => { calls[1].done.resolve(stored({ saved: ['waist'] })); });
    await expect(second).resolves.toBe(true);
  });

  it('review R2: a save asked before an own write expects that row; it is bound to what was seen when asked', async () => {
    const calls = storeCalls();
    const { hook } = setup();
    void hook.result.current(['weight']);
    void hook.result.current(['weight', 'waist']); // asked before the first landed
    await steps();
    await act(async () => { calls[0].done.resolve(stored({ saved: ['weight'] })); });
    await steps();
    expect(calls[1].seen).toBe('now+with(weight)');
    await act(async () => { calls[1].done.resolve(stored({ saved: ['weight', 'waist'] })); });
    void hook.result.current(['weight']); // asked after both: its baseline is the seen after them
    await steps();
    expect(calls[2].seen).toBe('now+with(weight)+with(weight,waist)+with()');
  });

  it('review R2: a conflict drops its field from saves asked before it was found, not from one asked after', async () => {
    const calls = storeCalls();
    const { hook } = setup();
    void hook.result.current(['waist']);
    const before = hook.result.current(['waist']);
    await steps();
    await act(async () => { calls[0].done.resolve(stored({ changed: ['waist'] })); });
    await expect(before).resolves.toBe(true); // nothing left to write
    expect(calls).toHaveLength(1);
    void hook.result.current(['waist']); // the person typed again
    await steps();
    expect(calls.map(c => c.fields)).toEqual([['waist'], ['waist']]);
    expect(calls[1].seen).toBe('now+with(waist)+with()'); // it may replace the row the conflict showed
  });

  it('review R2: a save of two fields asked before a conflict on one writes only the other, as its own', async () => {
    const calls = storeCalls();
    const { hook } = setup();
    void hook.result.current(['weight', 'waist']);
    const before = hook.result.current(['weight', 'waist']);
    await steps();
    await act(async () => { calls[0].done.resolve(stored({ saved: ['weight'], changed: ['waist'] })); });
    await steps();
    expect(calls[1].fields).toEqual(['weight']);
    expect(calls[1].seen).toBe('now+with(weight)');
    await act(async () => { calls[1].done.resolve(stored({ saved: ['weight'] })); });
    await expect(before).resolves.toBe(true);
  });

  it('review R2, R8: a save left with nothing to write resolves false while an entry still waits', async () => {
    const calls = storeCalls();
    const { hook, now } = setup();
    void hook.result.current(['height']);
    await steps();
    await act(async () => { calls[0].done.resolve({ kind: 'failed', staged: { saved: [], inserted: [] } }); });
    now.current = { boxes: { ...FILLED, waist: box('90') }, system: 'si' }; // the height box no longer holds an entry
    const first = hook.result.current(['waist']);
    const second = hook.result.current(['waist']);
    await steps();
    await act(async () => { calls[1].done.resolve(stored({ changed: ['waist'] })); });
    await expect(first).resolves.toBe(false);
    await expect(second).resolves.toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('A3: a save queued before the first fails writes its own field, with what the failure staged', async () => {
    const calls = storeCalls();
    const { hook } = setup();
    const first = hook.result.current(['weight']);
    const second = hook.result.current(['waist']);
    await steps();
    await act(async () => { calls[0].done.resolve({ kind: 'failed', staged: { saved: ['weight'], inserted: ['row-1'] } }); });
    await expect(first).resolves.toBe(false);
    await steps();
    expect(calls[1].fields).toEqual(['waist']);
    expect(calls[1].seen).toBe('now+with()');
    expect(calls[1].pending).toEqual({ saved: ['weight'], inserted: ['row-1'] });
    await act(async () => { calls[1].done.resolve(stored({ saved: ['waist'] })); });
    await expect(second).resolves.toBe(false); // the weight still waits
  });

  it('A3, R8: a failed save resolves false, keeps the entries, and the next save carries them with what was staged', async () => {
    const calls = storeCalls();
    const { hook, setBoxes } = setup();
    const failed = hook.result.current(['height']);
    await steps();
    await act(async () => { calls[0].done.resolve({ kind: 'failed', staged: { saved: ['height'], inserted: [] } }); });
    await expect(failed).resolves.toBe(false);
    expect(setBoxes).not.toHaveBeenCalled();
    void hook.result.current(['weight']);
    await steps();
    expect(calls[1].fields).toEqual(['weight', 'height']);
    expect(calls[1].seen).toBe('now+failed(height)+with()');
    expect(calls[1].pending).toEqual({ saved: ['height'], inserted: [] });
  });

  it('B2: a save that throws ends as one the store could not keep', async () => {
    const calls = storeCalls();
    const { hook, now } = setup();
    const thrown = hook.result.current(['weight']);
    await steps();
    await act(async () => { calls[0].done.reject(new Error('quota')); });
    await expect(thrown).resolves.toBe(false);
    now.current = { boxes: FILLED, system: 'si' };
    await expect(hook.result.current([])).resolves.toBe(false); // the entry still waits
    expect(calls).toHaveLength(1);
  });

  it('US-74 AC4: a refused entry resolves false; it is not settled and not carried to the next save', async () => {
    const calls = storeCalls();
    const { hook, setBoxes } = setup();
    const refused = hook.result.current(['weight', 'waist']);
    await steps();
    await act(async () => { calls[0].done.resolve(stored({ saved: ['weight'], refused: ['waist'] })); });
    await expect(refused).resolves.toBe(false);
    const after = (setBoxes.mock.calls[0][0] as (b: Boxes) => Boxes)(BOXES);
    expect(after.waist).toBe(BOXES.waist);
    void hook.result.current(['height']);
    await steps();
    expect(calls[1].fields).toEqual(['height']);
  });

  it('US-74 AC4: a refused entry that had failed before stays waiting', async () => {
    const calls = storeCalls();
    const { hook, now } = setup();
    void hook.result.current(['waist']);
    await steps();
    await act(async () => { calls[0].done.resolve({ kind: 'failed', staged: { saved: [], inserted: [] } }); });
    void hook.result.current(['weight']);
    await steps();
    expect(calls[1].fields).toEqual(['weight', 'waist']);
    await act(async () => { calls[1].done.resolve(stored({ saved: ['weight'], refused: ['waist'] })); });
    await steps();
    now.current = { boxes: FILLED, system: 'si' };
    await expect(hook.result.current([])).resolves.toBe(false);
    expect(calls).toHaveLength(2);
  });

  it('review R9: waist_widget_saved goes once a waist is kept and a ratio exists, once per page view', async () => {
    const calls = storeCalls();
    const { hook } = setup();
    vi.mocked(resultsFor).mockReturnValue(null);
    void hook.result.current(['waist']);
    await steps();
    await act(async () => { calls[0].done.resolve(stored({ saved: ['waist'] })); });
    expect(trackProductEvent).not.toHaveBeenCalled();
    vi.mocked(resultsFor).mockReturnValue({ whtr: { value: '0.5' }, target: '' } as unknown as ReturnType<typeof resultsFor>);
    void hook.result.current(['height']); // no waist in this save: the kept one counts
    await steps();
    await act(async () => { calls[1].done.resolve(stored({ saved: ['height'] })); });
    void hook.result.current(['waist']);
    await steps();
    await act(async () => { calls[2].done.resolve(stored({ saved: ['waist'] })); });
    await steps();
    expect(vi.mocked(trackProductEvent).mock.calls).toEqual([['waist_widget_saved']]);
  });

  it('US-74 AC4: an unmount mid-save throws nothing; the save still resolves', async () => {
    const calls = storeCalls();
    const { hook } = setup();
    const done = hook.result.current(['weight']);
    await steps();
    hook.unmount();
    await act(async () => { calls[0].done.resolve(stored({ saved: ['weight'] })); });
    await expect(done).resolves.toBe(true);
  });
});
