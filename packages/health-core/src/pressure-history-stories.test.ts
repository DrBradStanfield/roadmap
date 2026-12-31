/**
 * US-03 AC13: every small story of one day, told with two values for each number so that numbers repeat all the time.
 * The history is judged against what was done: each saved pair has its line, no other pair is shown, one line for one save.
 */
import { describe, expect, it } from 'vitest';
import { isActive } from './blood-tests';
import { importDeviceSamples } from './device-import';
import { mergeFiles } from './merge';
import { correctValue } from './record-edits';
import { appendPressurePair } from './record-edits-pressure';
import { pressureHistory } from './record-pressure-history';
import { removeValues } from './record-remove';
import { createEmptyFile, type FileMeasurement, type RoadmapFile } from './roadmap-file';

type Pair = readonly [number, number];
type Save = { pair: string; correction: boolean; rows: Set<string> };
type Story = { files: RoadmapFile[]; saves: Save[]; time: number; told: string };

const DAY = '2026-12-20';
const START = Date.parse('2026-12-21T06:00:00Z');
const HOUR = 3_600_000;
const PAIRS: Pair[] = [[120, 76], [120, 80], [124, 76], [124, 80]];
const ctx = { deviceId: 'x', now: '2026-12-27T00:00:00.000Z' };
const iso = (time: number) => new Date(time).toISOString();
const empty = () => createEmptyFile({ deviceId: 'web', now: '2026-12-01T00:00:00.000Z' });
const ok = (result: { ok: boolean; file?: RoadmapFile }) => { if (!result.ok) throw new Error(JSON.stringify(result)); return result.file!; };
const held = (file: RoadmapFile, metric: string) => file.measurements.find((r) => r.metricType === metric && isActive(r));
const type = (file: RoadmapFile, [systolic, diastolic]: Pair, time: number) => ok(appendPressurePair(file, { systolic, diastolic, recordedAt: DAY, latestDay: DAY, now: iso(time) }));
const take = (file: RoadmapFile, readings: readonly Pair[], time: number) => importDeviceSamples(file, readings.flatMap((pair, i) => ['systolic_bp', 'diastolic_bp']
  .map((metricType, half) => ({ externalId: `${metricType}-${time}-${i}`, metricType, value: pair[half], measuredAt: `${DAY}T0${i + 1}:00:00.000Z`, pairId: `${time}-${i}` }))), { now: iso(time), source: 'apple_health' }).file;
const fix = (file: RoadmapFile, metric: string, newValue: number, time: number) => ok(correctValue(file, { id: held(file, metric)!.id, newValue, now: iso(time) }));
const other = (row: FileMeasurement) => PAIRS.flat().find((value) => Math.abs(value - row.value) === 4)!;
const lines = (file: RoadmapFile) => pressureHistory(file, []).rows.map((r) => `${r.value}${r.correction ? ' corrected' : ''}${r.status === 'active' ? ' now' : ''}`);

const ACTS: Array<[string, (file: RoadmapFile, time: number) => RoadmapFile | null]> = [
  ...PAIRS.map((pair): [string, (file: RoadmapFile, time: number) => RoadmapFile | null] => [pair.join('/'), (file, time) => (held(file, 'systolic_bp') ? null : type(file, pair, time))]),
  ...[['systolic_bp'], ['diastolic_bp'], ['systolic_bp', 'diastolic_bp']].map((metrics): [string, (file: RoadmapFile, time: number) => RoadmapFile | null] => [`correct ${metrics.join(' and ')}`,
    (file, time) => (held(file, 'systolic_bp') ? metrics.reduce((next, metric, i) => fix(next, metric, other(held(next, metric)!), time + i), file) : null)]),
  ['remove', (file, time) => (held(file, 'systolic_bp') ? ok(removeValues(file, file.measurements.filter(isActive).map((r) => r.id), iso(time))) : null)],
];

function tell(depth: number, behind: number, each: (story: Story) => void) {
  const go = (story: Story, left: number) => {
    if (story.files.every((file) => file.measurements.length)) each(story);
    if (!left) return;
    for (const [name, act] of ACTS) for (const device of [0, 1]) {
      const before = story.files[device];
      const time = story.time + HOUR;
      const after = act(before, time - device * behind);
      if (!after) continue;
      const known = new Set(before.measurements.map((r) => r.id));
      const rows = after.measurements.filter((r) => !known.has(r.id));
      const saves = rows.length ? [...story.saves, { pair: `${held(after, 'systolic_bp')!.value}/${held(after, 'diastolic_bp')!.value}`, correction: rows.some((r) => !!r.correctsId), rows: new Set(rows.map((r) => r.id)) }] : story.saves;
      go({ files: story.files.map((file, i) => (i === device ? after : file)), saves, time, told: `${story.told}; ${device ? 'B' : 'A'} ${name}` }, left - 1);
    }
  };
  go({ files: [empty(), empty()], saves: [], time: START, told: '' }, depth);
}

const done = (saves: Save[], file: RoadmapFile) => {
  const now = saves.find((save) => save.rows.has(held(file, 'systolic_bp')?.id ?? ''));
  // A pair saved again right after itself is one line, unless it is the day's.
  const kept = saves.reduce<Save[]>((all, save) => (all.at(-1)?.pair === save.pair && save !== now ? all : [...all, save]), []);
  return [...(now ? [now] : []), ...kept.filter((save) => save !== now).reverse()].map((save) => `${save.pair}${save.correction ? ' corrected' : ''}${save === now ? ' now' : ''}`);
};

describe('every story of up to four acts on two devices', () => {
  it('clocks right: the lines are exactly what was saved, newest first', () => {
    let stories = 0;
    tell(4, 0, ({ files: [a, b], saves, told }) => {
      stories++;
      for (const file of [mergeFiles(a, b, ctx), mergeFiles(b, a, ctx)]) expect(lines(file), told).toEqual(done(saves, file));
    });
    expect(stories).toBeGreaterThan(2_000);
  });

  it('one clock 90 minutes behind: every saved pair has a line, and no other pair is shown', () => {
    tell(4, 1.5 * HOUR + 30_000, ({ files: [a, b], saves, told }) => {
      const pairs = new Set(lines(mergeFiles(a, b, ctx)).map((line) => line.split(' ')[0]));
      expect([...pairs].sort(), told).toEqual([...new Set(saves.map((save) => save.pair))].sort());
    });
  });
});

describe('imports of one to three readings', () => {
  const IMPORTS = PAIRS.flatMap((a) => [[a], ...PAIRS.flatMap((b) => [[a, b], ...PAIRS.map((c) => [a, b, c])])]);
  // The same reading twice in a row is one line, unless the second is the day's.
  const readings = (list: readonly Pair[], day: boolean) => list.map((pair, i) => ({ line: `${pair.join('/')}${i ? ' corrected' : ''}`, kept: !i || pair !== list[i - 1] || (day && i === list.length - 1) }))
    .filter(({ kept }) => kept).map(({ line }, i, all) => (day && i === all.length - 1 ? `${line} now` : line)).reverse();

  it('neighbours may share the top, the bottom or both: each reading keeps its line', () => {
    for (const list of IMPORTS) {
      expect(lines(take(empty(), list, START)), list.join(' ')).toEqual(readings(list, true));
      for (const gap of [1, 4_000, HOUR]) expect(lines(mergeFiles(take(empty(), list, START), type(empty(), [110, 70], START + gap), ctx)), `${list.join(' ')}, typed ${gap} ms later`).toEqual(['110/70 now', ...readings(list, false)]);
    }
  });

  it('right after a correction on another device', () => {
    const corrected = fix(type(empty(), [145, 95], START), 'systolic_bp', 130, START + HOUR);
    for (const list of IMPORTS) {
      expect(lines(mergeFiles(corrected, take(empty(), list, START + HOUR + 2_000), ctx)), list.join(' ')).toEqual(['130/95 corrected now', ...readings(list, false), '145/95']);
    }
  });

  it('corrected within seconds: every reading keeps its line beside the correction', () => {
    for (const list of IMPORTS) for (const gap of [1, 2_000]) {
      const file = fix(take(empty(), list, START), 'systolic_bp', 130, START + gap);
      expect(lines(file), `${list.join(' ')}, corrected ${gap} ms later`).toEqual([`130/${list.at(-1)![1]} corrected now`, ...readings(list, false)]);
    }
  });

  it('a reading that replaces a number saved again within seconds keeps its own line', () => {
    const file = fix(type(empty(), [145, 95], START), 'systolic_bp', 130, START + HOUR);
    const old = held(file, 'diastolic_bp')!;
    const measurements = [...file.measurements.map((r) => (r === old ? { ...r, status: 'entered-in-error' as const } : r)),
      { ...old, id: 'reading', value: 90, source: 'apple_health' as const, correctsId: old.id, createdAt: iso(START + HOUR + 2_000) }];
    expect(lines({ ...file, measurements })).toEqual(['130/90 corrected now', '130/95 corrected', '145/95']);
  });
});

describe('a reading corrected twice and removed on another device', () => {
  it('leaves the day\'s pair on one line, and every other save has its own', () => {
    const one = type(empty(), [124, 62], START);
    const two = fix(fix(type(empty(), [126, 63], START + HOUR), 'systolic_bp', 128, START + 2 * HOUR), 'systolic_bp', 130, START + 3 * HOUR);
    const removed = ok(removeValues(two, two.measurements.filter(isActive).map((r) => r.id), iso(START + 4 * HOUR)));
    for (const file of [mergeFiles(one, removed, ctx), mergeFiles(removed, one, ctx)]) expect(lines(file)).toEqual(['124/62 now', '130/63 corrected', '128/63 corrected', '126/63']);
  });
});

describe('time stamps in another form', () => {
  const FORMS = [(at: string) => at.replace('.000Z', 'Z'), (at: string) => iso(Date.parse(at) + 13 * HOUR).replace('Z', '+13:00'), (at: string) => at];

  it('no milliseconds, or an offset: the same lines', () => {
    tell(2, 0, ({ files: [a, b], told }) => {
      const file = mergeFiles(a, b, ctx);
      for (const shift of [0, 1, 2]) expect(lines({ ...file, measurements: file.measurements.map((r, i) => ({ ...r, createdAt: FORMS[(i + shift) % 3](r.createdAt) })) }), told).toEqual(lines(file));
    });
  });

  it('a stamp that cannot be read never joins another row', () => {
    const file = type(empty(), [120, 80], START);
    const measurements = file.measurements.map((r) => ({ ...r, status: 'entered-in-error' as const, createdAt: 'not a time' }));
    expect(lines({ ...file, measurements }).sort()).toEqual(['120/–', '–/80']);
  });
});
