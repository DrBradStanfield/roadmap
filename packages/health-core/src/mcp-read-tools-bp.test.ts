// US-07 AC30, US-32 AC41: `read_record` marks `current` on the rows `get_plan` counts, and the plan's
// blood pressure is the newest complete reading, so a newer lone half is not current.
import { describe, expect, it } from 'vitest';
import { createEmptyFile, createLabValue, createMeasurement } from './roadmap-file';
import { redactRecord } from './mcp-read-tools';
import { callTool } from './mcp-tools';
import { computePlan } from './plan';
import { readableView } from './readable-rows';
import { currentValueRows } from './blood-tests';
import { pressureReadings } from './day-readings';

const NOW = '2026-10-30T12:00:00.000Z';

function fileWith(rows: Array<[string, number, string]>) {
  const file = createEmptyFile({ deviceId: 'bp_read', now: NOW });
  Object.assign(file.profile, { sex: 'male', heightCm: 180, birthYear: 1970, birthMonth: 1, unitSystem: 'si' });
  file.measurements = rows.map(([metricType, value, day], i) => createMeasurement({
    id: `m${i}`, metricType, value, recordedAt: `${day}T08:00:00.000Z`, createdAt: `${day}T08:00:00.000Z`,
  }));
  return file;
}
const currentIds = (file: ReturnType<typeof fileWith>) => redactRecord(file).measurements.filter((m) => m.current).map((m) => m.id).sort();

describe('read_record `current` follows the plan\'s blood pressure (US-07 AC30)', () => {
  it('US-07 AC30: the newest complete day\'s two rows are current, a newer lone half is not', () => {
    const file = fileWith([['systolic_bp', 150, '2026-10-26'], ['diastolic_bp', 95, '2026-10-26'], ['systolic_bp', 118, '2026-10-28']]);
    expect(currentIds(file)).toEqual(['m0', 'm1']);
    expect(computePlan(file, new Date(NOW)).currentRows.map((r) => r.id).sort()).toEqual(['m0', 'm1']);
  });

  it('US-07 AC30: halves from different days: no blood pressure row is current', () => {
    expect(currentIds(fileWith([['systolic_bp', 150, '2026-10-26'], ['diastolic_bp', 95, '2026-10-27'], ['weight', 80, '2026-10-27']]))).toEqual(['m2']);
  });
});

// US-32 AC41a: a hand-edited `status: null` is readable, and the plan reads it as not active, so
// `read_record` never marks it `current`. Each case's `current` rows equal the plan's own rows and the
// rows the web's My data and save path read (`currentValueRows`), and the rows' order is kept.
describe('read_record `current` reads a null status as the plan does (US-32 AC41a)', () => {
  type Row = [string, number, string, string | null | undefined];
  function fileOf(rows: Row[]) {
    const file = fileWith(rows.map(([metric, value, day]) => [metric, value, day]));
    rows.forEach(([, , , status], i) => {
      const row = file.measurements[i] as { status?: string | null };
      if (status === undefined) delete row.status; else row.status = status;
    });
    return file;
  }
  const S = 'systolic_bp', D = 'diastolic_bp';
  const cases: Array<[string, Row[], string[]]> = [
    ['the only pair, its systolic half null: no pressure row', [[S, 142, '2026-10-26', null], [D, 88, '2026-10-26', 'active']], []],
    ['the only pair, its diastolic half null: no pressure row', [[S, 142, '2026-10-26', 'active'], [D, 88, '2026-10-26', null]], []],
    ['a newer day with a null half, listed first: the older complete pair', [
      [S, 142, '2026-10-28', null], [S, 150, '2026-10-26', 'active'], [D, 95, '2026-10-26', 'active'], [D, 88, '2026-10-28', 'active']], ['m1', 'm2']],
    ['a newer null weight: the older weight', [['weight', 81, '2026-10-28', null], ['weight', 80, '2026-10-26', 'active']], ['m1']],
    ['no status at all reads as active: the pair', [[S, 142, '2026-10-26', undefined], [D, 88, '2026-10-26', undefined]], ['m0', 'm1']],
    ['a null half sharing its day with an active twin: the active twin', [
      [S, 142, '2026-10-26', 'active'], [S, 160, '2026-10-26', null], [D, 88, '2026-10-26', 'active']], ['m0', 'm2']],
  ];
  it.each(cases)('US-32 AC41a: %s', (_name, rows, expected) => {
    const file = fileOf(rows);
    const read = callTool('read_record', {}, { file, now: NOW });
    const body = JSON.parse(read.text) as { measurements: Array<{ id: string; status?: string | null; current: boolean }> };
    expect(body.measurements.map((m) => m.id)).toEqual(rows.map((_, i) => `m${i}`)); // every row read, null ones too
    expect(body.measurements.filter((m) => m.current).map((m) => m.id).sort()).toEqual(expected);
    expect(computePlan(readableView(file).file, new Date(NOW)).currentRows.map((r) => r.id).sort()).toEqual(expected);
    const pair = pressureReadings(currentValueRows(file))[0];
    expect(pair ? [pair.id, pair.dia!.id] : []).toEqual(expected.filter((id) => /bp/.test(file.measurements.find((m) => m.id === id)!.metricType)));
  });
});

// US-32 AC69: a blood pressure is two rows, `systolic_bp` and `diastolic_bp`, and no lab test, so
// asking `read_record` for it by its own name returns both halves, never an empty answer.
describe('read_record by blood pressure\'s own name (US-32 AC69)', () => {
  const file = fileWith([['systolic_bp', 150, '2026-10-26'], ['diastolic_bp', 95, '2026-10-26'], ['weight', 80, '2026-10-27']]);
  const read = (metric: string) => {
    const outcome = callTool('read_record', { metric }, { file, now: NOW });
    expect(outcome.status).toBe('ok');
    return (JSON.parse(outcome.text) as { measurements: Array<{ id: string }> }).measurements.map((m) => m.id).sort();
  };

  it.each(['blood pressure', 'Blood Pressure', 'BP', 'bp', 'blood pressure systolic', 'BP diastolic'])(
    'US-32 AC69: %j returns both halves and nothing else', (metric) => {
      expect(read(metric)).toEqual(['m0', 'm1']);
    });

  it('US-32 AC69: each half by its own name still returns that half alone', () => {
    expect(read('systolic_bp')).toEqual(['m0']);
    expect(read('diastolic_bp')).toEqual(['m1']);
    expect(read('Systolic BP')).toEqual(['m0']);
  });

  it('US-32 AC69: a lab row filed under the name "BP" still comes back beside the two halves', () => {
    const withLab = structuredClone(file);
    withLab.labValues.push(createLabValue({ id: 'lab-bp', metricName: 'BP', unit: 'units', value: 7, recordedAt: '2026-10-25T08:00:00.000Z', createdAt: '2026-10-25T08:00:00.000Z' }));
    const outcome = callTool('read_record', { metric: 'bp' }, { file: withLab, now: NOW });
    const body = JSON.parse(outcome.text) as { measurements: Array<{ id: string }>; labValues: Array<{ id: string }> };
    expect(body.measurements.map((m) => m.id).sort()).toEqual(['m0', 'm1']);
    expect(body.labValues.map((l) => l.id)).toEqual(['lab-bp']);
  });
});
