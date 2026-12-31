/**
 * US-12 AC41: the website checks the server's lab answer before the review. One upload runs through the real transport,
 * review and Save; only fetch, the record index and the file hash are stood in for. Synthetic values only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY, EMPTY, NOW } from '@roadmap/health-core/import-review.test-helpers';
import { parseUnifiedResult, toUnifiedResult } from '@roadmap/health-core/lab-extraction-parse';
import { inFlight, transition } from '@roadmap/health-core/upload-flow';
import { reviewedWrites, uploadReview } from '@roadmap/health-core/upload-review';
import { uploadSave } from '@roadmap/health-core/upload-save';
import { drive } from '../testing/upload-driver';
import type { HealthUploadAPI } from '../upload-entry';
import { uploadScreens } from './upload-screens';

vi.mock('./roadmap-data', () => ({ uploadKnownIndex: () => new Map(), isLegacyUpload: () => false }));
vi.mock('./archive-payloads', () => ({ sha256Blob: async () => 'h' }));
afterEach(() => { vi.unstubAllGlobals(); });

const upload = { isPdf: () => true, loadPdfReader: async () => {}, extractFromPdf: async () => ({ pages: [{ type: 'text', content: 'x' }], truncated: false }) } as unknown as HealthUploadAPI;
const LDL = { metric: 'ldl', valueSI: 2.8, displayValue: 2.8, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' };
const HDL = { ...LDL, metric: 'hdl', valueSI: 1.4, displayValue: 1.4 };
const SODIUM = { name: 'sodium', value: 139, unit: 'mmol/L' };
const FERRITIN = { name: 'ferritin', value: 80, unit: 'µg/L' };
const REPORT = { classification: 'lab_report', reportDate: DAY, values: [LDL], additionalValues: [SODIUM], unrecognized: [], document: null, droppedValueCount: 0 };
const LETTER = { ...REPORT, classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], document: { classification: 'clinic_letter', title: 'Synthetic letter', documentDate: '2026-10-20', contentMarkdown: 'Plan', metadata: {} } };
const without = (o: object, ...keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
const core = (over: object) => ({ ...REPORT, values: [LDL, { ...HDL, ...over }] });
const lab = (over: object) => ({ ...REPORT, additionalValues: [SODIUM, { ...FERRITIN, ...over }] });
const server = (raw: object) => toUnifiedResult(parseUnifiedResult({ classification: 'lab_report', reportDate: DAY, ...raw }), 'full');

/** The upload of one file whose answer is `data`: its state, what the review lists and what Save writes. */
async function uploaded(data: unknown) {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ success: true, data }), { headers: { 'content-type': 'application/json' } }));
  const run = drive(upload, [new File(['x'], 'a.pdf')]);
  await vi.waitFor(() => expect(inFlight(run.state())).toBe(0));
  const s = run.state();
  const status = s.phase === 'open' ? s.files[0].status : undefined;
  if (status?.s !== 'read') return { status };
  run.outcome();
  const { list, view } = uploadScreens({ uploadReview }, s, EMPTY, NOW, false, () => 'si');
  const saving = transition(s, { type: 'saveStarted', reviewed: reviewedWrites(uploadReview(s, EMPTY, NOW)) }).state;
  const io = { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {} };
  const save = await uploadSave(saving, EMPTY, NOW, false, io);
  const file = save.ok ? save.commit(EMPTY).file : EMPTY;
  return {
    status, rows: list.rows.map((r) => `${r.label} ${r.shown.text} ${r.status.kind}`),
    notSaved: view.sections.flatMap((x) => (x.kind === 'notSaved' ? x.lines : [])),
    saved: [...file.measurements.map((r) => [r.metricType, r.value]), ...file.labValues.map((r) => [r.metricName, r.value])],
    documents: file.documents.filter((d) => d.type === 'clinic_letter').length,
  };
}
const GOOD = [['ldl', 2.8], ['sodium', 139]];

describe('US-12 AC41: the server\'s present answers arrive as they were sent', () => {
  it.each([
    ['a report with a question', server({ values: [{ metric: 'ldl', value: 2.8, unit: 'mmol/L', confidence: 'medium', question: 'Sure?', printedName: 'LDL' }], additionalValues: [{ name: 'sodium', value: 139, unit: 'mmol/L', referenceLow: 135, referenceHigh: null }] })],
    ['a limit, a row not read, a refused row and a previous column', server({ values: [{ metric: 'psa', value: '<0.1', unit: 'ng/mL', confidence: 'high' }, { metric: 'ldl', value: 'n/a', unit: 'mmol/L', confidence: 'high' }, { metric: 'creatinine', value: 3, unit: 'mg/mmol', confidence: 'high' }], additionalValues: [{ name: 'ferritin', value: 80, unit: 'µg/L', recordedAt: 'undated', printedMonth: '2026-02' }] })],
    ['a stool test', server({ stoolTests: [{ name: 'FIT', result: 'Negative', previous: false }] })],
    ['an empty report', server({})],
    ['a letter', LETTER],
    ['a field this build does not know', { ...REPORT, later: 1, values: [{ ...LDL, later: 1 }] }],
  ])('%s', async (_name, answer) => {
    const { status } = await uploaded(answer);
    expect(status).toMatchObject({ s: 'read' });
    expect(status?.s === 'read' && status.extraction).toEqual(JSON.parse(JSON.stringify(answer)));
  });
});

describe('US-12 AC41: an older answer without the newer fields is read and saved', () => {
  it('a report with no displaySystem, document, unrecognized or dropped count', async () => {
    const got = await uploaded({ ...without(REPORT, 'unrecognized', 'document', 'droppedValueCount'), values: [without(LDL, 'displaySystem')] });
    expect(got).toMatchObject({ rows: ['LDL cholesterol 2.8 saves', 'Sodium 139 saves'], notSaved: [], saved: GOOD });
  });
  it('a report with no other tests, and one with no date, which asks for it', async () => {
    expect(await uploaded(without(REPORT, 'additionalValues'))).toMatchObject({ saved: [['ldl', 2.8]] });
    expect(await uploaded(without(REPORT, 'reportDate'))).toMatchObject({ rows: ['LDL cholesterol 2.8 waits', 'Sodium 139 waits'], saved: [] });
  });
  it.each(['title', 'documentDate', 'contentMarkdown', 'metadata', 'classification'])('a letter with no %s', async (key) => {
    expect(await uploaded({ ...LETTER, document: without(LETTER.document, key) })).toMatchObject({ documents: 1 });
  });
});

describe('US-12 AC41: one odd row among good ones never costs the file', () => {
  it.each<[string, object, string]>([
    ['a confidence word this build does not know asks for a check', core({ confidence: 'very_low' }), 'HDL cholesterol 1.4 check'],
    ['the same on another test', lab({ confidence: 'very_low' }), 'Ferritin 80 check'],
    ['a new word for a guessed unit asks for a check', core({ unitGuessed: 'blank' }), 'HDL cholesterol 1.4 check'],
    ['a new unit system word', core({ displaySystem: 'other' }), 'HDL cholesterol 1.4 saves'],
    ['nulls for what is missing', core({ displayUnit: null, comparator: null, question: null, printedName: null, printedMonth: null, unitGuessed: false }), 'HDL cholesterol 1.4 saves'],
    ['a range that is no number', lab({ referenceLow: '30' }), 'Ferritin 80 saves'],
  ])('kept: %s', async (_name, answer, row) => {
    const got = await uploaded(answer);
    expect(got.rows).toContain(row);
    expect(got.saved).toHaveLength(3);
    expect(got.saved).toEqual(expect.arrayContaining(GOOD));
  });

  it.each<[string, object, string]>([
    ['text for a value', lab({ value: 'abc' }), 'Ferritin: could not be read'],
    ['a number sent as text', lab({ value: '80' }), 'Ferritin: could not be read'],
    ['no value', lab({ value: null }), 'Ferritin: could not be read'],
    ['text for a core value', core({ valueSI: 'abc' }), 'HDL cholesterol: could not be read'],
    ['a limit sign this build does not know', core({ comparator: '~' }), 'HDL cholesterol: could not be read'],
    ['the same on another test', lab({ comparator: '~' }), 'Ferritin: could not be read'],
    ['no day of its own where one is named', core({ recordedAt: null }), 'HDL cholesterol: could not be read'],
    ['no name', lab({ name: null }), '1 value could not be read'],
    ['no unit', lab({ unit: null }), 'Ferritin: no unit was printed'],
    ['no row at all', { ...REPORT, values: [LDL, null] }, '1 value could not be read'],
    ['a refused row with no unit', { ...REPORT, refusedValues: [{ metric: 'creatinine', value: 3, unit: null }] }, 'Creatinine: no unit was printed'],
  ])('named, not saved: %s', async (_name, answer, line) => {
    expect(await uploaded(answer)).toMatchObject({ notSaved: [line], saved: GOOD });
  });

  it('the server\'s own dropped rows stay counted beside it', async () => {
    const got = await uploaded({ ...lab({ value: 'abc' }), droppedValueCount: 2, unreadValues: [{ name: 'hdl', reason: 'later' }] });
    expect(got).toMatchObject({ notSaved: ['HDL cholesterol, Ferritin: could not be read', '1 other value could not be read'], saved: GOOD });
  });
});

describe('US-12 AC41: an answer that holds no report fails the file', () => {
  it.each([['{}', {}], ['a list', []], ['no list of values', { ...REPORT, values: null }], ['a date that is no text', { ...REPORT, reportDate: 20261101 }]])('%s', async (_name, answer) => {
    expect((await uploaded(answer)).status).toMatchObject({ s: 'failed', reason: 'server' });
  });
});
