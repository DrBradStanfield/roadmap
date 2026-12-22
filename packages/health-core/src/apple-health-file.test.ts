import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  appleHealthSpec, emptied, merge, migrate, readable, takeOver, turnOff, turnOn, writeDays,
  type AppleHealthFile, type Readings,
} from './apple-health-file';
import { SchemaTooNewError } from './migrate';

const date = '2025-12-31';
const at = '2025-12-31T12:00:00Z';
const later = '2026-01-01T00:00:00Z';
const ctx = { deviceId: 'A', now: at };
const blank = emptied(0, ctx);
const on = turnOn(blank, 'A', 0);
const readings = { days: { [date]: { steps: 2 } } };
const saved = writeDays(on, 'A', readings, at)!;
const join = (a: AppleHealthFile, b: AppleHealthFile) => merge(a, b, ctx);

type Operation =
  | { op: 'turnOn'; device: string; epoch: number }
  | { op: 'takeOver'; device: string; today: string }
  | { op: 'turnOff' }
  | { op: 'erase'; epoch: number }
  | { op: 'merge'; index: number }
  | ({ op: 'write'; device: string; now: string } & Readings);

const cases: { name: string; operations: Operation[]; expected: AppleHealthFile }[] =
  JSON.parse(readFileSync(new URL('./__fixtures__/apple-health-file-cases.json', import.meta.url), 'utf8'));

it.each(cases)('$name', ({ operations, expected }) => {
  const copies: AppleHealthFile[] = [];
  let file = blank;
  for (const step of operations) {
    switch (step.op) {
      case 'turnOn': file = turnOn(file, step.device, step.epoch); break;
      case 'takeOver': file = takeOver(file, step.device, step.today); break;
      case 'turnOff': file = turnOff(file); break;
      case 'erase': file = emptied(step.epoch, ctx); break;
      case 'merge': file = join(file, copies[step.index]); break;
      case 'write': file = writeDays(file, step.device, step, step.now)!; break;
    }
    copies.push(file);
  }
  expect(file).toStrictEqual(expected);
  expect(migrate(file, ctx)).toStrictEqual(expected);
});

it('US-81 AC1 starts off, verifies the second file and refuses future schemas before reading days', () => {
  expect(appleHealthSpec).toEqual({ fileName: 'apple-health.json', verify: true, migrate, merge });
  for (const raw of [null, undefined]) {
    expect(migrate(raw, ctx)).toEqual({
      schemaVersion: 1, meta: { lamport: 0, eraseEpoch: 0 },
      sharing: { on: false, generation: 0, floor: 0, writer: null, from: null }, days: {},
    });
  }
  expect(() => migrate({ schemaVersion: 2 }, ctx)).toThrow(SchemaTooNewError);
  expect(() => migrate({ ...saved, sharing: {} }, ctx)).toThrow('Invalid apple-health.json');
});

it('US-81 AC1 drops malformed days, bad measures and source details independently', () => {
  const row = { g: 1, at, steps: 0 };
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

it('US-81 AC2 three successive phones keep earlier days and reject old writers and backdated deletes', () => {
  const second = takeOver(saved, 'B', date);
  expect(writeDays(second, 'A', { days: { '2026-01-01': { steps: 3 } } }, later)).toBeNull();
  expect(writeDays(second, 'B', { deleted: [{ day: date, measure: 'steps' }] }, later)).toBeNull();
  const next = writeDays(second, 'B', { days: { '2026-01-01': { steps: 3 } } }, later)!;
  const third = takeOver(next, 'C', '2026-01-01');
  expect(third.sharing).toEqual({ on: true, generation: 3, floor: 0, writer: 'C', from: '2026-01-02' });
  expect(third.days).toEqual({ ...saved.days, '2026-01-01': { steps: 3, at: later, g: 2 } });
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

it('US-81 AC2 ranks whole days by generation, instant, then content without filtering by from', () => {
  const b = takeOver(saved, 'B', date);
  const other = { ...b, days: { [date]: { g: 2, at, vo2Max: 5 } } };
  const late = writeDays(saved, 'A', { days: { [date]: { steps: 3 } } }, later)!;
  expect(join(late, other).days).toEqual(other.days);
  const offset = { ...on, days: { [date]: { g: 1, at: '2025-12-31T14:00:00+03:00', steps: 9 } } };
  expect(join(offset, saved).days).toEqual(saved.days);
  const tie = writeDays(on, 'A', { days: { [date]: { steps: 3 } } }, at)!;
  expect(join(tie, saved).days).toEqual(tie.days);
  expect(join(saved, tie)).toEqual(join(tie, saved));
});

it('US-81 AC3 AC4 preserves missing values, skips unchanged days and deletes only named measures', () => {
  const sleep = { asleep: 3, start: at, end: later };
  const more = writeDays(saved, 'A', { days: { [date]: { sleep, steps: undefined } } }, later)!;
  expect(more.days[date]).toEqual({ steps: 2, sleep, g: 1, at: later });
  expect(writeDays(more, 'A', { days: { [date]: { sleep: { end: later, start: at, asleep: 3 } } } }, at)).toBeNull();
  const batch = writeDays(saved, 'A', { days: { ...readings.days, '2026-01-01': { steps: 0 } } }, later)!;
  expect(batch.days[date]).toEqual({ steps: 2, at, g: 1 });
  const cut = writeDays(more, 'A', { deleted: [{ day: date, measure: 'sleep' }] }, later)!;
  expect(join(cut, more).days[date]).toEqual({ steps: 2, g: 1, at: later });
  expect(saved.days[date]).toEqual({ steps: 2, at, g: 1 });
});

it('US-81 AC3 deletion before first sync leaves an invisible marker even at equal time', () => {
  const deleted = [{ day: date, measure: 'steps' as const }];
  const marker = writeDays(on, 'A', { deleted }, at)!;
  expect(join(saved, marker).days).toEqual({ [date]: { at, g: 1 } });
  expect(readable(marker, 0)).toEqual({ days: {}, stale: false });
  expect(writeDays(marker, 'A', { deleted }, later)).toBeNull();
});

it('US-81 AC6 exposes only equal epochs and never carries old days into a new consent', () => {
  expect(readable(saved, 0)).toEqual({ days: saved.days, stale: false });
  expect(readable(saved, 1)).toEqual({ days: {}, stale: true });
  expect(readable({ ...saved, sharing: blank.sharing }, 0)).toEqual({ days: {}, stale: false });
  const fresh = turnOn(saved, 'B', 1);
  expect(fresh.days).toEqual({});
  expect(fresh.meta.eraseEpoch).toBe(1);
  expect(() => turnOn(fresh, 'A', 0)).toThrow();
  const ahead = writeDays(fresh, 'B', readings, later)!;
  expect(readable(ahead, 0)).toEqual({ days: {}, stale: false });
  expect(join(turnOff(saved), ahead)).toEqual({ ...ahead, meta: { eraseEpoch: 1, lamport: 1 } });
});

it('US-81 AC7 off beats concurrent takeover and writes, even at the floor', () => {
  const off = turnOff(saved);
  expect(off.days).toEqual({});
  const b = takeOver(saved, 'B', date);
  const writing = writeDays(b, 'B', { days: { '2026-01-01': { steps: 3 } } }, later)!;
  expect(join(writing, off)).toEqual({ ...off, meta: { eraseEpoch: 0, lamport: 1 } });
  const c = takeOver(writing, 'C', '2026-01-01');
  const merged = join(off, c);
  expect(merged.sharing).toEqual({ ...c.sharing, floor: 2 });
  expect(join(merged, writing).days).toEqual({});
});

it('US-81 AC2 AC6 AC7 joins seeded triples associatively, commutatively and idempotently', () => {
  let seed = 81;
  function pick(n: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * n);
  }
  function copy(): AppleHealthFile {
    const generation = pick(5) + 1;
    const floor = pick(generation + 1);
    const active = generation > floor;
    const days: AppleHealthFile['days'] = {};
    for (const d of [date, '2026-01-01', '2026-01-02']) {
      if (!active || !pick(4)) continue;
      days[d] = { g: floor + 1 + pick(generation - floor), at: pick(2) ? at : later,
        ...(pick(3) ? { steps: pick(5) } : {}) };
    }
    return { schemaVersion: 1, meta: { lamport: pick(100), eraseEpoch: pick(4) ? 0 : 1 },
      sharing: { on: active, generation, floor, writer: active ? ['A', 'B'][pick(2)] : null,
        from: active && pick(2) ? date : null }, days };
  }
  const content = (f: AppleHealthFile) => ({ ...f, meta: { eraseEpoch: f.meta.eraseEpoch } });
  for (let i = 0; i < 1000; i++) {
    const [a, b, c] = [copy(), copy(), copy()];
    const ab = join(a, b);
    expect(ab.meta.lamport).toBe(Math.max(a.meta.lamport, b.meta.lamport) + 1);
    expect(ab).toEqual(join(b, a));
    expect(content(join(a, a))).toEqual(content(a));
    expect(content(join(ab, c))).toEqual(content(join(a, join(b, c))));
  }
});

function history(years: number) {
  const days: AppleHealthFile['days'] = {};
  for (let t = Date.UTC(2016, 0, 1); t < Date.UTC(2016 + years, 0, 1); t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    days[day] = {
      g: 1, at: day + 'T22:00:00.000Z', steps: 10000, vo2Max: 40.5, restingHeartRate: 60,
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
  expect(Buffer.byteLength(json)).toBe(902427);
});
