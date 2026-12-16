import { describe, expect, it } from 'vitest';
import { createEmptyFile } from './roadmap-file';
import type { UnifiedExtractionResult } from './lab-extraction';
import { MAX_UNRECOGNIZED_LINE_LENGTH, MAX_UNRECOGNIZED_LINES } from './mcp-tool-contract';
import { prepareImport } from './mcp-import-extract';
import type { ExtractedFile, ImportSurface } from './mcp-import';
import { runToolOverSync } from './mcp-tools';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { recordSync } from './roadmap-doc';
import { ROADMAP_FILE_NAME } from './adapter';
import { LAB_CATALOG } from './lab-catalog';
import { PRESSURE_ORDER } from './validation';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';

// US-35 AC10b: each line in `unrecognized` that an extract returns is cut to
// MAX_UNRECOGNIZED_LINE_LENGTH characters, whichever kind of line it is.
const NOW = '2026-09-01T09:00:00Z';
const LONG = 'u'.repeat(400);
const LONG_NAME = `${'n'.repeat(251)}.pdf`; // 255 characters, the longest file name kept
const lab = (extra: Partial<UnifiedExtractionResult>): UnifiedExtractionResult =>
  ({ classification: 'lab_report', reportDate: '2026-08-20', values: [], additionalValues: [], unrecognized: [], document: null, ...extra });
const bp = (metric: 'systolic_bp' | 'diastolic_bp', valueSI: number) =>
  ({ metric, valueSI, displayValue: valueSI, displayUnit: 'mmHg', displaySystem: 'si' as const, confidence: 'high' as const });

// The file_results bundle is always `checked: true` (mcp-import-file-results.ts), so the assistant route passes it here too.
function linesOf(name: string, result: UnifiedExtractionResult, route: 'dropbox' | 'assistant' = 'dropbox'): string[] {
  const file: ExtractedFile = { name, contentHash: `sha256-${name.length}`, mimeType: 'application/pdf', status: 'extracted', result };
  const checked = route === 'assistant' ? { checked: true as const } : null;
  return prepareImport(createEmptyFile({ deviceId: 'line-length', now: NOW }), { route, files: [file], remaining: [], ...checked },
    { now: NOW, latestDay: '2026-09-01', payloadId: 'p1' }).unrecognized;
}

const kinds: [string, string, UnifiedExtractionResult, string][] = [
  ['a line the reader could not place', 'a.pdf', lab({ unrecognized: [LONG] }), 'uuu'],
  ['a refused creatinine', 'a.pdf', lab({ refusedValues: [{ metric: 'creatinine', value: 1, unit: LONG, reason: 'No unit was printed.' }] }), 'creatinine 1 uuu'],
  ['a core test in a unit it does not take', 'a.pdf', lab({ additionalValues: [{ name: 'HbA1c', value: 6, unit: LONG }] }), 'HbA1c: '],
  ['a catalogued test in a unit it does not take', 'a.pdf', lab({ additionalValues: [{ name: LAB_CATALOG[0].label, value: 5, unit: LONG }] }), `${LAB_CATALOG[0].label}: `],
  ['a blood pressure the wrong way up', LONG_NAME, lab({ values: [bp('systolic_bp', 70), bp('diastolic_bp', 120)] }), `Blood pressure on 2026-08-20 in ${LONG_NAME}`],
  ['half a blood pressure', LONG_NAME, lab({ values: [bp('systolic_bp', 120)] }), `Blood pressure on 2026-08-20 in ${LONG_NAME}`],
];

describe('US-35 AC10b: each unrecognized line is cut to MAX_UNRECOGNIZED_LINE_LENGTH', () => {
  it.each(kinds)('%s, on the folder route: one line, MAX_UNRECOGNIZED_LINE_LENGTH long, its start kept', (_kind, name, result, start) => {
    const lines = linesOf(name, result);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveLength(MAX_UNRECOGNIZED_LINE_LENGTH);
    expect(lines[0].startsWith(start)).toBe(true);
  });

  it('the file_results route cuts its lines the same way: a long line and a blood pressure line naming a long file', () => {
    const result = lab({
      unrecognized: [LONG], values: [bp('systolic_bp', 70), bp('diastolic_bp', 120)],
      additionalValues: [{ name: LAB_CATALOG[0].label, value: 140, unit: LAB_CATALOG[0].unit }],
    });
    const lines = linesOf(LONG_NAME, result, 'assistant');
    expect(lines.map((line) => line.length)).toEqual([MAX_UNRECOGNIZED_LINE_LENGTH, MAX_UNRECOGNIZED_LINE_LENGTH]);
    expect(lines[0].startsWith('uuu')).toBe(true);
    // The blood pressure line keeps its file name and only the start of its reason.
    expect(lines[1]).toBe(`Blood pressure on 2026-08-20 in ${LONG_NAME}: ${PRESSURE_ORDER}`.slice(0, MAX_UNRECOGNIZED_LINE_LENGTH));
  });

  it('a character astride the bound is dropped, not halved', () => {
    // Emoji are two UTF-16 code units each; started at both parities, one of them sits astride the bound,
    // and cutText drops it rather than splitting it.
    const lines = [0, 1].map((pad) => linesOf('a.pdf', lab({
      additionalValues: [{ name: LAB_CATALOG[0].label, value: 5, unit: `${'u'.repeat(pad)}${'\u{1F600}'.repeat(200)}` }],
    }))[0]);
    expect(lines.map((line) => line.length).sort((a, b) => a - b)).toEqual([MAX_UNRECOGNIZED_LINE_LENGTH - 1, MAX_UNRECOGNIZED_LINE_LENGTH]);
    for (const line of lines) expect(line).not.toMatch(/[\uD800-\uDBFF]$/);
  });

  it('the import_documents answer carries the cut lines', async () => {
    const cloud = new MemoryCloud();
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(createEmptyFile({ deviceId: 'line-length', now: NOW })), version: 1 });
    const result = lab({ additionalValues: [{ name: LAB_CATALOG[0].label, value: 5, unit: LONG }] });
    const surface: ImportSurface = {
      maxCorrectionAgeDays: 90, budgetMs: 40_000,
      async extract() { return { route: 'dropbox', files: [{ name: 'a.pdf', contentHash: 'sha256-a', mimeType: 'application/pdf', status: 'extracted', result }], remaining: [] }; },
      async stash(payload) { return { receipt: `r-${payload.id}`, expiresAt: '2026-09-01T10:00:00Z' }; },
      async open() { return { refusal: 'unused' }; },
      async discard() {},
    };
    const answer = await runToolOverSync(recordSync(new MemoryAdapter(cloud), 'test', NOW), 'import_documents', {}, NOW, { importer: surface, latestDay: '2026-09-01' });
    const { unrecognized } = answer.structured as { unrecognized: string[] };
    expect(unrecognized.map((line) => line.length)).toEqual([MAX_UNRECOGNIZED_LINE_LENGTH]);
    expect(unrecognized[0].startsWith(`${LAB_CATALOG[0].label}: `)).toBe(true);
  });

  it('a line within the bound is returned whole', () => {
    const short = `${'s'.repeat(MAX_UNRECOGNIZED_LINE_LENGTH - 1)}.`;
    expect(linesOf('a.pdf', lab({ unrecognized: [short] }))).toEqual([short]);
    expect(linesOf('a.pdf', lab({ values: [bp('systolic_bp', 70), bp('diastolic_bp', 120)] })))
      .toEqual([`Blood pressure on 2026-08-20 in a.pdf: ${PRESSURE_ORDER}`]);
    expect(linesOf('a.pdf', lab({ values: [bp('systolic_bp', 120)] }))).toEqual([`Blood pressure on 2026-08-20 in a.pdf: ${PRESSURE_NEEDS_BOTH}`]);
  });

  it('60 long lines: the first MAX_UNRECOGNIZED_LINES are returned, each cut', () => {
    const lines = linesOf('a.pdf', lab({ unrecognized: Array.from({ length: 60 }, (_, i) => `${i} ${LONG}`) }));
    expect(lines).toHaveLength(MAX_UNRECOGNIZED_LINES);
    expect(lines.every((line) => line.length === MAX_UNRECOGNIZED_LINE_LENGTH)).toBe(true);
    expect(lines[49].startsWith('49 u')).toBe(true);
  });
});
