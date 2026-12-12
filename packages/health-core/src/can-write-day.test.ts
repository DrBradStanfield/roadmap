/**
 * US-03 AC18: one day rule for every write. A day takes a value once it has
 * begun somewhere on Earth (UTC+14), wherever the writer runs; a later day
 * never does. Every boundary that checks a day gives the same answer.
 */
import { describe, expect, it } from 'vitest';
import { refusedAlone } from './import-review';
import type { UnifiedExtractionResult } from './lab-extraction';
import { canWriteDay } from './measurement-history';
import { fileResultsBundle } from './mcp-import-file-results';
import { prepareImport } from './mcp-import-extract';
import { dayOf } from './merge';
import {
  addLabValue, appendLabValue, appendMeasurement, bulkAppendValues, placeMeasurement, planBloodTestMove, resolveRecordedAt, validDay,
} from './record-edits';
import { appendPressurePair } from './record-edits-pressure';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';
import { previousDay } from './upload-review';

// 11:30 UTC on 21 Oct: UTC-12 is on 20 Oct, UTC+13 and UTC+14 already on 22 Oct.
const NOW = '2026-10-21T11:30:00.000Z';
const EARTH = '2026-10-22'; // the latest day on Earth at NOW
const BEYOND = '2026-10-23';
const TYPO = '2062-10-22';
const DRAWN = '2026-01-05';

const empty = () => createEmptyFile({ deviceId: 't', now: NOW });
/** A record holding one LDL on DRAWN, to move. */
const withTest = (): RoadmapFile =>
  bulkAppendValues(empty(), [{ kind: 'measurement', metricType: 'ldl', value: 3, recordedAt: DRAWN, source: 'manual' }], NOW).file;
const ok = (r: { ok?: boolean } | string | null) => r !== null && (typeof r === 'string' || r.ok !== false);
const lab = (reportDate: string): UnifiedExtractionResult => ({
  classification: 'lab_report', reportDate, values: [{ metric: 'ldl', valueSI: 2.8, displayValue: 2.8, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' }],
  additionalValues: [], unrecognized: [], document: null,
});

/** Each boundary that judges a write's day, as its caller reaches it: true when it takes `day`. */
const BOUNDARIES: Record<string, (day: string) => boolean> = {
  canWriteDay: (day) => canWriteDay(day, NOW),
  resolveRecordedAt: (day) => ok(resolveRecordedAt(day, { now: NOW })),
  validDay: (day) => ok(validDay(day, { now: NOW })),
  appendMeasurement: (day) => ok(appendMeasurement(empty(), { metricType: 'weight', value: 80, recordedAt: day, now: NOW })),
  placeMeasurement: (day) => ok(placeMeasurement(empty(), { metricType: 'weight', value: 80, recordedAt: `${day}T00:00:00.000Z`, now: NOW })),
  appendLabValue: (day) => ok(appendLabValue(empty(), { metricName: 'ferritin', value: 90, unit: 'ug/L', recordedAt: day, now: NOW })),
  addLabValue: (day) => ok(addLabValue(empty(), { metricName: 'Ferritin', value: 90, unit: 'ug/L', day }, NOW)),
  appendPressurePair: (day) => ok(appendPressurePair(empty(), { systolic: 120, diastolic: 80, recordedAt: day, now: NOW })),
  bulkAppendValues: (day) => bulkAppendValues(empty(), [{ kind: 'measurement', metricType: 'waist', value: 90, recordedAt: day, source: 'manual' }], NOW).outcomes[0] === 'written',
  refusedAlone: (day) => !refusedAlone({ kind: 'lab', metricName: 'ferritin', value: 90, unit: 'ug/L', recordedAt: day, source: 'lab_import' }, NOW),
  planBloodTestMove: (day) => ok(planBloodTestMove(withTest(), DRAWN, day, { now: NOW }) as { ok?: boolean }),
  uploadPreviousDay: (day) => previousDay(day, null, NOW) !== null,
  fileResults: (day) => !('refusal' in fileResultsBundle({ sourceFileName: 'r.pdf', classification: 'lab_report', collectedOn: day, values: [{ metric: 'ldl', printedName: 'LDL Cholesterol', value: 2.8, unit: 'mmol/L' }] }, empty(), { now: NOW })),
  importExtract: (day) => prepareImport(empty(), { route: 'dropbox', remaining: [], files: [{ name: 'r.pdf', contentHash: 'sha256-r', mimeType: 'application/pdf', status: 'extracted', result: lab(day) }] },
    { now: NOW, maxCorrectionAgeDays: 90, payloadId: 'p' }).payload.candidates.length === 1,
};

describe('US-03 AC18: every boundary, for a device at each whole UTC offset', () => {
  const offsets = Array.from({ length: 27 }, (_, i) => i - 12);
  const deviceDay = (offset: number) => dayOf(new Date(Date.parse(NOW) + offset * 3_600_000).toISOString());
  it.each(offsets)('a device at UTC offset %d hours', (offset) => {
    const answers = (day: string) => Object.fromEntries(Object.entries(BOUNDARIES).map(([name, takes]) => [name, takes(day)]));
    const all = (value: boolean) => Object.fromEntries(Object.keys(BOUNDARIES).map((name) => [name, value]));
    expect(answers(deviceDay(offset))).toEqual(all(true));
    expect(answers(EARTH)).toEqual(all(true));
    expect(answers(BEYOND)).toEqual(all(false));
    expect(answers(TYPO)).toEqual(all(false));
  });
});

describe('US-03 AC18: a correction keeps its day', () => {
  it('a bulk write refuses a new row on a far-future day and corrects a row there', () => {
    const typo = createEmptyFile({ deviceId: 't', now: NOW });
    typo.measurements.push(createMeasurement({ id: 'w', metricType: 'weight', value: 80, recordedAt: TYPO, createdAt: NOW, source: 'manual' }));
    const typed = { kind: 'measurement' as const, metricType: 'waist', value: 90, recordedAt: TYPO, source: 'manual' as const };
    const fix = { kind: 'measurement' as const, metricType: 'weight', value: 81, recordedAt: TYPO, source: 'manual' as const, correctsId: 'w' };
    const run = bulkAppendValues(typo, [typed, fix], NOW);
    expect(run.outcomes).toEqual(['refused', 'written']);
    expect([...run.futureRows]).toEqual([0]);
    expect(run.file.measurements.map((m) => [m.metricType, m.value, m.status, m.correctsId])).toEqual([
      ['weight', 80, 'entered-in-error', null],
      ['weight', 81, 'active', 'w'],
    ]);
  });
});
