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
import { correctValue } from './record-edits';
import { bulkAppendValues } from './record-edits-bulk';
import { appendPressurePair } from './record-edits-pressure';
import { pressureHistory } from './record-pressure-history';
import { removeValues } from './record-remove';
import { createEmptyFile, createMeasurement, type FileMeasurement, type RoadmapFile } from './roadmap-file';

const DAY = '2026-12-20';
const at = (time: string) => `${DAY}T${time.length === 5 ? `${time}:00` : time}.000Z`;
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
    expect(both(fix(typed(150, 95), 'diastolic_bp', 105, '13:00'), typed(104, 62, '14:00'))).toEqual(['104/62', '104/62']); // was 104/105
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

  it.each([['the iPhone, one stamp', '11:00:00', '11:00:00'], ['the website, a moment apart', '11:00:00', '11:00:01']])('both numbers corrected in one save is one line: %s', (_name, first, second) => {
    const file = correctBoth(first, second);
    expect(lines(file)).toEqual(['130/85 active', '145/95 entered-in-error']);
    expect(new Set(file.measurements.filter(isActive).map((r) => r.createdAt)).size).toBe(1);
  });

  it('one number corrected, then the other later: a line for each', () => {
    expect(lines(correctBoth('11:00', '12:00'))).toEqual(['130/85 active', '130/95 entered-in-error', '145/95 entered-in-error']);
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
