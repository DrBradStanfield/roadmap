import { describe, expect, it } from 'vitest';
import { ROADMAP_FILE_NAME } from './adapter';
import { MemoryAdapter, MemoryCloud } from './memory-adapter';
import { OUTPUTS, runToolOverSync } from './mcp-tools';
import { type ExtractedFile, type ImportPayload, type ImportSurface } from './mcp-import';
import { recordSync } from './roadmap-doc';
import { createEmptyFile } from './roadmap-file';

// US-36 AC7a: file_results takes at most 50 rows a call, and its description
// tells the assistant to split a longer report over calls with the same
// sourceFileName. The first commit files the report, and from then on a call
// with that name and date is `already_imported` ("Nothing to do"), so a part
// read after a commit was lost. Each part's `next` told the assistant to show
// the candidates, wait and commit, which is the order that loses the rest. The
// `next` of an assistant read with values now says to send every remaining part
// before any commit. (The tool description is frozen during the connector's
// review, US-35 AC13, so the instruction rides on the result.)
const NOW = '2026-09-01T09:00:00Z';
const TODAY = NOW.slice(0, 10);
const DAY = '2026-08-20';
const SPLIT = 'If the report has result lines this call did not carry, send them now with the same sourceFileName, before any commit: once filed, the report reads as already imported.';
const PER_RECEIPT = 'for each receipt, one call per receipt (each part numbers its ids from c1)';
const part = (values: unknown[]) => ({ sourceFileName: 'Results.pdf', classification: 'lab_report', collectedOn: DAY, values });
const first = part([{ metric: 'ldl', printedName: 'LDL Cholesterol', value: 2.8, unit: 'mmol/L' }]);
const second = part([{ metric: 'Ferritin', printedName: 'Ferritin', value: 180, unit: 'ug/L' }]);
const folderFile: ExtractedFile = {
  name: 'folder-labs.pdf', contentHash: 'sha256-folder', mimeType: 'application/pdf', status: 'extracted',
  result: {
    classification: 'lab_report', reportDate: DAY, document: null, additionalValues: [], unrecognized: [],
    values: [{ metric: 'ldl', valueSI: 2.8, displayValue: 2.8, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' }],
  },
};

function setup() {
  const cloud = new MemoryCloud();
  cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(createEmptyFile({ deviceId: 'synthetic', now: NOW })), version: 1 });
  const sync = recordSync(new MemoryAdapter(cloud), 'synthetic', NOW);
  const pending = new Map<string, ImportPayload>();
  const surface: ImportSurface = {
    budgetMs: 10_000,
    maxCorrectionAgeDays: 90,
    async extract() { return { route: 'dropbox', remaining: [], files: [folderFile] }; },
    async stash(payload) { pending.set(payload.id, payload); return { receipt: payload.id, expiresAt: '2026-09-01T10:00:00Z' }; },
    async open(commit) { return pending.get(commit.receipt) ?? { refusal: 'Unknown synthetic receipt.' }; },
    async discard(payload) { pending.delete(payload.id); },
  };
  const call = async (tool: 'file_results' | 'import_documents', args: unknown) => {
    const out = await runToolOverSync(sync, tool, args, NOW, { importer: surface, latestDay: TODAY });
    expect(out.isError, out.text).toBe(false);
    return OUTPUTS[tool].parse(out.structured);
  };
  const commit = (receipt: string | undefined, accept: string[]) =>
    call('file_results', { commit: { receipt, accept, replace: [], approval: 'yes, file them' } });
  return { sync, call, commit };
}

describe('US-36 AC7a — a long report split over file_results calls', () => {
  it('a read with values tells the assistant to send the other parts before any commit', async () => {
    const { call } = setup();
    const read = await call('file_results', first);
    expect(read.next.split('\n')).toContain(SPLIT);
    // Said before the commit instruction, so it is read first.
    expect(read.next.indexOf(SPLIT)).toBeLessThan(read.next.indexOf('Then call file_results with commit'));
  });

  // Each part has its own receipt, and each receipt numbers its candidates from
  // c1, so "commit the receipt" let an assistant commit one part and leave the
  // others to expire unfiled. Every part's `next` says to commit each receipt.
  it('each part of a multi-part read says to commit each receipt, one call per receipt', async () => {
    const { call } = setup();
    const a = await call('file_results', first);
    const b = await call('file_results', second);
    expect(a.receipt).not.toBe(b.receipt);
    for (const part of [a, b]) {
      expect(part.next).toContain(`Then call file_results with commit ${PER_RECEIPT}: the receipt, accept (ids to file)`);
      expect(part.next).not.toContain('with commit: the receipt');
    }
  });

  it('every part read before the first commit lands, under one document', async () => {
    const { sync, call, commit } = setup();
    const a = await call('file_results', first);
    const b = await call('file_results', second);
    expect(b.files[0].status).toBe('extracted');
    await commit(a.receipt, a.candidates.map((c) => c.id));
    await commit(b.receipt, b.candidates.map((c) => c.id));
    const file = await sync.load();
    // US-66 AC1: the core LDL is a core row in labValues, beside the Ferritin lab row (in either order).
    expect(file.measurements).toEqual([]);
    expect(file.labValues.map((l) => [l.metricName, l.value, l.core ?? false]).sort()).toEqual([['Ferritin', 180, false], ['ldl', 2.8, true]]);
    expect(file.documents.filter((d) => d.sourceFileName === 'Results.pdf')).toHaveLength(1);
  });

  it('a part read after a commit is already_imported and offers nothing, which is why the order matters', async () => {
    const { call, commit } = setup();
    const a = await call('file_results', first);
    await commit(a.receipt, a.candidates.map((c) => c.id));
    const late = await call('file_results', second);
    expect(late.files[0].status).toBe('already_imported');
    expect(late.candidates).toEqual([]);
  });

  it('a letter with no values is not told to split', async () => {
    const { call } = setup();
    const letter = await call('file_results', { sourceFileName: 'letter.pdf', classification: 'clinic_letter', document: { title: 'Synthetic review', type: 'clinic_letter', date: '2026-08-01' } });
    expect(letter.next).toContain('Then call file_results with commit');
    expect(letter.next).not.toContain(SPLIT);
  });

  // US-36 AC7b: a part whose every row the server refused filed no candidate,
  // so its `next` said to commit with no split line; that commit files the
  // report, and the corrected re-send and the other parts are then
  // already_imported. A part that sent rows is told to send the rest first,
  // whether or not a row was kept.
  const ldl = { metric: 'ldl', printedName: 'LDL Cholesterol' };
  it.each([
    ['a unit the metric is not measured in (the property run\'s counterexample)', [{ ...ldl, value: 7964.974915975763, unit: 'zz㏨⦉𐫜🞿ÅῪ𞤨ಹ𐺃' }]],
    ['the metric key sent as the printed name', [{ metric: 'ldl', printedName: 'ldl', value: 2.8, unit: 'mmol/L' }]],
    ['a day that has not happened', [{ metric: 'Ferritin', printedName: 'Ferritin', value: 180, unit: 'ug/L', recordedAt: '2026-09-02' }]],
    ['a number outside the range', [{ ...ldl, value: 1e7, unit: 'mmol/L' }]],
    ['an upside-down blood pressure pair, both halves withheld', [
      { metric: 'systolic_bp', printedName: 'Systolic BP', value: 80, unit: 'mmHg' },
      { metric: 'diastolic_bp', printedName: 'Diastolic BP', value: 120, unit: 'mmHg' },
    ]],
  ])('US-36 AC7b: a part whose every row was refused (%s) is told to send the other parts before any commit', async (_case, values) => {
    const { call } = setup();
    const read = await call('file_results', part(values));
    expect(read.candidates).toEqual([]);
    expect(read.unrecognized.length).toBeGreaterThan(0);
    expect(read.next.split('\n')).toContain(SPLIT);
    expect(read.next.indexOf(SPLIT)).toBeLessThan(read.next.indexOf('Then call file_results with commit'));
    expect(read.next).toContain(`Then call file_results with commit ${PER_RECEIPT}`);
  });

  it('control: US-36 AC7b, a part with one row kept and one refused is told to split', async () => {
    const { call } = setup();
    const read = await call('file_results', part([{ ...ldl, value: 2.8, unit: 'mmol/L' }, { ...ldl, value: 1e7, unit: 'mmol/L' }]));
    expect(read.candidates).toHaveLength(1);
    expect(read.next.split('\n')).toContain(SPLIT);
  });

  it('control: US-36 AC7b, a lab report sent with its document block and no values is not told to split', async () => {
    const { call } = setup();
    const read = await call('file_results', { sourceFileName: 'Results.pdf', classification: 'lab_report', collectedOn: DAY, document: { title: 'Synthetic panel', type: 'pathology_report', date: DAY } });
    expect(read.next).toContain('Then call file_results with commit');
    expect(read.next).not.toContain(SPLIT);
  });

  it('control: US-36 AC7b, the refused part committed as told, the corrected row is already_imported and offers nothing', async () => {
    const { sync, call, commit } = setup();
    const refused = await call('file_results', part([{ ...ldl, value: 2.8, unit: 'zz' }]));
    await commit(refused.receipt, []);
    const fixed = await call('file_results', part([{ ...ldl, value: 2.8, unit: 'mmol/L' }]));
    expect(fixed.files[0].status).toBe('already_imported');
    expect(fixed.candidates).toEqual([]);
    expect((await sync.load()).labValues).toEqual([]);
  });

  it('control: US-36 AC7b, following the line, the corrected row re-sent before any commit lands with the refused part\'s receipt committed too', async () => {
    const { sync, call, commit } = setup();
    const refused = await call('file_results', part([{ ...ldl, value: 2.8, unit: 'zz' }]));
    const fixed = await call('file_results', part([{ ...ldl, value: 2.8, unit: 'mmol/L' }]));
    expect(fixed.files[0].status).toBe('extracted');
    await commit(refused.receipt, []);
    await commit(fixed.receipt, fixed.candidates.map((c) => c.id));
    const file = await sync.load();
    expect(file.labValues.map((l) => [l.metricName, l.value])).toEqual([['ldl', 2.8]]);
    expect(file.documents.filter((d) => d.sourceFileName === 'Results.pdf')).toHaveLength(1);
  });

  it('the folder route, which reads whole files itself, is not told to split', async () => {
    const { call } = setup();
    const folder = await call('import_documents', {});
    expect(folder.candidates).toHaveLength(1);
    expect(folder.next).toContain('Then call import_documents with commit');
    expect(folder.next).not.toContain(SPLIT);
    expect(folder.next).not.toContain(PER_RECEIPT);
  });
});
