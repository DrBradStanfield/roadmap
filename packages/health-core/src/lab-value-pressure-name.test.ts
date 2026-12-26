// US-32 AC4b: a blood pressure is no lab test, by the app's own name list. Synthetic values.
import { describe, expect, it } from 'vitest';
import { parseProposedEdit, PROPOSE_FIELD_EDIT_TOOL } from './chat-edits';
import type { UnifiedExtractionResult } from './lab-extraction';
import { fileResultsBundle } from './mcp-import-file-results';
import { prepareImport } from './mcp-import-extract';
import { callTool } from './mcp-tools';
import { mergeFiles } from './merge';
import { migrateFile } from './migrate';
import { addLabValue, appendLabValue, BLOOD_PRESSURE_NAMES } from './record-edits';
import { createEmptyFile, createLabValue } from './roadmap-file';

const NOW = '2026-11-01T09:00:00.000Z';
const DAY = '2026-10-20';
const CTX = { deviceId: 'd', now: NOW };
const told = (name: string) => `A blood pressure needs both numbers. "${name}" is not a lab test`;
const record = () => createEmptyFile(CTX);
const NAMES = [...BLOOD_PRESSURE_NAMES, 'Blood pressure', 'BP', 'blood_pressure', 'blood pressure (systolic)', 'Blood Pressure - Diastolic', ' BP '];

describe('US-32 AC4b: a blood pressure sent as a lab test', () => {
  it.each(NAMES)('%j: refused by the assistant\'s add as by the app\'s, and nothing changes', (metricName) => {
    const file = record();
    const before = JSON.stringify(file);
    expect(appendLabValue(file, { metricName, value: 120, unit: 'mmHg', recordedAt: DAY, now: NOW }))
      .toEqual({ ok: false, reason: 'core-metric', message: told(metricName) });
    expect(addLabValue(file, { metricName, value: 120, unit: 'mmHg', day: DAY }, NOW)).toMatchObject({ ok: false, reason: 'core-metric' });
    expect(JSON.stringify(file)).toBe(before);
  });

  it('a name off the list still saves', () => {
    for (const metricName of ['BP180 antibody', 'Oncotic pressure', 'BPA', 'Arterial pressure']) {
      expect(appendLabValue(record(), { metricName, value: 7, unit: 'U/mL', recordedAt: DAY, now: NOW }).ok, metricName).toBe(true);
    }
  });

  it('add_lab_values: the whole call is refused, and the assistant is told how to send it', () => {
    const outcome = callTool('add_lab_values', { values: [
      { metricName: 'tsh', value: 2.3, unit: 'mIU/L', recordedAt: DAY },
      { metricName: 'blood pressure', value: 120, unit: 'mmHg', recordedAt: DAY },
    ] }, { file: record(), now: NOW });
    expect(outcome).toEqual({ status: 'rejected', reason: 'core-metric',
      text: `values[1] (blood pressure): ${told('blood pressure')}. Nothing was written. No row from this call was written. Send both in one add_measurement call: metricType systolic_bp, the top number as value and the bottom number as diastolic.` });
  });

  const prepare = (bundle: Parameters<typeof prepareImport>[1]) => prepareImport(record(), bundle, { now: NOW, latestDay: DAY, maxCorrectionAgeDays: 90, payloadId: 'p' });
  it('file_results: the row is listed as not filed, and the rest is offered', () => {
    const bundle = fileResultsBundle({ sourceFileName: 'labs.pdf', classification: 'lab_report', collectedOn: DAY, values: [
      { metric: 'blood pressure', printedName: 'Blood pressure', value: 120, unit: 'mmHg' },
      { metric: 'ferritin', printedName: 'Ferritin', value: 80, unit: 'ug/L' },
    ] }, record(), { now: NOW });
    if ('refusal' in bundle) throw new Error(bundle.refusal);
    const { payload, unrecognized } = prepare(bundle);
    expect(payload.candidates.map((c) => c.metric)).toEqual(['ferritin']);
    expect(unrecognized).toEqual([`Blood pressure 120 mmHg: ${told('Blood pressure')}.`]);
  });

  it('import_documents: the same, from the server\'s own read', () => {
    const lab = (name: string, value: number, unit: string) => ({ name, value, unit, referenceLow: null, referenceHigh: null });
    const result: UnifiedExtractionResult = { classification: 'lab_report', reportDate: DAY, values: [], unrecognized: [], document: null,
      additionalValues: [lab('BP', 120, 'mmHg'), lab('ferritin', 80, 'ug/L')] };
    const { payload, unrecognized } = prepare({ route: 'dropbox', remaining: [], files: [{ name: 'labs.pdf', contentHash: 'sha256-a', status: 'extracted', result }] });
    expect(payload.candidates.map((c) => c.metric)).toEqual(['ferritin']);
    expect(unrecognized).toEqual([`BP: ${told('BP')}`]);
  });

  it('chat: an edit takes only the form\'s own fields, so none can carry a lab test', () => {
    const edit = (field: string) => parseProposedEdit(PROPOSE_FIELD_EDIT_TOOL.name, { field, value: 120, unit: 'mmHg' });
    expect(edit('systolicBp')).not.toBeNull();
    for (const field of ['blood pressure', 'BP', 'ferritin']) expect(edit(field), field).toBeNull();
  });

  it('a row already stored under the name loads, merges in either order, reads and takes a correction', () => {
    const row = createLabValue({ id: 'bp', metricName: 'blood pressure', unit: 'mmHg', value: 120, recordedAt: `${DAY}T00:00:00.000Z`, createdAt: NOW });
    const file = migrateFile({ ...record(), labValues: [row] }, CTX);
    expect(file.labValues).toEqual([row]);
    for (const merged of [mergeFiles(file, record(), CTX), mergeFiles(record(), file, CTX)]) expect(merged.labValues).toEqual([row]);
    const read = callTool('read_record', { metric: 'blood pressure' }, { file, now: NOW });
    expect(read).toMatchObject({ status: 'ok', data: { labValues: [expect.objectContaining({ id: 'bp', value: 120 })] } });
    const fixed = callTool('correct_value', { id: 'bp', newValue: 118, expectedValue: 120 }, { file, now: NOW });
    expect(fixed).toMatchObject({ status: 'ok', file: { labValues: [{ id: 'bp', status: 'entered-in-error' }, { value: 118, status: 'active', correctsId: 'bp' }] } });
  });
});
