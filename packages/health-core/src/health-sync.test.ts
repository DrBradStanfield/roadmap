import { describe, expect, it } from 'vitest';
import {
  adoptionClearsIncompleteMedicines, eraseGate, goneIds, healthRun, keepsPlace, landedSave, noAccess,
  owing, owingWritten, passing, paying, showsFooter, writeDue, type HealthRun, type Owed,
} from './health-sync';

const running: HealthRun = { kind: 'running', queued: false };
const queued: HealthRun = { kind: 'running', queued: true };
const stopping: HealthRun = { kind: 'stopping' };
const trigger = { type: 'trigger', connected: true } as const;
const done = { type: 'passEnded', end: { kind: 'done', outcome: { kind: 'upToDate', at: 500 } } } as const;
const release = [{ type: 'release' }];

describe('US-72 AC10, US-25 AC15, AC16: one pass at a time', () => {
  it('only a connected trigger on an available store starts a pass', () => {
    const off = { kind: 'disconnected' } as const;
    const unavailable = { kind: 'unavailable' } as const;
    expect(healthRun(unavailable, trigger)).toEqual({ next: unavailable, effects: [] });
    expect(healthRun(off, done)).toEqual({ next: off, effects: [] });
    expect(healthRun(off, trigger)).toEqual({ next: running, effects: [{ type: 'pass' }] });
    expect(healthRun(off, { ...trigger, connected: false })).toEqual({ next: off, effects: [] });
  });

  it('a running pass keeps its claim even when a trigger sees no connection', () => {
    expect(healthRun(running, { type: 'disconnect', wasConnected: false })).toEqual({ next: running, effects: [] });
    expect(healthRun(running, { ...trigger, connected: false })).toEqual({ next: queued, effects: [{ type: 'wait' }] });
  });

  it('a reconnect during the drain queues exactly one more pass', () => {
    expect(healthRun(running, { type: 'disconnect', wasConnected: true }).next).toEqual(stopping);
    expect(passing(stopping)).toBe(true);
    for (const from of [stopping, running, queued]) {
      expect(healthRun(from, trigger)).toEqual({ next: queued, effects: [{ type: 'wait' }] });
    }
    expect(healthRun(queued, done)).toEqual({ next: running, effects: [{ type: 'pass' }] });
    expect(healthRun(running, done)).toEqual({ next: { kind: 'idle', outcome: done.end.outcome }, effects: release });
  });

  it('a disconnected trigger or failed connect during the drain starts nothing', () => {
    expect(healthRun(stopping, { ...trigger, connected: false })).toEqual({ next: stopping, effects: [] });
    expect(healthRun(stopping, { type: 'connectFailed', message: 'closed' })).toEqual({ next: stopping, effects: [] });
    expect(healthRun(stopping, done)).toEqual({ next: { kind: 'disconnected' }, effects: release });
  });

  it('a failure or lock drops the queued pass and releases callers', () => {
    const failure = { kind: 'failed', message: 'refused' } as const;
    expect(healthRun(queued, { type: 'passEnded', end: failure })).toEqual({ next: { kind: 'idle', outcome: failure }, effects: release });
    expect(healthRun(queued, { type: 'passEnded', end: { kind: 'locked' } })).toEqual({
      next: { kind: 'idle', outcome: { kind: 'waitingForUnlock' } }, effects: release,
    });
  });

  it('a moved record gets another pass through the gate', () => {
    expect(healthRun(running, { type: 'passEnded', end: { kind: 'moved' } })).toEqual({ next: running, effects: [{ type: 'pass' }] });
    expect(healthRun(running, { type: 'gateClosed' })).toEqual({ next: { kind: 'disconnected' }, effects: release });
  });
});

const owed: Owed = { ids: { a: 2, b: 1 }, failedPays: 2 };

describe('US-72 AC10, AC16, US-25 AC16: deletes owed to the health store', () => {
  it('US-78 AC5: only adopting a newer erase on the same record clears incomplete medicines', () => {
    const now = { source: 'phone', epoch: 2 };
    const old = { ...now, epoch: 1 };
    expect(eraseGate(true, old, now)).toBe('disconnect');
    expect(eraseGate(false, old, now)).toBe('adopt');
    expect(adoptionClearsIncompleteMedicines(old, now)).toBe(true);
    for (const seen of [{ ...old, source: 'cloud' }, null]) {
      expect(eraseGate(true, seen, now)).toBe('adopt');
      expect(adoptionClearsIncompleteMedicines(seen, now)).toBe(false);
    }
    for (const never of [{ source: 'phone' }, { source: 'phone', epoch: null }]) {
      expect(eraseGate(true, { source: 'phone', epoch: 0 }, never)).toBe('keep');
      expect(adoptionClearsIncompleteMedicines({ source: 'phone', epoch: 0 }, never)).toBe(false);
    }
    for (const seen of [now, { ...now, epoch: 3 }]) {
      expect(eraseGate(true, seen, now)).toBe('keep');
      expect(adoptionClearsIncompleteMedicines(seen, now)).toBe(false);
    }
  });

  it('a new erase keeps the newer versions and restarts the count', () => {
    expect(owingWritten(owed, { a: 1, b: 2, c: 1 })).toEqual({ ids: { a: 2, b: 2, c: 1 }, failedPays: 0 });
    expect(owing(owed, 'a', 1)).toEqual(owed);
    expect(owing({ ids: {}, failedPays: 2 }, 'a', 1)).toEqual({ ids: { a: 1 }, failedPays: 0 });
  });

  it('a newer version saved during a delete stays owed', () => {
    expect(paying(owing(owed, 'a', 3), owed.ids)).toEqual({ ids: { a: 3 }, failedPays: 0 });
    expect(paying(owed, owed.ids)).toEqual({ ids: {}, failedPays: 0 });
  });

  it('the footer appears after two attempts without progress and clears on any progress', () => {
    const once = paying({ ...owed, failedPays: 0 }, {});
    expect(showsFooter(once)).toBe(false);
    const twice = paying(once, { a: 1 });
    expect(showsFooter(twice)).toBe(true);
    expect(showsFooter(paying(twice, { a: 2 }))).toBe(false);
    expect(showsFooter({ ids: {}, failedPays: 2 })).toBe(false);
    expect(paying({ ids: {}, failedPays: 0 }, {})).toEqual({ ids: {}, failedPays: 0 });
  });

  it('an unknown kind needs every kind asked about unless the id was explicitly deleted', () => {
    const sent = { a: 2, b: 1, c: 3, d: 4, constructor: 1 };
    const kinds = { a: 'weight', b: 'waist' };
    const all = ['weight', 'waist'];
    expect(goneIds(sent, null, kinds, all)).toEqual({});
    expect(goneIds(sent, { deleted: ['d', 'other'], asked: ['weight'] }, kinds, all)).toEqual({ a: 2, d: 4 });
    expect(goneIds(sent, { deleted: [], asked: [...all, 'extra'] }, kinds, all)).toEqual(sent);
    for (const kind of [null, 'retired']) {
      expect(goneIds({ a: 2 }, { deleted: [], asked: all }, { a: kind }, all)).toEqual({ a: 2 });
      expect(goneIds({ a: 2 }, { deleted: [], asked: ['weight', 'retired'] }, { a: kind }, all)).toEqual({});
    }
  });
});

describe('US-25 AC13, AC14, AC15, AC15b, US-72 AC10: reading and writing', () => {
  it('a write for an owed id waits, even for a correction', () => {
    const write = { syncId: 'a', version: 3, kind: 'weight' };
    const paid = paying(owed, owed.ids);
    expect(writeDue(write, {}, owed, true)).toBe(false);
    expect(writeDue(write, { a: 2 }, paid, true)).toBe(true);
    expect(writeDue(write, { a: 3 }, paid, true)).toBe(false);
    expect(writeDue(write, { a: 4 }, paid, true)).toBe(false);
    expect(writeDue(write, {}, paid, false)).toBe(false);
    expect(writeDue({ ...write, kind: null }, {}, paid, true)).toBe(false);
    expect(writeDue({ syncId: 'a', version: 3 }, {}, paid, true)).toBe(false);
    expect(writeDue({ ...write, syncId: 'constructor' }, {}, paid, true)).toBe(true);
    expect(writeDue({ ...write, version: 0 }, {}, paid, true)).toBe(false);
  });

  it('a save that lands after an erase is owed', () => {
    expect(landedSave(2, 3)).toBe('owed');
    expect(landedSave(2, 2)).toBe('written');
  });

  it('one half of a blood pressure keeps no place, nor do unrelated halves', () => {
    const upper = { metricType: 'systolic_bp', pairId: 'p' };
    const lower = { metricType: 'diastolic_bp', pairId: 'p' };
    for (const batch of [[upper], [lower], [upper, { ...lower, pairId: 'q' }],
      [{ metricType: upper.metricType }, { metricType: lower.metricType }]]) {
      expect(keepsPlace(false, 'bloodPressure', batch)).toBe(false);
    }
    expect(keepsPlace(false, 'bloodPressure', [lower, upper])).toBe(true);
    expect(keepsPlace(true, 'bloodPressure', [upper])).toBe(true);
    expect(keepsPlace(false, 'weight', [])).toBe(false);
    expect(keepsPlace(true, 'weight', [])).toBe(true);
    expect(keepsPlace(false, 'weight', [{ metricType: 'weight' }])).toBe(true);
  });

  it('US-78 AC16: any write access or place, including labs or medicines alone, counts as access', () => {
    const none = { canWrite: false, hasPlace: false };
    expect(noAccess([none], false, false)).toBe(true);
    expect(noAccess([none, { ...none, canWrite: true }], false, false)).toBe(false);
    expect(noAccess([none, { ...none, hasPlace: true }], false, false)).toBe(false);
    expect(noAccess([none], true, false)).toBe(false);
    expect(noAccess([none], false, true)).toBe(false);
  });
});
