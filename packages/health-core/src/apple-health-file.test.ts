import './apple-health-file.test-helpers';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  turnOffSpec, appleHealthSpec, emptied, merge, migrate, readable, takeOver, turnOff, turnOn, writeDays, writeDaysSpec,
  type AppleHealthFile, type Readings,
} from './apple-health-file';
import { MemoryAdapter } from './memory-adapter';
import { SyncManager } from './sync-manager';
import { SchemaTooNewError } from './migrate';

const date = '2025-12-31';
const at = '2025-12-31T12:00:00Z';
const later = '2026-01-01T00:00:00Z';
const ctx = { deviceId: 'A', now: at };
const identity = (epoch = 0, time: string | null = null) => JSON.stringify([epoch, time]);
const blank = emptied(identity(), ctx);
const on = turnOn(blank, 'A', identity());
const readings = { days: { [date]: { steps: 2 } } };
const saved = writeDays(on, 'A', readings, at)!;
const join = (a: AppleHealthFile, b: AppleHealthFile) => merge(a, b, ctx);

type Operation =
  | { op: 'turnOn'; device: string; epoch: number; erasedAt?: string }
  | { op: 'takeOver'; device: string; today: string }
  | { op: 'turnOff' }
  | { op: 'erase'; epoch: number; erasedAt?: string }
  | { op: 'merge'; index: number }
  | ({ op: 'write'; device: string; now: string } & Readings);

const cases: { name: string; operations: Operation[]; expected: AppleHealthFile }[] =
  JSON.parse(readFileSync(new URL('./__fixtures__/apple-health-file-cases.json', import.meta.url), 'utf8'));

it.each(cases)('$name', ({ operations, expected }) => {
  const copies: AppleHealthFile[] = [];
  let file = blank;
  for (const step of operations) {
    switch (step.op) {
      case 'turnOn': file = turnOn(file, step.device, identity(step.epoch, step.erasedAt)); break;
      case 'takeOver': file = takeOver(file, step.device, step.today); break;
      case 'turnOff': file = turnOff(file); break;
      case 'erase': file = emptied(identity(step.epoch, step.erasedAt), ctx); break;
      case 'merge': file = join(file, copies[step.index]); break;
      case 'write': file = writeDays(file, step.device, step, step.now)!; break;
    }
    copies.push(file);
  }
  expect(file).toStrictEqual(expected);
  expect(migrate(file, ctx)).toStrictEqual(expected);
});

it('US-81 AC1 starts off, verifies the second file and refuses future schemas before reading days', () => {
  expect(appleHealthSpec).toMatchObject({ fileName: 'apple-health.json', verify: true, migrate, merge });
  for (const raw of [null, undefined]) {
    expect(migrate(raw, ctx)).toEqual({
      schemaVersion: 1, meta: { lamport: 0, erasedAt: null, eraseEpoch: 0 },
      sharing: { on: false, generation: 0, floor: 0, writer: null, from: null }, days: {},
    });
  }
  expect(() => migrate({ schemaVersion: 2 }, ctx)).toThrow(SchemaTooNewError);
  expect(migrate({ ...saved, sharing: {} }, ctx)).toStrictEqual(blank);
});

it('US-81 AC1 drops malformed days, bad measures and source details independently', () => {
  const row = { g: 1, w: 'A', n: 1, at, steps: 0 };
  const sleep = { asleep: 2, start: at, end: later };
  const file = migrate({ ...on, days: {
    [date]: { ...row, vo2Max: -1, restingHeartRate: Infinity, sleep, source: 'watch' },
    '2025-12-30': { ...row, sleep: { ...sleep, rem: 1.5 }, restingHeartRate: 10000 },
    '2025-12-29': { ...row, steps: -1 },
    '2025-12-28': { ...row, at: 'invalid' },
    '2025-12-27': { ...row, g: 0 },
    '2025-12-26': null,
    '2025-02-29': row,
    bad: row,
  } }, ctx);
  expect(file.days).toStrictEqual({
    [date]: { ...row, sleep }, '2025-12-30': { ...row, restingHeartRate: 10000 },
  });
});

it('US-81 AC2 three successive phones keep earlier days and reject old writers', () => {
  const second = takeOver(saved, 'B', date);
  expect(writeDays(second, 'A', { days: { '2026-01-01': { steps: 3 } } }, later)).toBeNull();
  expect(writeDays(second, 'B', { deleted: [{ day: date, measure: 'steps' }] }, later)!.days[date].steps).toBeUndefined();
  const next = writeDays(second, 'B', { days: { '2026-01-01': { steps: 3 } } }, later)!;
  const third = takeOver(next, 'C', '2026-01-01');
  expect(third.sharing).toEqual({ on: true, generation: 3, floor: 0, writer: 'C', from: '2026-01-02' });
  expect(third.days).toEqual({ ...saved.days, '2026-01-01': { steps: 3, at: later, g: 2, w: 'B', n: 1 } });
  expect(writeDays(third, 'B', { days: { '2026-01-02': { steps: 4 } } }, later)).toBeNull();
  expect(writeDays({ ...saved, sharing: { ...saved.sharing, on: false } }, 'A', { days: { [date]: { steps: 3 } } }, later)).toBeNull();
});

it('US-81 AC2 two phones converge on writer, then later boundary for identical writers', () => {
  const b = takeOver(saved, 'B', date);
  const c = takeOver(saved, 'C', '2025-12-30');
  expect(join(b, c).sharing).toEqual(c.sharing);
  const earlier = takeOver(saved, 'B', '2025-12-30');
  expect(join(earlier, b).sharing).toEqual(b.sharing);
  expect(join(b, earlier)).toEqual(join(earlier, b));
});

it('US-81 AC2 ranks whole days by generation, writer, counter, instant, then content without filtering by from', () => {
  const b = takeOver(saved, 'B', date);
  const other = { ...b, days: { [date]: { g: 2, w: 'B', n: 1, at, vo2Max: 5 } } };
  const late = writeDays(saved, 'A', { days: { [date]: { steps: 3 } } }, later)!;
  expect(join(late, other).days).toEqual(other.days);
  const offset = { ...on, days: { [date]: { g: 1, w: 'A', n: 1, at: '2025-12-31T14:00:00+03:00', steps: 9 } } };
  expect(join(offset, saved).days).toEqual(saved.days);
  const tie = writeDays(on, 'A', { days: { [date]: { steps: 3 } } }, at)!;
  expect(join(tie, saved).days).toEqual(tie.days);
  expect(join(saved, tie)).toEqual(join(tie, saved));
});

it('US-81 AC3 AC4 preserves missing values, skips unchanged days and deletes only named measures', () => {
  const sleep = { asleep: 3, start: at, end: later };
  const more = writeDays(saved, 'A', { days: { [date]: { sleep, steps: undefined } } }, later)!;
  expect(more.days[date]).toEqual({ steps: 2, sleep, g: 1, w: 'A', n: 2, at: later });
  expect(writeDays(more, 'A', { days: { [date]: { sleep: { end: later, start: at, asleep: 3 } } } }, at)).toBeNull();
  const batch = writeDays(saved, 'A', { days: { ...readings.days, '2026-01-01': { steps: 0 } } }, later)!;
  expect(batch.days[date]).toEqual({ steps: 2, at, g: 1, w: 'A', n: 1 });
  const cut = writeDays(more, 'A', { deleted: [{ day: date, measure: 'sleep' }] }, later)!;
  expect(join(cut, more).days[date]).toEqual({ steps: 2, g: 1, w: 'A', n: 3, at: later });
  expect(saved.days[date]).toEqual({ steps: 2, at, g: 1, w: 'A', n: 1 });
});

it('US-81 AC3 deletion before first sync leaves an invisible marker even at equal time', () => {
  const deleted = [{ day: date, measure: 'steps' as const }];
  const marker = writeDays(on, 'A', { deleted }, at)!;
  expect(join(saved, marker).days).toEqual({ [date]: { at, g: 1, w: 'A', n: 1 } });
  expect(readable(marker, identity(0))).toEqual({ days: {}, stale: false });
  expect(writeDays(marker, 'A', { deleted }, later)).toBeNull();
});

it('US-81 AC6 exposes only equal epochs and never carries old days into a new consent', () => {
  expect(readable(saved, identity(0))).toEqual({ days: saved.days, stale: false });
  expect(readable(saved, identity(1))).toEqual({ days: {}, stale: true });
  expect(readable({ ...saved, sharing: blank.sharing }, identity(0))).toEqual({ days: {}, stale: false });
  const fresh = turnOn(saved, 'B', identity(1));
  expect(fresh.days).toEqual({});
  expect(fresh.meta.eraseEpoch).toBe(1);
  expect(() => turnOn(fresh, 'A', identity(0))).toThrow();
  const ahead = writeDays(fresh, 'B', readings, later)!;
  expect(readable(ahead, identity(0))).toEqual({ days: {}, stale: false });
  expect(join(turnOff(saved), ahead)).toEqual({ ...ahead, meta: { erasedAt: null, eraseEpoch: 1, lamport: 1 } });
});

it('US-81 AC7 off beats concurrent takeover and writes, even at the floor', () => {
  const off = turnOff(saved);
  expect(off.days).toEqual({});
  const b = takeOver(saved, 'B', date);
  const writing = writeDays(b, 'B', { days: { '2026-01-01': { steps: 3 } } }, later)!;
  expect(join(writing, off)).toEqual({ ...off, meta: { erasedAt: null, eraseEpoch: 0, lamport: 1 } });
  const c = takeOver(writing, 'C', '2026-01-01');
  const merged = join(off, c);
  expect(merged.sharing).toEqual({ ...c.sharing, floor: 2 });
  expect(join(merged, writing).days).toEqual({});
});

function history(years: number) {
  const days: AppleHealthFile['days'] = {};
  for (let t = Date.UTC(2016, 0, 1); t < Date.UTC(2016 + years, 0, 1); t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    days[day] = {
      g: 1, w: 'A', n: 1, at: day + 'T22:00:00.000Z', steps: 10000, vo2Max: 40.5, restingHeartRate: 60,
      sleep: { asleep: 420, inBed: 450, core: 250, deep: 80, rem: 90, awake: 30,
        start: day + 'T00:00:00.000Z', end: day + 'T07:30:00.000Z' },
    };
  }
  return days;
}

it('US-81 AC1 AC2 merges a full leap year split across copies', () => {
  const days = history(1);
  const part = (n: number) => ({ ...on, days: Object.fromEntries(Object.entries(days).filter((_, i) => i % 2 === n)) });
  expect(Object.keys(days)).toHaveLength(366);
  expect(join(part(0), part(1)).days).toEqual(days);
});

it('US-81 AC1 round trips ten years of complete days', () => {
  const file = { ...on, days: history(10) };
  const json = JSON.stringify(file);
  expect(Object.keys(file.days)).toHaveLength(3653);
  expect(migrate(JSON.parse(json), ctx)).toStrictEqual(file);
  expect(Buffer.byteLength(json)).toBe(953585);
});

it('US-81 AC1 rounds sleep and ignores invalid measurements independently', () => {
  const sleep = { start: at, end: later, asleep: 2.6, rem: 0.4 };
  const values = { steps: -1, sleep, vo2Max: Infinity, restingHeartRate: NaN };
  const result = writeDays(saved, 'A', { days: { [date]: values } }, later)!;
  expect(result.days[date]).toStrictEqual({ ...saved.days[date], at: later, n: 2,
    sleep: { ...sleep, asleep: 3, rem: 0 } });
  expect(writeDays(result, 'A', { days: { [date]: { sleep: { ...sleep, rem: -0.1 } } } }, at)).toBeNull();
  expect(writeDays(on, 'A', readings, 'invalid')).toBeNull();
  expect(migrate(JSON.parse(JSON.stringify(result)), ctx)).toStrictEqual(result);
});

const deletion = { deleted: [{ day: date, measure: 'steps' as const }] };
it('US-81 AC3 deletes after clock rollback and restores at the same instant', () => {
  const future = writeDays(on, 'A', readings, later)!;
  const cut = writeDays(future, 'A', deletion, at)!;
  expect(join(cut, future).days).toEqual(cut.days);
  const back = writeDays(cut, 'A', readings, at)!;
  expect(join(back, cut).days[date]).toMatchObject({ n: 3, steps: 2 });
});

it('US-81 AC6 compares the record erase instant even at equal counts', () => {
  const first = identity(1, '2025-12-31T14:00:00+03:00');
  const last = identity(1, at);
  const old = writeDays(turnOn(blank, 'A', first), 'A', readings, at)!;
  expect(readable(old, last)).toEqual({ days: {}, stale: true });
  expect(readable(emptied(last), first)).toEqual({ days: {}, stale: false });
  expect(turnOn(old, 'B', last).days).toEqual({});
  expect(() => turnOn(emptied(last), 'A', first)).toThrow();
  expect(join(old, emptied(last)).days).toEqual({});
});

it('US-81 AC1 AC6 AC7 verifies days, erase, generation and floor', () => {
  const lost = (a: AppleHealthFile, b: AppleHealthFile) => appleHealthSpec.lostWrite!(a, b, ctx);
  const cut = writeDays(saved, 'A', deletion, at)!;
  const off = turnOff(saved);
  const erased = emptied(identity(0, at));
  for (const [a, b] of [[saved, on], [cut, saved], [erased, saved], [takeOver(on, 'B', date), on],
    [off, takeOver(on, 'B', date)]]) expect(lost(a, b)).toBeTruthy();
  for (const b of [saved, cut, off, erased]) expect(lost(saved, b)).toBeNull();
});

it('US-81 AC2 rejects invalid transitions and resolves simultaneous starts before comparing counters', () => {
  expect(() => turnOn(on, 'B', identity())).toThrow();
  expect(() => takeOver(blank, 'B', date)).toThrow();
  const b = writeDays(turnOn(blank, 'B', identity()), 'B', readings, at)!;
  const a = writeDays(saved, 'A', deletion, later)!;
  const c = takeOver(a, 'C', date);
  expect(join(join(a, b), c).days).toEqual(b.days);
  expect(join(a, join(b, c)).days).toEqual(b.days);
});

it('US-81 AC7 repeats turn-off after another phone wins the first save', async () => {
  const remote = takeOver(takeOver(saved, 'B', date), 'C', date);
  class RacingStore extends MemoryAdapter {
    override async write(name: string, body: object, version: string | null) {
      if (version === null) await super.write(name, remote, null);
      return super.write(name, body, version);
    }
  }
  const manager = new SyncManager(new RacingStore(), 'A', turnOffSpec);
  const result = await manager.save(saved);
  expect(result.attempts).toBe(1);
  expect((await manager.load()).sharing).toEqual(turnOff(remote).sharing);
});

it('US-81 AC2 fills and grows gaps but protects inherited measures even after deletion', () => {
  const full = writeDays(saved, 'A', { days: { [date]: { vo2Max: 4 } } }, at)!;
  const b = takeOver(full, 'B', date);
  const gap = '2025-12-30';
  const first = writeDays(b, 'B', { ...deletion, days: { [date]: { vo2Max: 1 }, [gap]: { steps: 1 } } }, at)!;
  const next = writeDays(first, 'B', { days: { [gap]: { steps: 3 }, [date]: { vo2Max: 1 } } }, later)!;
  expect(next.days[gap]).toMatchObject({ steps: 3, n: 2 });
  expect(next.days[date].steps).toBeUndefined();
  expect(next.days[date].vo2Max).toBe(4);
});

it('US-81 AC3 a deletion from a copy that is writes behind still removes the reading', async () => {
  const newer = [3, 4].reduce((file, steps) => writeDays(file, 'A', { days: { [date]: { steps } } }, at)!, saved);
  const store = new MemoryAdapter();
  await new SyncManager(store, 'A', appleHealthSpec).save(newer);
  await new SyncManager(store, 'A', writeDaysSpec('A', deletion, later)).save(saved);
  const kept = await new SyncManager(store, 'A', appleHealthSpec).load();
  expect(kept.days[date].steps).toBeUndefined();
  expect(kept.days[date].n).toBe(newer.days[date].n + 1);
});

it('US-81 AC2 a day emptied by deletions can be filled and grow again after a take-over', () => {
  const b = takeOver(saved, 'B', date);
  const steps = (file: AppleHealthFile, n: number) => writeDays(file, 'B', { days: { [date]: { steps: n } } }, later)!;
  const emptyDay = writeDays(b, 'B', deletion, at)!;
  expect(steps(steps(emptyDay, 5), 9).days[date].steps).toBe(9);
});
