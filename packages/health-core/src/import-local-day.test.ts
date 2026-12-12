/**
 * Issue #934, US-31 AC6, US-03 AC18: an import takes a lab dated the writer's
 * local today, ahead of the UTC day, and refuses a day no one on Earth has
 * reached, as every write does.
 *
 * The zone is pinned in this file only (the forks pool picks it up), as
 * record-edits-local-day.test.ts explains.
 */
process.env.TZ = 'Pacific/Auckland';

import { describe, expect, it } from 'vitest';
import { createEmptyFile } from './roadmap-file';
import type { UnifiedExtractionResult } from './lab-extraction';
import { runToolOverSync } from './mcp-tools';
import { prepareImport } from './mcp-import-extract';
import { type ExtractedFile, type ImportPayload, type ImportSurface } from './mcp-import';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { recordSync } from './roadmap-doc';
import { ROADMAP_FILE_NAME } from './adapter';

/** 2026-09-01T23:00Z is 2026-09-02, 11am, in Auckland. */
const NOW = '2026-09-01T23:00:00.000Z';
const LOCAL_TODAY = '2026-09-02';

const ldl = { metric: 'ldl', valueSI: 2.8, displayValue: 2.8, displayUnit: 'mmol/L', displaySystem: 'si' as const, confidence: 'high' as const };
function labOn(reportDate: string): ExtractedFile {
  const result: UnifiedExtractionResult = { classification: 'lab_report', reportDate, values: [ldl], additionalValues: [], unrecognized: [], document: null };
  return { name: `lab-${reportDate}.pdf`, contentHash: `sha256-${reportDate}`, mimeType: 'application/pdf', status: 'extracted', result };
}
const prepare = (file: ExtractedFile) =>
  prepareImport(createEmptyFile({ deviceId: 'local_day', now: NOW }), { route: 'dropbox', files: [file], remaining: [] },
    { now: NOW, maxCorrectionAgeDays: 90, payloadId: 'p1' });

describe('#934: an import takes the local today and no later day than Earth has reached', () => {
  it('takes a lab dated local today', () => {
    expect(prepare(labOn(LOCAL_TODAY)).payload.candidates).toHaveLength(1);
  });

  it('control: refuses local tomorrow, which no one has reached yet', () => {
    expect(prepare(labOn('2026-09-03')).payload.candidates).toHaveLength(0);
  });
});

describe('#934: the import_documents tool does the same', () => {
  it('offers a lab dated local today', async () => {
    const cloud = new MemoryCloud();
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(createEmptyFile({ deviceId: 'local_day', now: NOW })), version: 1 });
    const surface: ImportSurface = {
      maxCorrectionAgeDays: 90, budgetMs: 40_000,
      async extract() { return { route: 'dropbox', files: [labOn(LOCAL_TODAY)], remaining: [] }; },
      async stash(payload: ImportPayload) { return { receipt: `r-${payload.id}`, expiresAt: '2026-09-02T00:00:00Z' }; },
      async open() { return { refusal: 'unused' }; },
      async discard() {},
    };
    const answer = await runToolOverSync(recordSync(new MemoryAdapter(cloud), 'test', NOW), 'import_documents', {}, NOW, { importer: surface });
    expect((answer.structured as { candidates: unknown[] }).candidates).toHaveLength(1);
  });
});
