/**
 * US-03 AC13: correcting one number of a blood pressure saves both again, with one time stamp. The merge keeps the
 * newest row of each number, so the pair wins or loses whole and no day shows numbers from two readings.
 */
import { describe, expect, it } from 'vitest';
import { isActive } from './blood-tests';
import { deviceWrites } from './device-export';
import { importDeviceSamples } from './device-import';
import { buildErasedFile } from './erase';
import { mergeFiles } from './merge';
import { correctValueTool } from './mcp-tools';
import { correctValue } from './record-edits';
import { bulkAppendValues } from './record-edits-bulk';
import { appendPressurePair } from './record-edits-pressure';
import { pressureHistory } from './record-pressure-history';
import { removeValues } from './record-remove';
import { createEmptyFile, createMeasurement, type FileMeasurement, type RoadmapFile } from './roadmap-file';

const DAY = '2026-12-20';
const at = (time: string) => `${DAY}T${time.length === 5 ? `${time}:00` : time}${time.includes('.') ? '' : '.000'}Z`;
const ctx = { deviceId: 'phone', now: '2026-12-27T12:00:00.000Z' };
const empty = () => createEmptyFile({ deviceId: 'web', now: '2026-12-01T00:00:00.000Z' });
const ok = (result: { ok: boolean; file?: RoadmapFile }) => { if (!result.ok) throw new Error(JSON.stringify(result)); return result.file!; };
const typed = (systolic: number, diastolic: number, time = '11:00', file = empty()) => ok(appendPressurePair(file, { systolic, diastolic, recordedAt: DAY, latestDay: DAY, now: at(time) }));
let n = 0;
const imported = (systolic: number, diastolic: number, time = '19:00', file = empty()) => {
  const pairId = `p-${++n}`;
  const sample = (metricType: string, value: number) => ({ externalId: `hk-${++n}`, metricType, value, measuredAt: at(time), pairId });
  return importDeviceSamples(file, [sample('systolic_bp', systolic), sample('diastolic_bp', diastolic)], { now: at(time), source: 'apple_health' }).file;
};
const half = (file: RoadmapFile, metric: string) => file.measurements.find((r) => r.metricType === metric && isActive(r))!;
const fix = (file: RoadmapFile, metric: string, newValue: number, time: string) => ok(correctValue(file, { id: half(file, metric).id, newValue, now: at(time) }));
const shown = (file: RoadmapFile) => ['systolic_bp', 'diastolic_bp'].map((metric) => file.measurements.filter((r) => r.metricType === metric && isActive(r)).map((r) => r.value).join('+')).join('/');
const both = (a: RoadmapFile, b: RoadmapFile) => [shown(mergeFiles(a, b, ctx)), shown(mergeFiles(b, a, ctx))];
const lines = (file: RoadmapFile) => pressureHistory(file, []).rows.map((r) => `${r.value} ${r.status}`);

describe('correcting one number saves both', () => {
  it.each([['typed', typed(145, 95, '07:00')], ['imported', imported(145, 95, '07:00')]])('%s: two new rows with one stamp, each naming the row it takes over', (_name, file) => {
    for (const [metric, value, want] of [['systolic_bp', 130, '130/95'], ['diastolic_bp', 85, '145/85']] as const) {
      const fixed = fix(file, metric, value, '11:00');
      expect(shown(fixed)).toBe(want);
      expect(fixed.measurements).toHaveLength(4);
      for (const m of ['systolic_bp', 'diastolic_bp']) {
        expect(half(fixed, m)).toMatchObject({ createdAt: at('11:00'), source: 'manual_correction', correctsId: half(file, m).id, externalId: null, recordedAt: half(file, m).recordedAt });
      }
      expect(fixed.measurements.slice(0, 2)).toEqual(file.measurements.map((r) => ({ ...r, status: 'entered-in-error' })));
    }
  });

  it('the maintainer\'s example: 122/72 corrected to 124 on one device, 135/85 typed on another', () => {
    expect(both(fix(typed(122, 72), 'systolic_bp', 124, '13:00'), typed(135, 85, '12:00'))).toEqual(['124/72', '124/72']);
    expect(both(fix(typed(122, 72), 'systolic_bp', 124, '13:00'), typed(135, 85, '14:00'))).toEqual(['135/85', '135/85']);
    expect(both(fix(typed(150, 95), 'diastolic_bp', 105, '13:00'), typed(104, 62, '14:00'))).toEqual(['104/62', '104/62']);
  });

  it('an import corrected in the same millisecond is one pair with one stamp', () => {
    const file = imported(150, 98, '19:00');
    const fixed = fix(file, 'systolic_bp', 145, '19:00');
    expect(fixed.measurements.filter(isActive).map((r) => [r.value, r.createdAt]).sort()).toEqual([[145, at('19:00')], [98, at('19:00')]]);
    expect(both(fixed, typed(120, 80, '18:00'))).toEqual(['145/98', '145/98']);
    expect(both(fixed, typed(120, 80, '20:00'))).toEqual(['120/80', '120/80']);
  });

  it('keeps a limit printed on the unchanged number', () => {
    const file = typed(145, 95, '07:00');
    file.measurements[1] = { ...file.measurements[1], comparator: '<' };
    expect(half(fix(file, 'systolic_bp', 130, '11:00'), 'diastolic_bp')).toMatchObject({ value: 95, comparator: '<' });
  });

  it('a lone number, an unreadable partner and another day are left alone', () => {
    const lone = { ...empty(), measurements: [createMeasurement({ id: 's', metricType: 'systolic_bp', value: 120, recordedAt: DAY, createdAt: at('07:00') })] };
    expect(fix(lone, 'systolic_bp', 125, '11:00').measurements).toHaveLength(2);
    const broken = typed(145, 95, '07:00');
    broken.measurements[1] = { ...broken.measurements[1], value: '95' as never };
    expect(fix(broken, 'systolic_bp', 130, '11:00').measurements[1]).toEqual(broken.measurements[1]);
    const other = ok(appendPressurePair(typed(145, 95, '07:00'), { systolic: 120, diastolic: 80, recordedAt: '2026-12-19', latestDay: DAY, now: at('07:00') }));
    expect(fix(other, 'systolic_bp', 130, '11:00').measurements.filter((r) => r.recordedAt.startsWith('2026-12-19'))).toEqual(other.measurements.slice(2));
  });

  it('a hand-edited partner with no status is saved again as an active row', () => {
    const file = typed(145, 95, '07:00');
    const { status: _none, ...bare } = file.measurements[1];
    const fixed = fix({ ...file, measurements: [file.measurements[0], bare as FileMeasurement] }, 'systolic_bp', 130, '11:00');
    expect(fixed.measurements.filter((r) => r.metricType === 'diastolic_bp').map((r) => r.status)).toEqual(['entered-in-error', 'active']);
  });

  it('a report that replaces one number saves both, and one that replaces both adds nothing more', () => {
    const file = typed(145, 95, '07:00');
    const [sys, dia] = file.measurements;
    const row = (old: FileMeasurement, value: number) => ({ kind: 'measurement' as const, metricType: old.metricType, value, recordedAt: DAY, source: 'lab_import' as const, correctsId: old.id });
    const one = bulkAppendValues(file, [row(sys, 130)], at('11:00'));
    expect([shown(one.file), one.saved.length, half(one.file, 'diastolic_bp').createdAt]).toEqual(['130/95', 1, at('11:00')]);
    const two = bulkAppendValues(file, [row(sys, 130), row(dia, 85)], at('11:00'));
    expect([shown(two.file), two.file.measurements.length]).toEqual(['130/85', 4]);
  });
});

describe('a correction that names the row a number had before', () => {
  it('follows it, however often it was saved again', () => {
    const file = typed(145, 95, '07:00');
    const dia = file.measurements[1].id;
    const twice = fix(fix(file, 'systolic_bp', 140, '11:00'), 'systolic_bp', 130, '12:00');
    const result = correctValue(twice, { id: dia, newValue: 85, expectedValue: 95, now: at('13:00') });
    expect(shown(ok(result))).toBe('130/85');
    expect(result.ok && result.row.correctsId).toBe(half(twice, 'diastolic_bp').id);
  });

  it('the connector names the row it really corrected', () => {
    const file = typed(145, 95, '07:00');
    const again = fix(file, 'systolic_bp', 130, '11:00');
    const answer = correctValueTool(again, { id: file.measurements[1].id, newValue: 85, expectedValue: 95 }, at('12:00'));
    expect(answer).toMatchObject({ status: 'ok', data: { correctsId: half(again, 'diastolic_bp').id, value: 85 } });
  });

  it('follows it on a device whose clock is behind the one that wrote the pair', () => {
    const file = typed(145, 95, '12:00');
    const [sys, dia] = file.measurements;
    for (const now of [at('11:55'), at('12:00')]) {
      const one = ok(correctValue(file, { id: sys.id, newValue: 130, now }));
      expect(shown(ok(correctValue(one, { id: dia.id, newValue: 85, now })))).toBe('130/85');
    }
  });

  it('is refused once the number itself was corrected, removed or replaced by a new reading', () => {
    const file = typed(145, 95, '07:00');
    const dia = file.measurements[1].id;
    const correct = (record: RoadmapFile, id = dia) => correctValue(record, { id, newValue: 85, now: at('20:00') });
    expect(correct(fix(file, 'diastolic_bp', 90, '11:00'))).toMatchObject({ ok: false, reason: 'not-active' });
    const again = fix(file, 'systolic_bp', 130, '11:00');
    expect(correct(ok(removeValues(again, again.measurements.filter(isActive).map((r) => r.id), at('12:00'))))).toMatchObject({ ok: false, reason: 'not-active' });
    const first = imported(145, 95, '07:00');
    expect(correct(imported(150, 95, '19:00', first), first.measurements[1].id)).toMatchObject({ ok: false, reason: 'not-active' });
    // The limit "< 95" corrected to exactly 95 is another value.
    const limit = { ...file, measurements: [file.measurements[0], { ...file.measurements[1], comparator: '<' as const }] };
    expect(correct(fix(limit, 'diastolic_bp', 95, '11:00'))).toMatchObject({ ok: false, reason: 'not-active' });
  });

  it('links that go round in a hand-edited file end', () => {
    const [sys, dia] = typed(145, 95, '07:00').measurements;
    const loop = { ...empty(), measurements: [sys, { ...dia, status: 'entered-in-error' as const, source: 'manual_correction' as const, correctsId: 'b' },
      { ...dia, id: 'b', status: 'entered-in-error' as const, source: 'manual_correction' as const, correctsId: dia.id }] };
    expect(correctValue(loop, { id: dia.id, newValue: 85, now: at('11:00') })).toMatchObject({ ok: false, reason: 'not-active' });
  });
});

describe('the history shows what the person did', () => {
  const start = () => typed(145, 95, '07:00');
  const correctBoth = (first: string, second: string) => {
    const file = start();
    const [sys, dia] = file.measurements;
    const one = ok(correctValue(file, { id: sys.id, newValue: 130, now: at(first) }));
    return ok(correctValue(one, { id: dia.id, newValue: 85, now: at(second) }));
  };

  it.each([['the iPhone, one stamp', '11:00:00', '11:00:00'], ['the website, a moment apart', '11:00:00', '11:00:00.030']])('both numbers corrected in one save is one line: %s', (_name, first, second) => {
    const file = correctBoth(first, second);
    expect(lines(file)).toEqual(['130/85 active', '145/95 entered-in-error']);
    expect(new Set(file.measurements.filter(isActive).map((r) => r.createdAt)).size).toBe(1);
  });

  it('one number corrected, then the other later: a line for each', () => {
    expect(lines(correctBoth('11:00', '12:00'))).toEqual(['130/85 active', '130/95 entered-in-error', '145/95 entered-in-error']);
  });

  const marks = (file: RoadmapFile) => pressureHistory(file, []).rows.map((r) => `${r.value} ${r.status}${r.correction ? ', a correction' : ''}`);

  it.each([['one stamp', '06:55:00', '06:55:00'], ['a moment apart', '06:55:00', '06:55:00.030'], ['two seconds behind', '06:59:58', '06:59:58.030']])('on a device whose clock is behind, both numbers corrected in one save is one line and the first reading stays: %s', (_name, first, second) => {
    expect(marks(correctBoth(first, second))).toEqual(['130/85 active, a correction', '145/95 entered-in-error']);
  });

  it.each([['two seconds behind', '06:59:58', '06:59:58.030'], ['five minutes behind', '06:55:00', '06:55:00.030']])('a first entry the website stamped a moment apart stays one line: %s', (_name, first, second) => {
    const file = start();
    file.measurements[1] = { ...file.measurements[1], createdAt: new Date(Date.parse(file.measurements[1].createdAt) + 1).toISOString() };
    expect(marks(fix(fix(file, 'systolic_bp', 130, first), 'diastolic_bp', 85, second))).toEqual(['130/85 active, a correction', '145/95 entered-in-error']);
  });

  it('a later correction on a device an hour behind keeps the line of the correction before it', () => {
    expect(marks(correctBoth('07:10:00', '06:40:00'))).toEqual(['130/85 active, a correction', '130/95 entered-in-error, a correction', '145/95 entered-in-error']);
  });

  it.each([['one stamp', 0], ['a moment apart', 1]])('two devices with slow clocks correct the same entry: every line is a pair somebody saved (entry with %s)', (_name, gap) => {
    for (let i = 0; i < 16; i++) { // the ids decide the order of rows with one place
      const file = start();
      const dia = file.measurements[1];
      file.measurements[1] = { ...dia, createdAt: new Date(Date.parse(dia.createdAt) + gap).toISOString() };
      const one = fix(fix(file, 'systolic_bp', 130, '06:10:00'), 'diastolic_bp', 85, '06:10:00.030');
      const two = fix(fix(file, 'systolic_bp', 128, '06:30:00'), 'diastolic_bp', 82, '06:30:00.030');
      expect(marks(mergeFiles(one, two, ctx))).toEqual(['128/82 active, a correction', '130/85 entered-in-error, a correction', '145/95 entered-in-error']);
    }
  });

  it('one number corrected by each of two older apps with slow clocks is two lines, never one save', () => {
    for (let i = 0; i < 16; i++) {
      const file = start();
      const [sys, dia] = file.measurements;
      const later = (row: FileMeasurement, value: number, time: string): FileMeasurement => ({ ...row, id: crypto.randomUUID(), value, createdAt: at(time), source: 'manual_correction', correctsId: row.id });
      const measurements = [...file.measurements.map((row) => ({ ...row, status: 'entered-in-error' as const })), later(sys, 130, '06:30:00'), later(dia, 85, '06:10:00')];
      expect(marks({ ...file, measurements })).toEqual(['130/85 active, a correction', '145/85 entered-in-error, a correction', '145/95 entered-in-error']);
    }
  });

  it('several readings of one day in one import stay together beside a pair typed elsewhere seconds later', () => {
    const readings = [[150, 98, '07:00'], [148, 96, '07:01'], [146, 94, '07:02']] as const;
    const samples = readings.flatMap(([systolic, diastolic, time]) => ([['systolic_bp', systolic], ['diastolic_bp', diastolic]] as const)
      .map(([metricType, value]) => ({ externalId: `${metricType}-${time}`, metricType, value, measuredAt: at(time), pairId: time })));
    const phone = importDeviceSamples(empty(), samples, { now: at('19:00:00'), source: 'apple_health' }).file;
    expect(lines(mergeFiles(phone, typed(120, 80, '19:00:04'), ctx))).toEqual(['120/80 active', '146/94 entered-in-error', '148/96 entered-in-error', '150/98 entered-in-error']);
  });

  it('a correction within seconds of the first entry never marks that entry as a correction', () => {
    for (let i = 0; i < 16; i++) { // the ids decide the order of rows with one stamp
      expect(marks(fix(start(), 'systolic_bp', 130, '07:00:02'))).toEqual(['130/95 active, a correction', '145/95 entered-in-error']);
      expect(marks(correctBoth('07:00:02', '07:00:02.030'))).toEqual(['130/85 active, a correction', '145/95 entered-in-error']);
    }
  });

  it('a limit corrected to its own number is a change: the next correction within seconds keeps its line', () => {
    for (let i = 0; i < 16; i++) {
      const file = start();
      file.measurements[1] = { ...file.measurements[1], comparator: '<' };
      const both = fix(fix(file, 'systolic_bp', 130, '11:00:00'), 'diastolic_bp', 95, '11:00:00.030');
      expect(lines(fix(both, 'diastolic_bp', 90, '11:00:03'))).toEqual(['130/90 active', '130/95 entered-in-error', '145/< 95 entered-in-error']);
    }
  });

  it('two saves within seconds are two lines, also after both numbers were corrected in one save', () => {
    for (let i = 0; i < 16; i++) { // the ids decide the order of rows with one stamp
      expect(lines(correctBoth('11:00:00', '11:00:04'))).toEqual(['130/85 active', '130/95 entered-in-error', '145/95 entered-in-error']);
      expect(lines(fix(correctBoth('11:00:00', '11:00:00.030'), 'systolic_bp', 125, '11:00:04'))).toEqual(['125/85 active', '130/85 entered-in-error', '145/95 entered-in-error']);
    }
  });

  it('the same number corrected twice within seconds keeps both lines', () => {
    for (let i = 0; i < 8; i++) { // the ids decide the order of rows with one stamp
      expect(lines(fix(fix(start(), 'systolic_bp', 135, '11:00:00'), 'systolic_bp', 130, '11:00:02'))).toEqual(['130/95 active', '135/95 entered-in-error', '145/95 entered-in-error']);
    }
  });
});

describe('what it costs (limits)', () => {
  it('two devices each correct another number of one reading: the later pair is shown, the other correction stays in the history', () => {
    const file = typed(122, 72);
    const merged = mergeFiles(fix(file, 'systolic_bp', 124, '12:00'), fix(file, 'diastolic_bp', 75, '13:00'), ctx);
    expect(shown(merged)).toBe('122/75');
    expect(merged.measurements.map((r) => r.value)).toContain(124);
  });

  it('two corrections with exactly the same time stamp are settled number by number, so one number can come from each', () => {
    const file = typed(122, 72);
    const named = (record: RoadmapFile, sys: string, dia: string) => ({ ...record, measurements: record.measurements.map((r) => (isActive(r) ? { ...r, id: r.metricType === 'systolic_bp' ? sys : dia } : r)) });
    const one = named(fix(file, 'systolic_bp', 124, '12:00'), 'z', 'a'); // the larger id wins a tie
    expect(both(one, named(fix(file, 'diastolic_bp', 75, '12:00'), 'b', 'y'))).toEqual(['124/75', '124/75']);
    expect(both(one, named(fix(file, 'diastolic_bp', 75, '12:01'), 'b', 'y'))).toEqual(['122/75', '122/75']);
  });

  it('a pair removed on one device and corrected on another that had not heard: the corrected pair is back whole', () => {
    const file = typed(122, 72);
    const removed = ok(removeValues(file, file.measurements.map((r) => r.id), at('12:00')));
    expect(both(removed, fix(file, 'systolic_bp', 125, '13:00'))).toEqual(['125/72', '125/72']);
  });

  it('all data erased on one device and the pair corrected on another that had not heard: the corrected pair is back whole', () => {
    const file = typed(122, 72);
    const erased = buildErasedFile({ stored: file, own: file, device: null, ctx: { deviceId: 'web', now: at('14:00') } });
    expect(both(erased, fix(file, 'systolic_bp', 125, '13:00'))).toEqual(['125/72', '125/72']);
  });

  it('the later pair of two corrections has the version the earlier one was sent to Apple Health with, so it is not sent', () => {
    const file = typed(122, 72);
    const one = fix(file, 'systolic_bp', 124, '12:00');
    const merged = mergeFiles(one, fix(file, 'diastolic_bp', 75, '13:00'), ctx);
    expect(deviceWrites(one, 'apple_health')[0]).toMatchObject({ version: 4, values: { systolic_bp: 124, diastolic_bp: 72 } });
    expect(deviceWrites(merged, 'apple_health')[0]).toMatchObject({ version: 4, values: { systolic_bp: 122, diastolic_bp: 75 } });
  });
});
