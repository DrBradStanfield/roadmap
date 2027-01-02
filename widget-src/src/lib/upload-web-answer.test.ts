/**
 * US-12 AC41: the website checks the server's lab answer before the review. One upload runs through the real transport,
 * review and Save; only fetch, the record index and the file hash are stood in for. Synthetic values only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DAY, EMPTY, NOW } from '@roadmap/health-core/import-review.test-helpers';
import { parseUnifiedResult, toUnifiedResult } from '@roadmap/health-core/lab-extraction-parse';
import { inFlight, transition } from '@roadmap/health-core/upload-flow';
import { reviewedWrites, uploadReview } from '@roadmap/health-core/upload-review';
import { readStoolTest } from '@roadmap/health-core/stool-test';
import type { StoolTest } from '@roadmap/health-core/lab-extraction-parse';
import { webExtraction } from '@roadmap/health-core/upload-web-answer';
import { uploadSave } from '@roadmap/health-core/upload-save';
import type { ScreeningPerson } from '@roadmap/health-core/upload-screening';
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
async function uploaded(data: unknown, person?: ScreeningPerson) {
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ success: true, data }), { headers: { 'content-type': 'application/json' } }));
  const run = drive(upload, [new File(['x'], 'a.pdf')]);
  await vi.waitFor(() => expect(inFlight(run.state())).toBe(0));
  const s = run.state();
  const status = s.phase === 'open' ? s.files[0].status : undefined;
  if (status?.s !== 'read') return { status };
  run.outcome();
  const { list, view, page } = uploadScreens({ uploadReview }, s, EMPTY, NOW, false, () => 'si', person);
  const saving = transition(s, { type: 'saveStarted', reviewed: reviewedWrites(uploadReview(s, EMPTY, NOW)), reviewedFits: page.fits?.filter((row) => row.ready).map((row) => row.fileId) }).state;
  const io = { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {} };
  const save = await uploadSave(saving, EMPTY, NOW, false, io, person);
  const file = save.ok ? save.commit(EMPTY).file : EMPTY;
  return {
    status, rows: list.rows.map((r) => `${r.label} ${r.shown.text} ${r.status.kind}`),
    notSaved: view.sections.flatMap((x) => (x.kind === 'notSaved' ? x.lines : [])),
    saved: [...file.measurements.map((r) => [r.metricType, r.value]), ...file.labValues.map((r) => [r.metricName, r.value])],
    documents: file.documents.filter((d) => d.type === 'clinic_letter').length,
    fits: page.fits, screenings: file.screenings,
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
    ['an empty limit sign', core({ comparator: '' }), 'HDL cholesterol 1.4 saves'],
    ['the same on another test', lab({ comparator: '' }), 'Ferritin 80 saves'],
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
    ...['displayUnit', 'recordedAt', 'printedMonth', 'question', 'printedName'].map((key): [string, object, string] => [`a core row whose ${key} is not text`, core({ [key]: 5 }), 'HDL cholesterol: could not be read']),
    ...['unit', 'recordedAt', 'printedMonth', 'question', 'printedName'].map((key): [string, object, string] => [`another test whose ${key} is not text`, lab({ [key]: 5 }), 'Ferritin: could not be read']),
    ['false for a unit', lab({ unit: false }), 'Ferritin: could not be read'],
    ['a refused row with text for its value', { ...REPORT, refusedValues: [{ metric: 'creatinine', value: '3', unit: 'mg/mmol', reason: 'unit' }] }, 'Creatinine: could not be read'],
    ['a refused row with no unit', { ...REPORT, refusedValues: [{ metric: 'creatinine', value: 3, unit: null }] }, 'Creatinine: no unit was printed'],
  ])('named, not saved: %s', async (_name, answer, line) => {
    expect(await uploaded(answer)).toMatchObject({ notSaved: [line], saved: GOOD });
  });

  it('the names the server did not know stay, where they are text', async () => {
    const { status } = await uploaded({ ...without(REPORT, 'document'), unrecognized: ['Odd test', 5, null] });
    expect(status?.s === 'read' && status.extraction.unrecognized).toEqual(['Odd test']);
  });

  it('a dropped count that is an object counts as none, and the file is still read', async () => {
    for (const answer of [REPORT, without(REPORT, 'document')]) expect(await uploaded({ ...answer, droppedValueCount: { toString: 5 } })).toMatchObject({ notSaved: [], saved: GOOD });
  });

  it('the server\'s own dropped rows stay counted beside it', async () => {
    const got = await uploaded({ ...lab({ value: 'abc' }), droppedValueCount: 2, unreadValues: [{ name: 'hdl', reason: 'later' }] });
    expect(got).toMatchObject({ notSaved: ['HDL cholesterol, Ferritin: could not be read', '1 other value could not be read'], saved: GOOD });
  });
});

describe('US-12 AC41: a stool list with a row that does not fit is read row by row', () => {
  const FIT = { name: 'FIT', result: 'Positive', unit: '', flag: '', range: '', day: DAY, symptoms: '', previous: false };
  const NEGATIVE = { ...FIT, result: 'Negative' };
  const POSITIVE_LINE = 'This FIT was positive. If you have not followed it up yet, talk to your doctor.';
  const UNCLEAR = [expect.objectContaining({ line: expect.stringMatching(/^If it is a newer screening test .* was abnormal, talk to your doctor\.$/), printed: undefined, ready: false })];
  /** What the review shows for these rows, the same whether or not the rest of the answer passes the schema. */
  const shown = async (stoolTests: unknown, age?: number) => {
    const [passing, older] = [await uploaded({ ...REPORT, stoolTests }, { age }), await uploaded({ ...without(REPORT, 'document'), stoolTests }, { age })];
    expect(passing).toMatchObject({ saved: GOOD, notSaved: [] });
    expect(older).toMatchObject({ saved: GOOD, notSaved: [], screenings: passing.screenings });
    expect(Object.keys(passing.screenings ?? {}).length > Object.keys(EMPTY.screenings).length).toBe(!!passing.fits?.some((row) => row.ready));
    const fits = passing.fits?.map((row) => ({ ...row, fileId: '' }));
    expect(older.fits?.map((row) => ({ ...row, fileId: '' }))).toEqual(fits);
    return fits;
  };

  it.each<[string, object]>([
    ['a number for its range', { range: 10 }], ['a number for its day', { day: 20261101 }], ['a number for its unit', { unit: 5 }], ['no word on "previous"', { previous: undefined }],
    ['no flag and a number for its range', { flag: null, range: 10 }], ['a number for its flag', { flag: 5 }],
  ])('a positive with %s keeps its line at every age', async (_name, over) => {
    for (const age of [undefined, 20, 34, 76]) expect(await shown([{ ...FIT, ...over }], age)).toEqual([expect.objectContaining({ line: POSITIVE_LINE })]);
    for (const age of [35, 60, 75]) expect(await shown([{ ...FIT, ...over }], age)).toEqual([expect.objectContaining({ printed: expect.stringMatching(/^Positive/) })]);
  });

  it('a high number is positive with a number for its range, or its flag in a list', async () => {
    for (const over of [{ range: 10, flag: 'H' }, { range: '<10', flag: ['H'] }, { range: '<10', flag: [['H']] }]) expect(await shown([{ ...FIT, result: '50', unit: 'ug/g', ...over }], 34)).toEqual([expect.objectContaining({ line: POSITIVE_LINE })]);
  });

  const ODD = ['yes', 'false', 'true', 1, {}, []].map((previous) => ({ previous }));
  const bothOrders = async (a: object, b: object, age?: number) => {
    const fits = await shown([a, b], age);
    expect(await shown([b, a], age)).toEqual(fits);
    return fits;
  };
  it.each(ODD)('%j on a positive: unclear beside a negative, never normal', async (mark) => {
    expect(await bothOrders({ ...FIT, ...mark }, NEGATIVE, 60)).toEqual(UNCLEAR);
    expect(await bothOrders({ ...FIT, result: '50', unit: 'ug/g', range: '<10', flag: 'H', ...mark }, NEGATIVE, 60)).toEqual(UNCLEAR);
    expect(await bothOrders({ ...FIT, ...mark }, NEGATIVE, 34)).toBeUndefined();
  });

  it.each(ODD)('%j on another row: the current positive keeps its line at every age', async (mark) => {
    for (const other of [{ ...NEGATIVE, ...mark }, { ...FIT, result: 5, ...mark }, { ...FIT, ...mark }]) {
      for (const age of [34, 76, undefined]) expect(await bothOrders(other, FIT, age)).toEqual([expect.objectContaining({ line: POSITIVE_LINE })]);
      expect(await bothOrders(other, FIT, 60)).toEqual([expect.objectContaining({ printed: 'Positive', ready: true })]);
    }
  });

  it.each(ODD)('%j on a negative stays previous beside a negative, and is unclear alone', async (mark) => {
    expect(await bothOrders({ ...NEGATIVE, ...mark }, NEGATIVE, 60)).toEqual([expect.objectContaining({ printed: 'Negative', ready: true })]);
    expect(await shown([{ ...NEGATIVE, ...mark }], 60)).toEqual(UNCLEAR);
  });

  it.each(ODD)('%j on a row that cannot be read: unclear beside a negative, and a clear positive keeps its line', async (mark) => {
    const five = { result: '5', unit: 'ug/g', range: '<10' };
    for (const over of [
      { result: 'borderline' }, { name: 'FIT sample 2' }, { flag: 'N' }, { result: 50, flag: 'Negative' }, { result: 'Negative', flag: 5 }, { result: 'Negative', unit: 5 },
      { ...five, flag: ['N'] }, { ...five, range: 10 }, { ...five, range: { toString: 5 } },
    ]) {
      const unread = { ...FIT, ...over, ...mark };
      expect(await bothOrders(unread, NEGATIVE, 60)).toEqual(UNCLEAR);
      expect(await bothOrders(unread, FIT, 34)).toEqual([expect.objectContaining({ line: POSITIVE_LINE })]);
      expect(await bothOrders(unread, FIT, 60)).toEqual([expect.objectContaining({ printed: 'Positive', ready: true })]);
    }
  });

  it('no odd field, alone or with another, lets a negative pass as normal, silences a positive or throws', () => {
    const read = (...stoolTests: unknown[]) => { const r = readStoolTest(webExtraction({ ...REPORT, values: [], additionalValues: [], stoolTests })?.stoolTests as StoolTest[]); return r.kind === 'clear' ? r.result : r.kind; };
    const odd = ['odd', undefined, 5, { toString: 5 }, true], fields = Object.keys(FIT), wrong: object[] = [];
    for (const over of [{}, { result: 'Negative', flag: 'N' }, { result: '5', unit: 'ug/g', range: '<10' }]) for (const [i, f] of fields.entries()) for (const v of odd) for (const g of fields.slice(i)) for (const w of odd) {
      const row: Record<string, unknown> = { ...FIT, ...over, [f]: v, [g]: w };
      const unmarked = read({ ...row, day: 5, previous: false });
      const text = ['name', 'result', 'unit', 'flag'].every((key) => typeof row[key] === 'string') && (typeof row.range === 'string' || row.result === 'Negative');
      const hidden = row.previous === true || (!!row.previous && unmarked === 'normal');
      const copy = Object.entries(NEGATIVE).every(([key, cell]) => (row[key] ?? '') === cell); // one result read twice (AC35)
      if ((unmarked === 'normal' && !text) || [read(row, NEGATIVE), read(NEGATIVE, row)].some((r) => (r === 'normal') !== (hidden || copy))
        || (row.previous && [read(row, FIT), read(FIT, row)].some((r) => r !== 'abnormal'))) wrong.push(row);
    }
    expect(wrong).toEqual([]);
  });

  it('a positive whose previous is missing, empty or 0 keeps its line', async () => {
    for (const previous of [undefined, '', 0]) expect(await shown([{ ...FIT, previous }], 34)).toEqual([expect.objectContaining({ line: POSITIVE_LINE })]);
  });

  it('previous: true still means previous beside a row that does not fit', async () => {
    for (const over of [{ unit: 5 }, { result: 5 }]) expect(await bothOrders({ ...FIT, previous: true, ...over }, NEGATIVE, 60)).toEqual([expect.objectContaining({ printed: 'Negative', ready: true })]);
  });

  it('text is trimmed as the schema trims it', async () => {
    const spaced = { name: ' FIT ', result: ' 50 ', unit: ' ug/g ', flag: [' H ', ' '], range: ' <10 ', day: ` ${DAY} ` };
    expect(await shown([{ ...FIT, ...spaced }], 60)).toEqual([expect.objectContaining({ printed: '50 ug/g H', day: DAY, ready: true })]);
    expect(await shown([{ ...FIT, result: ' Positive ', range: 10 }], 34)).toEqual([expect.objectContaining({ line: POSITIVE_LINE })]);
  });

  it('a bad previous row does not hide the positive one', async () => {
    for (const over of [{ range: 10 }, { result: 5 }, { previous: 'yes' }]) expect(await shown([FIT, { ...NEGATIVE, previous: true, ...over }], 34)).toEqual([expect.objectContaining({ line: POSITIVE_LINE })]);
  });

  it('a mark for symptoms still leaves the result to the person', async () => {
    for (const symptoms of [1, true, ['x'], []]) {
      expect(await shown([{ ...NEGATIVE, symptoms }], 60)).toEqual([expect.objectContaining({ ready: false, line: expect.stringContaining('ordered for symptoms') })]);
    }
  });

  it('a negative word beside a bad range is read as today', async () => {
    expect(await shown([{ ...NEGATIVE, range: 10 }], 60)).toEqual([expect.objectContaining({ printed: 'Negative', ready: true })]);
  });

  it('a symptoms cell that is text is read as in a good row', async () => {
    for (const symptoms of [' ', 'If you have ongoing symptoms, see your doctor.', 'Bleeding']) {
      const [good] = (await shown([{ ...FIT, symptoms }], 60))!;
      expect(await shown([{ ...FIT, symptoms, range: 10 }], 60)).toEqual([good]);
    }
  });

  it('a day that is no text is asked for', async () => {
    for (const day of [20261101, [DAY]]) expect(await shown([{ ...FIT, day }], 60)).toEqual([expect.objectContaining({ printed: 'Positive', day: null, ready: false })]);
  });

  it.each<[string, unknown]>([
    ['a result that is a number', [{ ...FIT, result: 5 }]], ['a result that is missing', [{ ...FIT, result: undefined, range: 10 }]],
    ['a flag alone, with a result that is a number', [{ ...FIT, result: 5, flag: 'Negative' }]],
    ['a negative with no word on "previous"', [without(NEGATIVE, 'previous')]], ['a negative with a flag that is a number', [{ ...NEGATIVE, flag: 5 }]],
    ['a word for "previous"', [{ ...FIT, previous: 'false' }]], ['null for "previous" and a bad range', [{ ...FIT, previous: null, range: 10 }]], ['a row that is text', ['FIT positive']],
    ['two current rows', [NEGATIVE, { ...FIT, range: 10 }]],
  ])('unclear, never normal: %s', async (_name, stoolTests) => {
    expect(await shown(stoolTests, 60)).toEqual(UNCLEAR);
  });

  it('nothing is made up: no list, or another stool test', async () => {
    for (const none of [undefined, null, [], [{ ...FIT, name: 'Calprotectin', result: 50 }]]) expect(await shown(none, 60)).toBeUndefined();
  });
});

describe('US-12 AC41: a letter', () => {
  it.each([5, null, ['x']])('is kept without a summary that is no text: %j', async (summary) => {
    const got = await uploaded({ ...LETTER, document: { ...LETTER.document, summary } });
    expect(got).toMatchObject({ documents: 1 });
    expect(got.status?.s === 'read' && got.status.extraction.document).toEqual(LETTER.document);
  });
  it.each(['text', ['x']])('that is %j gives no document', async (document) => {
    expect(await uploaded({ ...LETTER, document })).toMatchObject({ status: { s: 'read' }, documents: 0 });
  });
  it.each<[string, object]>([
    ['a kind', { ...LETTER, document: { ...LETTER.document, classification: 5 } }], ['a text', { ...LETTER, document: { ...LETTER.document, contentMarkdown: 5 } }],
    ['a report date', { ...LETTER, reportDate: 5 }], ['a title', { ...LETTER, document: { ...LETTER.document, title: 5 } }],
  ])('with %s that is no text fails the file', async (_name, answer) => {
    expect((await uploaded(answer)).status).toMatchObject({ s: 'failed', reason: 'server' });
  });
});

describe('US-12 AC41: an answer that holds no report fails the file', () => {
  it.each([['{}', {}], ['a list', []], ['no list of values', { ...REPORT, values: null }], ['a date that is no text', { ...REPORT, reportDate: 20261101 }], ['false for its date', { ...REPORT, reportDate: false }]])('%s', async (_name, answer) => {
    expect((await uploaded(answer)).status).toMatchObject({ s: 'failed', reason: 'server' });
  });
});
