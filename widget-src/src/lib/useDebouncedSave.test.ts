import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createDebouncedSave, transition } from './useDebouncedSave';

// Auto-save on click-away relied on a debounce that (a) batched
// rapid blur→blur sequences (e.g. systolic → diastolic on BP), (b) let an
// explicit Enter keypress flush the pending save immediately, and (c) didn't
// leak a fire after the component unmounted. These tests pin those down.

describe('createDebouncedSave', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('fires the queued fn after the delay', () => {
    const d = createDebouncedSave(500);
    const fn = vi.fn();
    d.schedule(fn);
    expect(fn).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('re-scheduling resets the timer (only the latest fn runs)', () => {
    const d = createDebouncedSave(500);
    const first = vi.fn();
    const second = vi.fn();
    d.schedule(first);
    vi.advanceTimersByTime(400);
    d.schedule(second);
    vi.advanceTimersByTime(400);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('flush() fires the queued fn immediately and clears the timer', () => {
    const d = createDebouncedSave(500);
    const fn = vi.fn();
    d.schedule(fn);
    d.flush();
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('flush() with no pending call is a no-op', () => {
    const d = createDebouncedSave(500);
    expect(() => d.flush()).not.toThrow();
  });

  it('cancel() drops the pending fn without firing', () => {
    const d = createDebouncedSave(500);
    const fn = vi.fn();
    d.schedule(fn);
    d.cancel();
    vi.advanceTimersByTime(1000);
    expect(fn).not.toHaveBeenCalled();
  });

  it('rapid blur→blur within the window batches to one save', () => {
    // Simulates: user tabs systolic → diastolic; we expect ONE save with the
    // diastolic state, not two.
    const d = createDebouncedSave(500);
    const save = vi.fn();
    d.schedule(save);    // systolic blur
    vi.advanceTimersByTime(100);
    d.schedule(save);    // diastolic blur, before 500ms elapses
    vi.advanceTimersByTime(500);
    expect(save).toHaveBeenCalledTimes(1);
  });

  // commit() exists because the mobile ✓ tick (which uses
  // onMouseDown.preventDefault to keep the soft keypad up) means the input
  // never blurs, so nothing is queued for flush() to fire. commit() runs the
  // passed fn unconditionally and cancels anything pending.

  it('commit() runs the passed fn immediately', () => {
    const d = createDebouncedSave(500);
    const fn = vi.fn();
    d.commit(fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('commit() supersedes a pending scheduled fn — only the committed one runs', () => {
    const d = createDebouncedSave(500);
    const scheduled = vi.fn();
    const committed = vi.fn();
    d.schedule(scheduled);
    d.commit(committed);
    expect(committed).toHaveBeenCalledTimes(1);
    expect(scheduled).not.toHaveBeenCalled();
    // And the scheduled timer is gone — no rogue late fire.
    vi.advanceTimersByTime(1000);
    expect(scheduled).not.toHaveBeenCalled();
    expect(committed).toHaveBeenCalledTimes(1);
  });

  it('commit() does not re-fire if nothing further is scheduled', () => {
    const d = createDebouncedSave(500);
    const fn = vi.fn();
    d.commit(fn);
    vi.advanceTimersByTime(2000);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  // take() hands the waiting fn back unrun and clears the timer, so a caller
  // can run it its own way (a departure, at once: US-06 AC15).
  it.each([
    ['a waiting fn', 'returns it unrun; the timer and flush() no longer run it', true],
    ['nothing waiting', 'returns null', false],
  ] as const)('take() with %s %s', (_name, _what, scheduled) => {
    const d = createDebouncedSave(500);
    const fn = vi.fn();
    if (scheduled) d.schedule(fn);
    expect(d.take()).toBe(scheduled ? fn : null);
    vi.advanceTimersByTime(1000);
    d.flush();
    expect(fn).not.toHaveBeenCalled();
    expect(d.take()).toBeNull();
  });

  it.each(['flush', 'expiry', 'commit'] as const)('%s leaves a save scheduled by its callback waiting', (event) => {
    const d = createDebouncedSave(500);
    const next = vi.fn();
    const save = vi.fn(() => {
      expect(d.take()).toBeNull();
      d.schedule(next);
    });
    d.schedule(save);
    if (event === 'expiry') vi.advanceTimersByTime(500);
    else if (event === 'commit') d.commit(save);
    else d.flush();
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(499);
    expect(next).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('ignores a superseded expiry even when the same callback is scheduled again', () => {
    const d = createDebouncedSave(500);
    const save = vi.fn();
    const timers = vi.spyOn(globalThis, 'setTimeout');
    d.schedule(save);
    const expire = timers.mock.calls[0][0];
    timers.mockRestore();
    d.schedule(save);
    if (typeof expire !== 'function') throw new Error('Expected a timer callback');
    expire();
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe('US-06 AC15 save queue transitions', () => {
  const empty = { phase: 'empty' } as const;
  const pending = vi.fn();
  const cancel = vi.fn();
  const waiting = { phase: 'waiting', fn: pending, generation: cancel } as const;
  const replacement = { phase: 'waiting', fn: vi.fn(), generation: vi.fn() } as const;
  const schedule = { type: 'schedule', fn: replacement.fn, generation: replacement.generation } as const;
  const commit = { type: 'commit', fn: vi.fn() } as const;
  const expiry = { type: 'expiry', generation: cancel } as const;

  it.each([
    [empty, schedule, { state: replacement }],
    [empty, commit, { state: empty, run: commit.fn }],
    [empty, expiry, { state: empty }],
    [empty, { type: 'flush' }, { state: empty }],
    [empty, { type: 'cancel' }, { state: empty }],
    [empty, { type: 'take' }, { state: empty }],
    [waiting, schedule, { state: replacement, cancel }],
    [waiting, commit, { state: empty, cancel, run: commit.fn }],
    [waiting, expiry, { state: empty, cancel, run: pending }],
    [waiting, { type: 'expiry', generation: replacement.generation }, { state: waiting }],
    [waiting, { type: 'flush' }, { state: empty, cancel, run: pending }],
    [waiting, { type: 'cancel' }, { state: empty, cancel }],
    [waiting, { type: 'take' }, { state: empty, cancel, take: pending }],
  ] as const)('%#. %o + %o', (state, event, expected) => {
    expect(transition(state, event)).toEqual(expected);
  });
});
