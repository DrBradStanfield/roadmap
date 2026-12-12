/**
 * US-32 AC29: a refusal says why, in the closed vocabulary. The `update_profile`
 * refusals and the import commit's refusals carried no reason, so the counter
 * filed every one of them under `other`. Each now carries a word the list
 * already has (AC29a); no word is added. Synthetic record, in-memory sync, no provider.
 */
import { describe, expect, it } from 'vitest';
import { ROADMAP_FILE_NAME } from './adapter';
import { createCoreRow } from './blood-tests';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import type { ImportPayload, ImportSurface } from './mcp-import';
import { runToolOverSync } from './mcp-tools';
import { updateProfile } from './profile-edits';
import { createEmptyFile } from './roadmap-file';
import { recordSync } from './roadmap-doc';

const NOW = '2026-09-01T09:00:00Z';
const LATEST_DAY = '2026-09-01';

function setup() {
  const file = createEmptyFile({ deviceId: 'mc01', now: NOW });
  Object.assign(file.profile, { sex: 'male', birthYear: 1971, heightCm: 178, unitSystem: 'si' });
  // An LDL past the 90-day rule, for the too-old replace below.
  file.labValues.push(createCoreRow({ id: 'm1', metric: 'ldl', value: 3.0, recordedAt: '2025-01-01', createdAt: '2025-01-01T08:00:00Z', source: 'lab_import' }));
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(file), version: 1 });
  const sync = recordSync(new MemoryAdapter(cloud), 'test', NOW);
  const parked = new Map<string, ImportPayload>();
  const importer: ImportSurface = {
    budgetMs: 40_000,
    maxCorrectionAgeDays: 90,
    async stash(payload) { parked.set('r1', payload); return { receipt: 'r1', expiresAt: '2026-09-01T10:00:00Z' }; },
    async open(commit) { return parked.get(commit.receipt) ?? { refusal: 'No such receipt. Nothing was written.' }; },
    async discard() {},
  };
  return { sync, importer };
}

describe('US-32 AC29: update_profile refusals carry a word of the closed list, not other', () => {
  it.each([
    ['no field named', {}, 'malformed'],
    ['a stale expected value', { heightCm: 180, expected: { heightCm: 170 } }, 'value-changed'],
    ['a birth month of 13', { birthMonth: 13 }, 'out-of-range'],
    ['a height the form would not take', { heightCm: 20 }, 'out-of-range'],
    // A birth month after this one (2026-09): the same wall as a birth year after this year.
    ['a birth month in the future', { birthYear: 2026, birthMonth: 12 }, 'out-of-range'],
  ])('%s is counted under its own word', async (_, args, reason) => {
    const { sync } = setup();
    const answer = await runToolOverSync(sync, 'update_profile', args, NOW);
    expect(answer).toMatchObject({ isError: true, reason });
    expect(answer.text).toContain('Nothing was written.');
  });

  // Over MCP a value of the wrong kind never reaches `updateProfile`: the tool's schema refuses it.
  it('a value of the wrong kind, over the tool, is malformed', async () => {
    const { sync } = setup();
    const answer = await runToolOverSync(sync, 'update_profile', { sex: 'x' }, NOW);
    expect(answer).toMatchObject({ isError: true, reason: 'malformed' });
  });

  // The tool's schema refuses these as malformed before `updateProfile` runs, so
  // only a direct caller (the iPhone engine, the CLI) meets them; the word is the record layer's.
  it.each([
    ['a sex that is neither', { sex: 'x' }],
    ['a height that is not a number', { heightCm: '180' }],
  ])('%s, from a direct caller, is invalid-value', (_, request) => {
    const file = createEmptyFile({ deviceId: 'mc01', now: NOW });
    expect(updateProfile(file, request as never, NOW)).toMatchObject({ status: 'rejected', reason: 'invalid-value' });
  });
});

describe('US-32 AC29: an import commit refusal is too-old for the 90-day rule, otherwise import', () => {
  const FERRITIN = { collectedOn: '2026-08-20', values: [{ metric: 'ferritin', printedName: 'Ferritin', value: 85, unit: 'ug/L' }] };
  async function extracted(source: { collectedOn: string; values: object[] } = FERRITIN) {
    const { sync, importer } = setup();
    const options = { importer, latestDay: LATEST_DAY };
    const extract = await runToolOverSync(sync, 'file_results', { sourceFileName: 'labs.pdf', classification: 'lab_report', ...source }, NOW, options);
    expect(extract.isError).toBe(false);
    const commit = (accept: string[], replace: string[] = []) => runToolOverSync(sync, 'file_results', { commit: { receipt: 'r1', accept, replace } }, NOW, options);
    return { sync, commit };
  }

  it('a replace of a value past the 90-day rule', async () => {
    const { commit } = await extracted({ collectedOn: '2025-01-01', values: [{ metric: 'ldl', printedName: 'LDL', value: 3.6, unit: 'mmol/L' }] });
    const answer = await commit([], ['c1']);
    expect(answer).toMatchObject({ isError: true, reason: 'too-old' });
    expect(answer.text).toContain('is too old to replace here');
  });

  it('an id the receipt does not hold', async () => {
    const { commit } = await extracted();
    const answer = await commit(['c9']);
    expect(answer).toMatchObject({ isError: true, reason: 'import' });
    expect(answer.text).toContain('is not a candidate in this receipt');
  });

  it('a slot another write filled since the extract', async () => {
    const { sync, commit } = await extracted();
    const added = await runToolOverSync(sync, 'add_lab_values', {
      values: [{ metricName: 'Ferritin', value: 90, unit: 'ug/L', recordedAt: '2026-08-20' }],
    }, NOW);
    expect(added.isError).toBe(false);
    const answer = await commit(['c1']);
    expect(answer).toMatchObject({ isError: true, reason: 'import' });
    expect(answer.text).toContain('changed in the record since these files were read');
  });
});
