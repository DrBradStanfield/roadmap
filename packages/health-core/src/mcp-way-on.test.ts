// US-12 AC20c, US-36 AC5a: a refusal tells the assistant what to do next. Synthetic values.
import { expect, it } from 'vitest';
import { importDocumentsCommit } from './mcp-import';
import { fileResultsBundle } from './mcp-import-file-results';
import { prepareImport } from './mcp-import-extract';
import { callTool } from './mcp-tools';
import { createEmptyFile } from './roadmap-file';

const NOW = '2026-12-20T09:00:00.000Z';
const DAY = '2026-12-10';
const record = () => createEmptyFile({ deviceId: 'd', now: NOW });
const EGFR = { metricName: 'eGFR', value: 60, unit: 'mL/min/1.73m2', recordedAt: DAY };
const WAY_ON = '. This tool saves exact numbers only, so a result such as > 60 cannot be sent here, and 60 is not the result. ' +
  'If the user has the report, send it with file_results: for > 60, 60 as value and > as comparator. If not, tell them it was not saved.';

it.each([
  ['add_lab_values', { values: [{ ...EGFR, comparator: '>' }] }, "add_lab_values: values.0 — Unrecognized key(s) in object: 'comparator'"],
  ['add_lab_values', { values: [EGFR, { ...EGFR, value: '> 60' }] }, 'add_lab_values: values.1.value — Expected number, received string'],
  ['add_measurement', { metricType: 'psa', value: 0.1, comparator: '<', recordedAt: DAY }, "add_measurement: Unrecognized key(s) in object: 'comparator'"],
  ['add_measurement', { metricType: 'psa', value: '≤0.1', recordedAt: DAY }, 'add_measurement: value — Expected number, received string'],
  ['add_measurement', { value: '<0.1', recordedAt: DAY }, 'add_measurement: metricType — Required'],
  ...['<', '<=', '>', '>=', '≤', '≥'].map((comparator) => ['correct_value', { id: 'r', newValue: 60, comparator }, "correct_value: Unrecognized key(s) in object: 'comparator'"] as const),
] as const)('US-12 AC20c: %s with a limit says how it can be sent: %j', (tool, args, refusal) => {
  expect(callTool(tool, args, { file: record(), now: NOW })).toEqual({ status: 'invalid-args', text: refusal + WAY_ON });
});

it.each([
  ['add_measurement', { metricType: 'weight', value: 'about 60', recordedAt: DAY }],
  ['add_measurement', { metricType: 'weight', value: { toString: 1 }, recordedAt: DAY }],
  ['add_lab_values', { values: [{ ...EGFR, note: '>' }] }],
  ['add_lab_values', { values: [{ ...EGFR, referenceHigh: '< 300' }] }],
  ['correct_value', { id: 'r', newValue: 60, expectedValue: '> 60' }],
  ['get_plan', { comparator: '>' }],
  ...[null, '', '=', '<>', { toString: 1 }].map((comparator) => ['add_lab_values', { values: [EGFR, { ...EGFR, comparator }] }] as const),
] as const)('US-12 AC20c: %s refused for something else keeps its own words: %j', (tool, args) => {
  expect(callTool(tool, args, { file: record(), now: NOW }).text).not.toContain('exact numbers');
});

function send(file: ReturnType<typeof record>, sourceFileName: string, row: object) {
  const ctx = { now: NOW, latestDay: DAY };
  const values = [{ unit: 'mL/min/1.73m2', ...row }];
  const bundle = fileResultsBundle({ sourceFileName, classification: 'lab_report', collectedOn: DAY, values } as never, file, ctx);
  const { payload, files } = prepareImport(file, bundle as never, { ...ctx, payloadId: 'p' });
  const accept = payload.candidates.map((c) => c.id);
  const outcome = importDocumentsCommit(file, payload, { receipt: 'p', accept, replace: [] }, NOW);
  return { hint: files[0].hint, file: (outcome.status === 'ok' && outcome.file) || file };
}
const page1 = { metric: 'eGFR', printedName: 'eGFR', value: 60, comparator: '>' };
const page2 = { metric: 'TSH', printedName: 'TSH', value: 2.1, unit: 'mIU/L' };
const tests = (file: ReturnType<typeof record>) => file.labValues.map((r) => [r.metricName, r.value, r.comparator]);

it('US-12 AC20c, US-36 AC5a: file_results saves the limit; a second page under the same name is not saved, and under another name it is', () => {
  const { file } = send(record(), 'image.jpg', page1);
  expect(tests(file)).toEqual([['eGFR', 60, '>']]);
  for (const name of ['image.jpg', 'image (2).jpg']) {
    const again = send(file, name, page2);
    expect(again.hint).toBe('A file with this name and date was filed on 2026-12-20. Nothing from this one was saved. If it is the same file, there is nothing to do. ' +
      'If it is another page or report, send it again under a different name; adding only a number such as (2) is not enough.');
    expect(again.file).toBe(file);
  }
  expect(tests(send(file, 'image page 2.jpg', page2).file)).toEqual([['eGFR', 60, '>'], ['TSH', 2.1, undefined]]);
  delete (file.documents[0] as Partial<typeof file.documents[number]>).addedAt;
  expect(send(file, 'image.jpg', page2).hint).toContain(`was filed on ${DAY}.`);
});
