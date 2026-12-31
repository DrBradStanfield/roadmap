/**
 * US-25 AC13j: on one day a value a person, a letter or a report gave holds against an Apple Health or Fitbit reading,
 * whatever was written, read or synced first. `day-value-order.test.ts` has the one exception. The merge and every writer read a day by the same rule (`slotKeeps`).
 */
import { describe, expect, it } from 'vitest';
import { isActive } from './blood-tests';
import { activeBySlot, currentPressure, dayReadings } from './day-readings';
import { importDeviceSamples } from './device-import';
import { latestActivePerMetric } from './measurement-history';
import { mergeFiles } from './merge';
import { mergeSlotted } from './merge-rows';
import { pressureAppendFault } from './pressure-halves';
import { appendMeasurement, correctValue, findActiveInSlot } from './record-edits';
import { slotIndex } from './record-edits-bulk';
import { slotKey } from './record-edit-rules';
import { appendPressurePair } from './record-edits-pressure';
import { pressureHistory } from './record-pressure-history';
import { removeValues } from './record-remove';
import { createEmptyFile, createLabValue, createMeasurement, type FileMeasurement as Row, type RoadmapFile } from './roadmap-file';
import { healthStoreName, MEASUREMENT_SOURCES } from './validation';

const DAY = '2026-12-20';
const at = (time: string, day = DAY) => `${day}T${time}:00.000Z`;
const ctx = { deviceId: 'phone', now: at('12:00', '2026-12-27') };
const empty = () => createEmptyFile({ deviceId: 'web', now: at('00:00', '2026-12-01') });
const ok = (result: { ok: boolean; file?: RoadmapFile }) => { if (!result.ok) throw new Error(JSON.stringify(result)); return result.file!; };
const of = (...measurements: Row[]): RoadmapFile => ({ ...empty(), measurements });
let n = 0;
const row = (metricType: string, value: number, source: string, createdAt: string, recordedAt = DAY) => createMeasurement({ id: `r-${++n}`, metricType, value, source: source as never, createdAt, recordedAt });
const weigh = (file: RoadmapFile, value: number, now: string, recordedAt = DAY) => ok(appendMeasurement(file, { metricType: 'weight', value, recordedAt, latestDay: DAY, now }));
const pressure = (file: RoadmapFile, systolic: number, diastolic: number, now: string) => ok(appendPressurePair(file, { systolic, diastolic, recordedAt: DAY, latestDay: DAY, now }));
const scale = (file: RoadmapFile, value: number, measuredAt: string, now = measuredAt, externalId = `hk-${++n}`) => importDeviceSamples(file, [{ externalId, metricType: 'weight', value, measuredAt }], { now, source: 'apple_health' }).file;
const cuff = (file: RoadmapFile, systolic: number, diastolic: number, measuredAt: string, now = measuredAt) => {
  const pairId = `p-${++n}`;
  return importDeviceSamples(file, [['systolic_bp', systolic], ['diastolic_bp', diastolic]].map(([metricType, value]) => ({ externalId: `hk-${++n}`, metricType: metricType as string, value: value as number, measuredAt, pairId })), { now, source: 'apple_health' }).file;
};
const half = (file: RoadmapFile, metric: string) => file.measurements.find((r) => r.metricType === metric && isActive(r))!;
const fix = (file: RoadmapFile, metric: string, newValue: number, now: string) => ok(correctValue(file, { id: half(file, metric).id, newValue, now }));
const remove = (file: RoadmapFile, now: string, ...rows: Row[]) => ok(removeValues(file, rows.map((r) => r.id), now));
const values = (file: RoadmapFile) => file.measurements.filter(isActive).map((r) => r.value).sort((a, b) => b - a);
const both = (a: RoadmapFile, b: RoadmapFile) => { const [x, y] = [mergeFiles(a, b, ctx), mergeFiles(b, a, ctx)]; expect(values(y)).toEqual(values(x)); return values(x); };

/** An app from before these rules: its merge does not know them, its correction writes one number. */
const oldMerge = (a: RoadmapFile, b: RoadmapFile): RoadmapFile => ({ ...mergeFiles(a, b, ctx), measurements: mergeSlotted(a.measurements, b.measurements, (r) => r.metricType) });
const oldCorrect = (file: RoadmapFile, old: Row, value: number, now: string): RoadmapFile => ({ ...file, measurements: [
  ...file.measurements.map((r) => (r.id === old.id ? { ...r, status: 'entered-in-error' as const } : r)),
  createMeasurement({ id: `old-${++n}`, metricType: old.metricType, value, recordedAt: old.recordedAt, createdAt: now, source: 'manual_correction', correctsId: old.id })] });

describe('what counts as typed', () => {
  const imported = MEASUREMENT_SOURCES.filter(healthStoreName);
  it.each(MEASUREMENT_SOURCES.filter((source) => !imported.includes(source)).map((source) => [source]))('%s holds against a later and an earlier reading', (source) => {
    for (const store of imported) for (const written of ['07:00', '19:00']) {
      expect(both(of(row('weight', 82, source, at('11:00'))), of(row('weight', 85, store, at(written)))), `${store} at ${written}`).toEqual([82]);
    }
  });

  it('two typed values, or two readings, keep the newest, as before', () => {
    for (const [one, two] of [['manual', 'lab_import'], ['lab_import', 'manual'], ['apple_health', 'fitbit'], ['fitbit', 'apple_health']]) {
      expect(both(of(row('weight', 82, one, at('11:00'))), of(row('weight', 85, two, at('19:00'))))).toEqual([85]);
    }
  });

  it('a row with no source, as a hand-made file may hold, counts as typed', () => {
    const { source: _none, ...bare } = row('weight', 82, 'manual', at('11:00'));
    expect(both(of(bare as Row), of(row('weight', 85, 'apple_health', at('19:00'))))).toEqual([82]);
  });

  it('lab results keep the newest row whatever the source', () => {
    const lab = (value: number, source: string, createdAt: string) => ({ ...empty(), labValues: [createLabValue({ id: `l-${++n}`, metricName: 'ferritin', value, unit: 'µg/L', recordedAt: DAY, createdAt, source: source as never })] });
    for (const source of ['health_records', 'apple_health']) {
      const merged = mergeFiles(lab(50, 'manual', at('11:00')), lab(60, source, at('19:00')), ctx);
      expect(merged.labValues.filter(isActive).map((r) => r.value)).toEqual([60]);
      expect((findActiveInSlot({ ...merged, labValues: merged.labValues.map((r) => ({ ...r, status: 'active' })) }, 'lab', 'ferritin', DAY) as { value: number }).value).toBe(60);
    }
  });

  it('the day is the row\'s own stored day', () => {
    expect(both(weigh(empty(), 82, at('11:00')), scale(empty(), 85, '2026-12-21T00:05:00+13:00', at('23:00')))).toEqual([85, 82]);
    expect(both(weigh(empty(), 82, at('11:00')), scale(empty(), 85, '2026-12-20T23:55:00+13:00', at('23:00')))).toEqual([82]);
  });
});

describe('every writer reads a day as the merge keeps it', () => {
  // A file two devices left with two active rows on one day: typed first, the readings written later.
  const typed = [row('systolic_bp', 130, 'manual', at('07:00')), row('diastolic_bp', 85, 'manual', at('07:00'))];
  const read = [row('systolic_bp', 170, 'apple_health', at('19:00'), at('19:00')), row('diastolic_bp', 110, 'apple_health', at('19:00'), at('19:00'))];

  it.each([['typed first', [...typed, ...read]], ['readings first', [...read, ...typed]]])('%s in the file', (_name, rows) => {
    const file = of(...rows);
    const kept = mergeFiles(file, file, ctx).measurements.filter(isActive).map((r) => r.id).sort();
    expect(kept).toEqual(typed.map((r) => r.id).sort());
    expect(typed.map((r) => findActiveInSlot(file, 'measurement', r.metricType, DAY)?.id)).toEqual(typed.map((r) => r.id)); // record-edits
    expect(typed.map((r) => slotIndex(file).get(slotKey('measurement', r.metricType, DAY))?.id)).toEqual(typed.map((r) => r.id)); // record-edits-bulk
    expect(pressureHistory(file, []).rows.find((r) => r.status === 'active')?.value).toBe('130/85'); // record-pressure-history
    const alone = of(...rows.filter((r) => r.metricType === 'systolic_bp'));
    expect(pressureAppendFault(alone, 'diastolic_bp', 140, DAY)).toMatchObject({ ok: false, reason: 'out-of-range' }); // pressure-halves: 140 against 130, not 170
    expect(importDeviceSamples(file, [['systolic_bp', 150], ['diastolic_bp', 98]].map(([metricType, value]) => ({ externalId: `x-${metricType}`, metricType: metricType as string, value: value as number, measuredAt: at('20:00'), pairId: 'x' })), { now: at('20:05'), source: 'apple_health' }).skipped.held).toBe(2); // device-import
  });

  it('after a merge the plan\'s readers show the same rows', () => {
    const file = mergeFiles(of(...typed, row('weight', 82, 'manual', at('07:00'))), of(...read, row('weight', 85, 'apple_health', at('19:00'), at('19:00'))), ctx);
    expect([...activeBySlot(file.measurements).values()].map((r) => r.value).sort((a, b) => b - a)).toEqual([130, 85, 82]);
    expect(latestActivePerMetric(file.measurements).map((r) => r.value).sort((a, b) => b - a)).toEqual([130, 85, 82]);
    expect(currentPressure(file.measurements)).toMatchObject({ sys: { value: 130 }, dia: { value: 85 } });
    expect(dayReadings(file.measurements).get('weight')).toHaveLength(1);
  });
});

describe('the maintainer\'s histories', () => {
  it('122/72 corrected to 124 in one browser, 135/85 typed in another, 150/98 imported: 124/72 in every order', () => {
    const files = [fix(pressure(empty(), 122, 72, at('11:00')), 'systolic_bp', 124, at('13:00')), pressure(empty(), 135, 85, at('12:00')), cuff(empty(), 150, 98, at('19:00'), at('19:05'))];
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) expect(values(mergeFiles(files[c], mergeFiles(files[b], files[a], ctx), ctx))).toEqual([124, 72]);
  });

  it.each([['imported', cuff(empty(), 145, 95, at('07:00'), at('07:05'))], ['typed', pressure(empty(), 145, 95, at('07:05'))]])('%s 145/95 corrected to 130, a phone imports a newer 150/98: 130/95', (_name, first) => {
    const corrected = fix(first, 'systolic_bp', 130, at('11:00'));
    expect(both(corrected, cuff(first, 150, 98, at('19:00'), at('19:05')))).toEqual([130, 95]);
    expect(both(corrected, cuff(empty(), 150, 98, at('19:00'), at('19:05')))).toEqual([130, 95]);
  });
});

describe('records that exist today', () => {
  it('a record all devices have merged keeps every row and every shown value, and its history reads as before', () => {
    // Made as the app before these rules did: a typed value a later reading took over, a one-number correction, a mixed day.
    const web = pressure(weigh(empty(), 82, at('11:00')), 122, 72, at('11:00'));
    const corrected = oldCorrect(web, half(web, 'systolic_bp'), 124, at('13:00'));
    const record = oldMerge(corrected, cuff(scale(empty(), 85, at('19:00')), 123, 73, at('12:00')));
    expect(values(record)).toEqual([124, 85, 73]);
    for (const again of [mergeFiles(record, record, ctx), mergeFiles(corrected, record, ctx), mergeFiles(record, corrected, ctx)]) expect(again.measurements).toEqual(record.measurements);
    for (const r of record.measurements.filter(isActive)) expect(findActiveInSlot(record, 'measurement', r.metricType, DAY)?.id).toBe(r.id);
    expect(pressureHistory(record, []).rows.map((r) => `${r.value} ${r.status}`)).toEqual(['124/73 active', '123/73 entered-in-error', '122/72 entered-in-error']);
  });
});

describe('limits', () => {
  it('beside an app from before the rule: two Google Drive copies joined by each app leave the day empty', () => {
    const [typed, reading] = [weigh(empty(), 82, at('11:00')), scale(empty(), 85, at('19:00'))];
    expect(values(mergeFiles(mergeFiles(typed, reading, ctx), oldMerge(typed, reading), ctx))).toEqual([]);
    expect(values(mergeFiles(mergeFiles(typed, reading, ctx), mergeFiles(reading, typed, ctx), ctx))).toEqual([82]);
  });

  it('an app from before the rule that joins first keeps the reading', () => {
    const [typed, reading] = [weigh(empty(), 82, at('11:00')), scale(empty(), 85, at('19:00'))];
    expect(both(typed, oldMerge(typed, reading))).toEqual([85]);
  });

  it('the typed value removed after its reading gave way: the day is empty, that reading is not imported again, a new one is', () => {
    const merged = mergeFiles(scale(empty(), 85, at('19:00'), at('19:05'), 'hk-gone'), weigh(empty(), 82, at('11:00')), ctx);
    const gone = remove(merged, at('20:00'), half(merged, 'weight'));
    expect(values(scale(gone, 85, at('19:00'), at('21:00'), 'hk-gone'))).toEqual([]);
    expect(values(scale(gone, 86, at('20:30'), at('21:00')))).toEqual([86]);
  });

  it('a typed value removed before the two meet does not count', () => {
    const typed = weigh(empty(), 82, at('11:00'));
    expect(both(remove(typed, at('12:00'), half(typed, 'weight')), scale(empty(), 85, at('19:00')))).toEqual([85]);
  });

  it('a day saved before US-02 AC16 with the top number alone, then an imported pair: 130 beside the pair\'s 98', () => {
    const lone = of(row('systolic_bp', 130, 'manual', at('08:00')));
    expect(both(lone, cuff(empty(), 150, 98, at('07:00'), at('19:05')))).toEqual([130, 98]);
    expect(values(cuff(lone, 150, 98, at('07:00'), at('19:05')))).toEqual([130]); // a phone that read it first takes neither half
  });

  it('one number corrected by an older app, then a new imported pair: 130 beside the pair\'s 98', () => {
    const first = cuff(empty(), 145, 95, at('07:00'), at('07:05'));
    expect(both(oldCorrect(first, half(first, 'systolic_bp'), 130, at('11:00')), cuff(first, 150, 98, at('19:00'), at('19:05')))).toEqual([130, 98]);
  });
});

// Mulberry32: the same runs every time.
const random = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ORDERS = (function all(rest: number[]): number[][] { return rest.length ? rest.flatMap((x) => all(rest.filter((y) => y !== x)).map((more) => [x, ...more])) : [[]]; })([0, 1, 2, 3]);

/** Two browsers and two iPhones edit one day apart, with the app's own edit functions, then sync in some order. */
function story(seed: number, oldDevice?: number) {
  const roll = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(roll() * list.length)];
  const made = new Map<string, Row>(), reading = new Map<string, string>(), removed = new Set<string>();
  const metric = pick(['weight', 'pressure'] as const);
  let files = [0, 1, 2, 3].map(empty);
  for (let step = 0; step < 4 + Math.floor(roll() * 5); step++) {
    const device = Math.floor(roll() * 4), now = new Date(Date.parse(at('08:00', '2026-12-21')) + step * 600_000 + Math.floor(roll() * 500_000)).toISOString();
    const file = files[device], on = file.measurements.filter(isActive), v = 100 + step, chance = roll();
    let next = file, whole = true;
    if (device > 1 && chance < 0.45) next = metric === 'weight' ? scale(file, v, at(`${10 + Math.floor(roll() * 10)}:00`), now) : cuff(file, v + 40, v - 30, at(`${10 + Math.floor(roll() * 10)}:00`), now);
    else if (chance < 0.9 && !on.length) next = metric === 'weight' ? weigh(file, v, now) : pressure(file, v + 40, v - 30, now);
    else if (chance < 0.9) {
      const old = pick(on);
      whole = false;
      next = device === oldDevice ? oldCorrect(file, old, old.value + 1, now) : ok(correctValue(file, { id: old.id, newValue: old.value + 1, now }));
    } else if (on.length) { next = remove(file, now, ...on); on.forEach((r) => removed.add(r.id)); }
    for (const r of next.measurements) if (!made.has(r.id)) { made.set(r.id, r); reading.set(r.id, whole ? `step-${step}` : reading.get(r.correctsId!)!); }
    files[device] = next;
    if (step === 0 && roll() < 0.5) files = files.map(() => next); // some days begin on every device
  }
  const corrected = new Set([...made.values()].map((r) => r.correctsId));
  const standing = [...made.values()].filter((r) => r.source !== 'apple_health' && !corrected.has(r.id) && !removed.has(r.id));
  const end = (order: number[]) => {
    const devices = [...files];
    let cloud = empty();
    for (let round = 0; round < 3; round++) for (const i of order) cloud = devices[i] = (i === oldDevice ? oldMerge : mergeFiles)(devices[i], cloud, ctx);
    for (const file of devices) expect(file.measurements, `seed ${seed}: devices differ`).toEqual(cloud.measurements);
    expect(cloud.measurements.map((r) => r.id).sort(), `seed ${seed}: a row is lost`).toEqual([...made.keys()].sort());
    return cloud.measurements.filter(isActive);
  };
  return { end, standing, removed, made, reading };
}

describe('random days, every order of four devices', () => {
  it('one result in every order, no typed value lost, never numbers of two readings, no day emptied', () => {
    let held = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const { end, standing, removed, made, reading } = story(seed);
      const shown = ORDERS.map(end);
      for (const rows of shown) expect(rows.map((r) => r.id), `seed ${seed}: the order decides`).toEqual(shown[0].map((r) => r.id));
      const rows = shown[0];
      if (standing.length) expect(rows.filter((r) => r.source === 'apple_health'), `seed ${seed}: a typed value is lost`).toEqual([]);
      if (standing.length && [...made.values()].some((r) => r.source === 'apple_health')) held++;
      expect(new Set(rows.map((r) => reading.get(r.id))).size, `seed ${seed}: numbers of two readings`).toBeLessThanOrEqual(1);
      if (!removed.size && made.size) expect(rows.length, `seed ${seed}: an empty day`).toBeGreaterThan(0);
    }
    expect(held).toBeGreaterThan(100); // typed and imported really met
  });

  it('with one app from before the rules, in one cloud file: no row lost, all devices agree, no day emptied unless something was removed', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const { end, removed, made } = story(seed, seed % 4);
      for (const order of ORDERS) {
        const rows = end(order);
        if (!removed.size && made.size) expect(rows.length, `seed ${seed}: an empty day`).toBeGreaterThan(0);
        expect(new Set(rows.map((r) => r.metricType)).size, `seed ${seed}: two values on one day`).toBe(rows.length);
      }
    }
  });
});
