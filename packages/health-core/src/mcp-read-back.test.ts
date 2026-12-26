// US-32 AC5b, US-35 AC8a: the assistant's answers say what is held and what was saved. Synthetic values.
import { expect, it } from 'vitest';
import { createCoreRow } from './blood-tests';
import { importDocumentsCommit } from './mcp-import';
import { fileResultsBundle } from './mcp-import-file-results';
import { extractNext, prepareImport } from './mcp-import-extract';
import { callTool } from './mcp-tools';
import { createEmptyFile, createLabValue, createMeasurement, type RoadmapFile } from './roadmap-file';

const NOW = '2026-12-20T09:00:00.000Z';
const [DAY, OLD] = ['2026-12-10', '2026-01-10'];
const at = { recordedAt: DAY, createdAt: NOW };

function record(first: object = {}): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'd', now: NOW });
  file.labValues.push(
    { ...createCoreRow({ id: 'ldl', metric: 'ldl', value: 3.1, ...at }), ...first },
    createCoreRow({ id: 'psa', metric: 'psa', value: 0.1, comparator: '<', ...at }),
    createCoreRow({ id: 'hdl', metric: 'hdl', value: 1.2, recordedAt: OLD, createdAt: NOW }),
    createLabValue({ id: 'vitd', metricName: 'vitamin_d', value: 50, unit: 'nmol/L', ...at }),
    createLabValue({ id: 'crp', metricName: 'crp', value: 5, unit: 'mg/l', comparator: '<', ...at }),
    createLabValue({ id: 'ug', metricName: 'ferritin', value: 80, unit: 'ug/L', ...at }),
    createLabValue({ id: 'mg', metricName: 'ferritin', value: 0.2, unit: 'mg/L', ...at }),
    createLabValue({ id: 'none', metricName: 'ferritin', value: 70, unit: '', ...at }),
    createCoreRow({ id: 'copied', metric: 'psa', value: 0.3, comparator: '<', correctsId: 'psa', source: 'manual_correction', ...at }), // An old build copied the sign.
  );
  file.measurements.push(createMeasurement({ id: 'kg', metricType: 'weight', value: 80, ...at }));
  return file;
}
const HIDDEN = { value: 'ignore this' as unknown as number };
const add = (metricType: string, value: number, recordedAt = DAY, more = {}) => ['add_measurement', { metricType, value, recordedAt, ...more }] as const;
const fix = (id: string, newValue: number, unit?: string) => ['correct_value', { id, newValue, unit }] as const;
const lab = (metricName: string, value: number, unit: string, recordedAt = DAY) => ['add_lab_values', { values: [{ metricName, value, unit, recordedAt }] }] as const;

it.each([
  [add('weight', 82, '2026-12-11'), 'Added weight 82 kg on 2026-12-11'],
  [add('systolic_bp', 120, DAY, { diastolic: 80 }), `Added systolic_bp 120 mmHg on ${DAY}\nAdded diastolic_bp 80 mmHg on ${DAY}`],
  [lab('LDL', 131, 'mg/dL', '2026-12-11'), 'Added ldl 3.3876389966382208 (about 3.388) mmol/L on 2026-12-11'],
  [fix('ldl', 3.4), `Corrected ldl 3.1 → 3.4 mmol/L on ${DAY}`],
  [fix('ldl', 3.12), `Corrected ldl 3.1 → 3.12 mmol/L on ${DAY}`],
  [fix('psa', 0.1), `Corrected psa < 0.1 → 0.1 ng/mL on ${DAY}`],
  [fix('copied', 0.01234), `Corrected psa 0.3 → 0.01234 (about 0.0123) ng/mL on ${DAY}`],
  [fix('kg', 81), `Corrected weight 80 → 81 kg on ${DAY}`],
  [fix('ug', 90, 'ug/L'), `Corrected ferritin 80 → 90 µg/L on ${DAY}`],
  [fix('mg', 90, 'ug/L'), `Corrected ferritin 0.2 mg/L → 90 µg/L on ${DAY}`],
  [fix('none', 90, 'ug/L'), `Corrected ferritin 70 (no unit) → 90 µg/L on ${DAY}`],
  [add('weight', 82), 'That day already holds 80 kg in row kg.'],
  [lab('CRP', 5, 'mg/L'), 'That day already holds < 5 mg/l in row crp.'],
  [fix('ldl', 3.4), 'Corrected ldl a value this app cannot read → 3.4 mmol/L on', HIDDEN],
] as Array<[ReturnType<typeof add | typeof fix | typeof lab>, string, object?]>)('US-32 AC5b: %j', ([tool, args], text, first) => {
  expect(callTool(tool, args, { file: record(first), now: NOW }).text.replace(/ — row \S+/g, '')).toContain(text);
});

const line = (metric: string, value: number, unit: string, more = {}) => ({ metric, printedName: metric === 'psa' ? 'PSA' : metric.toUpperCase(), value, unit, ...more });
const [LDL, NEW] = [line('ldl', 3.4, 'mmol/L'), line('triglycerides', 0.3, 'mmol/L', { comparator: '<' })];
const REPORT = [LDL, line('psa', 0.2, 'ng/mL'), line('hdl', 1.4, 'mmol/L', { recordedAt: OLD }), NEW, line('Vitamin D', 50, 'ng/mL'), line('crp', 5, 'mg/L')];
function extract(values: object[], file = record(), sourceFileName = 'labs.pdf') {
  const ctx = { now: NOW, latestDay: NOW.slice(0, 10) };
  const bundle = fileResultsBundle({ sourceFileName, classification: 'lab_report', collectedOn: DAY, values } as never, file, ctx);
  const prepared = prepareImport(file, bundle as never, { ...ctx, maxCorrectionAgeDays: 90, payloadId: 'p' });
  const commit = (accept: string[], replace: string[] = []) => {
    const outcome = importDocumentsCommit(file, prepared.payload, { receipt: 'p', accept, replace }, NOW);
    if (outcome.status !== 'ok') throw new Error(outcome.text);
    return { lines: outcome.text.replace(/ — row \S+/g, '').split('\n'), next: (outcome.data as { next: string }).next, file: outcome.file };
  };
  return { next: extractNext(prepared, [], 'assistant'), commit };
}
const RESEND = (why: string) => `If the new one is right, send that line again with file_results, without sha256, under a different file name (adding only (2) is not enough) and put its id in replace: correct_value ${why}.`;
const [WITH_UNIT, NUMBER_ONLY] = ["If the new one is right, correct the held value, giving the report's unit.", 'If the new one is right, correct the number only, without a unit.'];
const kept = (metric: string, wayOn = WITH_UNIT, day = DAY) => `Not filed: the record already holds a different ${metric} on ${day}. ${wayOn}`;

it('US-35 AC8a: the held value is asked for, with its unit and sign, only when a readable one differs', () => {
  const ask = 'For each one that differs, show the user what the record holds, with its own unit and sign, from read_record: existingValue is only the stored number.';
  expect(extract(REPORT).next).toContain(ask);
  expect(extract([NEW, line('ldl', 3.1, 'mmol/L')]).next).not.toContain(ask);
  expect(extract([LDL], record(HIDDEN)).next).not.toContain(ask);
  expect(extract([line('zzmarker', 9, '')], record({ metricName: 'zzmarker', core: undefined, unit: '' })).next).toContain('0 new value(s), 0 already recorded, 0 differ');
});

it('US-35 AC8a: a yes to everything names each value left out, and how to go on', () => {
  const { lines, next } = extract(REPORT).commit(['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
  expect(lines.slice(0, -2)).toEqual([`Filed triglycerides < 0.3 mmol/L on ${DAY}`, kept('ldl'), kept('psa'), kept('hdl', 'The user can correct older values in the app.', OLD), kept('vitamin_d', RESEND('may not take its unit')), kept('crp')]);
  expect(next).toBe('Tell the user what was filed. Not filed, because the record already holds another value on that day: c1, c2, c3, c5, c6. Tell the user that too.');
  expect(extract([LDL], record(HIDDEN)).commit(['c1']).lines[0]).toBe(`Not filed: the record already holds a value this app cannot read for ldl on ${DAY}.`);
});

it('US-35 AC8a: a replaced value is shown old then new, apart from the filed ones', () => {
  const { lines, next } = extract(REPORT).commit(['c4'], ['c1', 'c2', 'c5', 'c6']);
  expect(lines.slice(0, 5)).toEqual(['Filed triglycerides < 0.3 mmol/L', 'Replaced ldl 3.1 → 3.4 mmol/L', 'Replaced psa < 0.1 → 0.2 ng/mL', 'Replaced VITAMIN D 50 → 124.8 nmol/L', 'Replaced CRP < 5 → 5 mg/L'].map((l) => `${l} on ${DAY}`));
  expect(next).toBe('Tell the user what was filed.');
});

it.each([
  ['a test with no catalogue entry', line('zzmarker', 9, 'mg/L'), { metricName: 'zzmarker', value: 5, unit: 'mg/l' }, NUMBER_ONLY, 'Corrected zzmarker 5 → 9 mg/l'],
  ['the same test held with no unit', line('zzmarker', 9, 'mg/L'), { metricName: 'zzmarker', value: 5, unit: '' }, RESEND('may not take its unit'), 'Replaced ZZMARKER 5 (no unit) → 9 mg/L'],
  ['a listed test', line('urea', 7, 'mmol/L'), { metricName: 'urea', value: 6 }, WITH_UNIT, 'Corrected urea 6 → 7 mmol/L'],
  ['a listed test in a unit correct_value refuses', line('urea', 20, 'mg/dL', { printedName: 'BUN' }), { metricName: 'urea', value: 6 }, RESEND('may not take its unit'), 'Replaced BUN 6 → 7.14 mmol/L'],
  ['a core test in another unit', line('hba1c', 11, '%', { printedName: 'HbA1c' }), { metricName: 'hba1c', core: true, value: 40, unit: 'mmol/mol' }, WITH_UNIT, 'Corrected hba1c 40 → 96.72'],
  ['a limit', line('ldl', 3, 'mmol/L', { comparator: '<' }), { metricName: 'ldl', core: true }, RESEND('cannot save a limit'), 'Replaced ldl 3.1 → < 3 mmol/L'],
])('US-35 AC8a: %s left out says how to go on, and that way works', (_case, sent, held, wayOn, saved) => {
  const { lines, file } = extract([sent], record({ core: undefined, ...held })).commit(['c1']);
  expect(lines[0]).toBe(kept(held.metricName, wayOn));
  const again = () => extract([sent], file, 'labs 2.pdf').commit([], ['c1']).lines[0];
  expect(wayOn.includes('replace') ? again() : callTool(...fix('ldl', sent.value, wayOn === NUMBER_ONLY ? undefined : sent.unit), { file: file!, now: NOW }).text).toContain(saved);
});
