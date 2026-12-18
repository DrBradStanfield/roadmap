/**
 * US-03 AC18, the record's layer: every write takes a day once it has begun
 * somewhere on Earth (UTC+14), and no later day. The web store's saves, every
 * bulk save and the agent paths (which have no screen of their own) follow it,
 * wherever the writer runs. A screen's own today is tested in day-layers.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { ROADMAP_FILE_NAME } from './adapter';
import { refusedAlone } from './import-review';
import type { UnifiedExtractionResult } from './lab-extraction';
import { canWriteDay } from './measurement-history';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { fileResultsBundle } from './mcp-import-file-results';
import { prepareImport } from './mcp-import-extract';
import { runToolOverSync } from './mcp-tools';
import { dayOf, latestDayOnEarth } from './merge';
import { placeMeasurement } from './record-edits';
import { bulkAppendValues } from './record-edits-bulk';
import { recordSync } from './roadmap-doc';
import { createEmptyFile, createMeasurement } from './roadmap-file';

// 11:30 UTC on 21 Oct: UTC-12 is on 20 Oct, UTC+13 and UTC+14 already on 22 Oct.
const NOW = '2026-10-21T11:30:00.000Z';
const EARTH = '2026-10-22'; // the latest day on Earth at NOW
const BEYOND = '2026-10-23';
const TYPO = '2062-10-22';

const empty = () => createEmptyFile({ deviceId: 't', now: NOW });
/** What an agent path hands record-edits: no screen, so the record's day (mcp-tools, the CLI). */
const AGENT = { now: NOW, latestDay: latestDayOnEarth(NOW) };
const lab = (reportDate: string): UnifiedExtractionResult => ({
  classification: 'lab_report', reportDate, values: [{ metric: 'ldl', valueSI: 2.8, displayValue: 2.8, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' }],
  additionalValues: [], unrecognized: [], document: null,
});
/** A local agent tool call with no latest day of its own, as the stdio server makes it. */
async function localTool(day: string): Promise<boolean> {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(empty()), version: 1 });
  const answer = await runToolOverSync(recordSync(new MemoryAdapter(cloud), 't', NOW), 'add_measurement', { metricType: 'weight', value: 80, recordedAt: day }, NOW, {});
  return !answer.isError;
}

/** Each record-layer boundary, as its caller reaches it: true when it takes `day`. */
const BOUNDARIES: Record<string, (day: string) => boolean | Promise<boolean>> = {
  canWriteDay: (day) => canWriteDay(day, NOW),
  webStoreSingle: (day) => placeMeasurement(empty(), { metricType: 'weight', value: 80, recordedAt: `${day}T00:00:00.000Z`, now: NOW }).ok,
  bulkAppendValues: (day) => bulkAppendValues(empty(), [{ kind: 'measurement', metricType: 'waist', value: 90, recordedAt: day, source: 'manual' }], NOW).outcomes[0] === 'written',
  refusedAlone: (day) => !refusedAlone({ kind: 'lab', metricName: 'ferritin', value: 90, unit: 'ug/L', recordedAt: day, source: 'lab_import' }, NOW),
  localAgentTool: localTool,
  fileResults: (day) => !('refusal' in fileResultsBundle({ sourceFileName: 'r.pdf', classification: 'lab_report', collectedOn: day, values: [{ metric: 'ldl', printedName: 'LDL Cholesterol', value: 2.8, unit: 'mmol/L' }] }, empty(), AGENT)),
  importExtract: (day) => prepareImport(empty(), { route: 'dropbox', remaining: [], files: [{ name: 'r.pdf', contentHash: 'sha256-r', mimeType: 'application/pdf', status: 'extracted', result: lab(day) }] },
    { ...AGENT, maxCorrectionAgeDays: 90, payloadId: 'p' }).payload.candidates.length === 1,
};

describe('US-03 AC18: every record-layer boundary, for a device at each whole UTC offset', () => {
  const offsets = Array.from({ length: 27 }, (_, i) => i - 12);
  const deviceDay = (offset: number) => dayOf(new Date(Date.parse(NOW) + offset * 3_600_000).toISOString());
  it.each(offsets)('a device at UTC offset %d hours', async (offset) => {
    const answers = async (day: string) => Object.fromEntries(await Promise.all(Object.entries(BOUNDARIES).map(async ([name, takes]) => [name, await takes(day)])));
    const all = (value: boolean) => Object.fromEntries(Object.keys(BOUNDARIES).map((name) => [name, value]));
    expect(await answers(deviceDay(offset))).toEqual(all(true));
    expect(await answers(EARTH)).toEqual(all(true));
    expect(await answers(BEYOND)).toEqual(all(false));
    expect(await answers(TYPO)).toEqual(all(false));
  });
});

describe('US-03 AC18: a correction keeps its day', () => {
  it('a bulk write refuses a new row on a far-future day and corrects a row there', () => {
    const typo = empty();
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
