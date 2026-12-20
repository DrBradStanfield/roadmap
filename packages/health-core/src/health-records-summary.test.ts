// US-72 AC22: the rows a Health Records import added, as the iPhone's import page lists them,
// from the save's own record before and after the batch. Names and days only, never a value.
import { afterEach, describe, expect, it } from 'vitest';
import { importHealthRecords, type ClinicalRecordInput } from './health-records-import';
import { healthRecordsSummary } from './health-records-summary';
import { appendMeasurement } from './record-edits';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';

const NOW = '2026-11-02T08:00:00.000Z';
const LATER = '2026-11-02T09:00:00.000Z';

function result(id: string, code: string, value: number, unit: string, effectiveDateTime: string, extra: Record<string, unknown> = {}): ClinicalRecordInput {
  const json = {
    resourceType: 'Observation', id, status: 'final', effectiveDateTime, meta: { versionId: '1' },
    code: { coding: [{ system: 'http://loinc.org', code }] },
    valueQuantity: { value, unit, system: 'http://unitsofmeasure.org', code: unit },
    ...extra,
  };
  return { sourceId: 'hk-source:Acme Health', resourceType: 'Observation', fhirVersion: '4.0.1', json: JSON.stringify(json) };
}

const ldl = (value: number, extra: Record<string, unknown> = {}) => result('ldl-1', '13457-7', value, 'mmol/L', '2026-10-01', extra);
const hba1c = result('a1c-1', '4548-4', 5.4, '%', '2026-10-02');
const ferritin = result('ferritin-1', '2276-4', 80, 'ug/L', '2026-10-03');

/** One save: the summary of `records` imported onto `before`. */
function save(before: RoadmapFile, records: ClinicalRecordInput[], now = NOW) {
  const after = importHealthRecords(before, records, { now }).file;
  return { after, summary: healthRecordsSummary(before, after) };
}

const empty = () => createEmptyFile({ deviceId: 'phone', now: NOW });

describe('US-72 AC22: what a Health Records import added', () => {
  const zone = process.env.TZ;
  afterEach(() => { process.env.TZ = zone; });

  it('lists only the rows this save added, not ones already in the record', () => {
    const { after } = save(empty(), [ldl(2.6)]);
    const { summary } = save(after, [ldl(2.6), hba1c], LATER);
    expect(summary).toEqual({ held: true, lines: ['HbA1c · 2 Oct 2026'] });
  });

  it('a corrected result lists its new row once; the replaced row is never listed', () => {
    const { after } = save(empty(), [ldl(2.6)]);
    const { after: corrected, summary } = save(after, [ldl(3.1, { status: 'amended', meta: { versionId: '2' } })], LATER);
    expect(summary).toEqual({ held: true, lines: ['LDL cholesterol · 1 Oct 2026'] });
    expect(corrected.labValues.filter((row) => row.status === 'entered-in-error')).toHaveLength(1);
  });

  it('a withdrawn result adds nothing, and a record left with no active import holds none', () => {
    const { after } = save(empty(), [ldl(2.6)]);
    const { summary } = save(after, [ldl(2.6, { status: 'entered-in-error', meta: { versionId: '2' } })], LATER);
    expect(summary).toEqual({ held: false, lines: [] });
  });

  it('a row from another source is never listed, though it is new in the record', () => {
    const before = empty();
    const typed = appendMeasurement(before, { metricType: 'weight', value: 80, unit: 'kg', recordedAt: '2026-10-05', now: NOW });
    if (!typed.ok) throw new Error(typed.message);
    const after = importHealthRecords(typed.file, [hba1c], { now: NOW }).file;
    expect(healthRecordsSummary(before, after)).toEqual({ held: true, lines: ['HbA1c · 2 Oct 2026'] });
  });

  it('a blood test takes its own name, a lab test its catalogue name', () => {
    const { after, summary } = save(empty(), [ldl(2.6), ferritin]);
    expect(after.labValues.map((row) => [row.metricName, row.core === true])).toEqual([['ldl', true], ['ferritin', false]]);
    expect(summary.lines).toEqual(['LDL cholesterol · 1 Oct 2026', 'Ferritin · 3 Oct 2026']);
  });

  it("the day is the result's own, in any zone the phone is in", () => {
    for (const tz of ['Pacific/Auckland', 'America/Los_Angeles']) {
      process.env.TZ = tz;
      const late = result('a1c-2', '4548-4', 5.4, '%', '2026-10-01T23:30:00-05:00');
      expect(save(empty(), [late]).summary.lines).toEqual(['HbA1c · 1 Oct 2026']);
    }
  });

  it('a batch that changes nothing lists nothing, and says whether the record holds an import', () => {
    expect(save(empty(), []).summary).toEqual({ held: false, lines: [] });
    const { after } = save(empty(), [hba1c]);
    expect(save(after, [hba1c], LATER).summary).toEqual({ held: true, lines: [] });
  });
});
