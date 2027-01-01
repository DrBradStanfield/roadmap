// US-13 AC33: a letter's screening row on the iPhone. `letters` true is an app that draws it. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { setScreening } from '../../packages/health-core/src/state-edits';
import { createEmptyFile, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import type { UploadState } from '../../packages/health-core/src/upload-flow';
import { uploadListPage, type FitLine } from '../../packages/health-core/src/upload-list-page';
import { uploadReview } from '../../packages/health-core/src/upload-review';
import { uploadSave } from '../../packages/health-core/src/upload-save';
import { NOW } from './cloud.test-helpers';
import { uploadSaveJson, uploadSavePlanJson, uploadStepJson, uploadViewJson } from './upload-doors.test-helpers';

const DAY = '2026-10-02';
const NONE = { ticks: {}, testDay: null, previousDay: null, replace: {}, edits: {}, document: {} };
type Args = [fits?: boolean, letters?: boolean];
const NEW: Args = [true, true];
/** Every app that draws no letter's row: before the FIT row, with it, and one naming `letters` without `fits`. */
const OLD: Args[] = [[], [false], [true], [true, false], [false, true], [undefined, true]];

const read = (id: string, extraction: object, document = {}) => ({ id, name: `${id}.pdf`, bytes: 1, hash: `h-${id}`, pages: { count: 1, truncated: false }, status: { s: 'read', choices: { ...NONE, document }, extraction } });
const scan = (screeningType: string, scanType: string | undefined, documentDate: string | null) => ({
  classification: 'scan_result', reportDate: null, values: [], additionalValues: [], unrecognized: [],
  document: { classification: 'scan_result', title: 'Invented scan', documentDate, contentMarkdown: 'Invented.', metadata: { screeningType, ...(scanType && { scanType }) } },
});
const FIT = { classification: 'lab_report', reportDate: DAY, values: [], additionalValues: [], unrecognized: [], document: null,
  stoolTests: [{ name: 'FIT', result: 'Negative', range: '', flag: '', day: DAY, unit: '', symptoms: '', previous: false }] };
const opened = (files: object[], platform = 'phone') => ({ phase: 'open', platform, run: 1, started: NOW, firstRead: NOW, files }) as unknown as UploadState;
const colonoscopy = (document = {}, date: string | null = DAY) => opened([read('f', scan('colorectal', 'colonoscopy', date), document)]);

const record = (screenings: Record<string, string> = {}, birthYear: number | null = 1966): RoadmapFile => Object.entries(screenings).reduce((f, [k, v]) => setScreening(f, k, v, '2026-01-02T00:00:00.000Z'),
  { ...createEmptyFile({ deviceId: 'phone', now: '2026-01-01T00:00:00.000Z' }), profile: birthYear === null ? {} : { birthYear, sex: 'female' } } as RoadmapFile);

const viewText = (s: object, r: RoadmapFile, app: Args) => uploadViewJson(JSON.stringify(s), JSON.stringify(r), NOW, false, 'phone', ...app);
const view = (s: object, r = record(), app = NEW) => JSON.parse(viewText(s, r, app)) as { reviewed: object[]; fits?: FitLine[]; letters?: FitLine[]; save: { label: string } };
const planText = (s: object, r: RoadmapFile, app: Args) => uploadSavePlanJson(JSON.stringify(s), JSON.stringify(r), NOW, false, 'phone', ...app);
const step = (s: object, event: object, app = NEW) => {
  const answer = JSON.parse(uploadStepJson(JSON.stringify(s), JSON.stringify(event), '', 'phone', ...app)) as { state: UploadState; reason?: string };
  return answer.reason ?? answer.state;
};
const chose = (s: object, document: object) => step(s, { type: 'chose', id: 'f', now: NOW, change: { document } }) as UploadState;
const save = async (s: object, r = record(), app = NEW) =>
  JSON.parse(await uploadSaveJson(JSON.stringify(s), JSON.stringify(r), '', NOW, 'phone', '{}', () => null, ...app)) as { ok: boolean; reason?: string; record: string; outcome: Record<string, unknown> };
const ready = (rows?: FitLine[]) => rows?.filter((r) => r.ready).map((r) => r.fileId);
it('US-83 AC20 sends the saved document blocks for review', () => {
  const letter = scan('colorectal', 'colonoscopy', DAY);
  letter.document.contentMarkdown = '# Results\n\n| A | B |\n|---|---|\n| X | Y |';
  const plan = JSON.parse(planText(opened([read('f', letter)]), record(), NEW));
  expect(plan.documents[0].fields.blocks).toMatchObject([{ kind: 'heading' }, { kind: 'table' }]);
});

/** What the app does at Save: the page's own ready rows go back. */
const tapped = (s: UploadState, r = record()) => {
  const page = view(s, r);
  return step(s, { type: 'saveStarted', reviewed: page.reviewed, reviewedFits: ready(page.fits), reviewedLetters: ready(page.letters) }) as UploadState;
};
const answered = (text: string, id = 'colorectal') => { const s = (JSON.parse(text) as { screenings: Record<string, string> }).screenings; return [s[`${id}Method`], s[`${id}LastDate`], s[`${id}Result`]]; };
const plain = (text: string) => { const { screenings } = JSON.parse(text) as { screenings: Record<string, unknown> }; return Object.keys(screenings).filter((k) => k.endsWith('LastDate')); };

describe('US-13 AC33: an app that draws no letter\'s row never sees or saves one', () => {
  // The same letter with no screening named is what an installed app was always answered.
  const unnamed = (document = {}) => { const s = JSON.parse(JSON.stringify(colonoscopy(document))) as { files: Array<{ status: { extraction: { document: { metadata: object } } } }> }; s.files[0].status.extraction.document.metadata = {}; return s; };

  it.each(OLD)('fits %s, letters %s: the view, plan and Save of a letter that names a screening', async (...app) => {
    const letter = colonoscopy();
    expect(viewText(letter, record(), app)).toBe(viewText(unnamed(), record(), app));
    expect(view(letter, record(), app)).not.toHaveProperty('letters');
    expect(planText(letter, record(), app)).not.toContain('"screening"');
    const out = await save({ ...letter, phase: 'saving', attempt: 1 }, record(), app);
    expect([out.ok, plain(out.record)]).toEqual([true, []]);
    expect(out.outcome).toMatchObject({ documents: 1 });
    expect(out.outcome).not.toHaveProperty('screenings');
  });

  it('an app with the FIT row alone: a letter answered all the way still writes nothing, beside a FIT it does draw', async () => {
    const both = opened([read('f', scan('breast', 'mammogram', DAY), { screening: true, result: 'normal' }), read('fit', FIT)]);
    const page = view(both, record(), [true]);
    expect(page).not.toHaveProperty('letters');
    const saving = step(both, { type: 'saveStarted', reviewed: page.reviewed, reviewedFits: ready(page.fits) }, [true]) as UploadState;
    const out = await save(saving, record(), [true]);
    expect(answered(out.record)).toEqual(['fit_annual', DAY, 'normal']);
    expect(plain(out.record)).toEqual(['colorectalLastDate']);
  });

  it.each(OLD)('fits %s, letters %s: a list of letters is refused by name, on the event and in the state', async (...app) => {
    const saving = { ...colonoscopy(), phase: 'saving', attempt: 1, reviewedLetters: ['f'] };
    expect(step(colonoscopy(), { type: 'saveStarted', reviewed: [], reviewedLetters: ['f'] }, app)).toBe('invalid-event');
    expect(step(saving, { type: 'stop' }, app)).toBe('invalid-state');
    expect(JSON.parse(viewText(saving, record(), app))).toMatchObject({ reason: 'invalid-state' });
    expect(JSON.parse(planText(saving, record(), app))).toMatchObject({ reason: 'invalid-state' });
    expect((await save(saving, record(), app)).reason).toBe('invalid-state');
  });

  it('asking changes nothing for a letter that names no screening', () => {
    expect(viewText(unnamed(), record(), NEW)).toBe(viewText(unnamed(), record(), []));
    expect(planText(unnamed(), record(), NEW)).toBe(planText(unnamed(), record(), []));
  });
});

const HELD = {
  nothing: record(), fit: record({ colorectal_method: 'fit_annual', colorectal_last_date: '2024-05', colorectal_result: 'normal' }),
  abnormal: record({ colorectal_method: 'colonoscopy_10yr', colorectal_last_date: '2024-05', colorectal_result: 'abnormal' }),
  undatedAbnormal: record({ colorectal_method: 'colonoscopy_10yr', colorectal_result: 'abnormal' }),
  noAge: record({}, null), young: record({}, 1996),
};

describe('US-13 AC33: the row the new app draws and saves is the website\'s', () => {
  const cases = Object.keys(HELD).flatMap((held) => [{}, { result: 'normal' }, { result: 'abnormal' }, { result: 'awaiting' }, { screening: false, result: 'normal' }, { screening: true, result: 'normal' }, { date: null }, { date: '2026-09-20', result: 'normal' }]
    .flatMap((fix) => [DAY, '2026-06', null].map((date) => [held as keyof typeof HELD, fix, date] as const)));
  it.each(cases)('%s stored, %j, dated %s', async (held, fix, date) => {
    const r = HELD[held], s = colonoscopy(fix, date), web = { ...s, platform: 'web' } as UploadState;
    const person = { age: held === 'noAge' ? undefined : held === 'young' ? 30 : 60, sex: 'female' as const };
    const [theirs] = uploadListPage(web, r, NOW, uploadReview(web, r, NOW), false, person).letters;
    const ours = view(s, r).letters?.[0];
    expect({ screening: ours?.screening, line: ours?.line }).toEqual(JSON.parse(JSON.stringify({ screening: theirs.screening, line: theirs.line })));
    if (ours?.screening) expect(ours.title).toBe(ours.screening.lead + ours.screening.type + ours.screening.tail);

    const phone = await save(tapped(s, r), r);
    const saved = await uploadSave({ ...web, phase: 'saving', attempt: 1 } as UploadState, r, NOW, false, { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {} }, person);
    if (!saved.ok) throw new Error(saved.message);
    const { file, outcome } = saved.commit(r);
    expect((JSON.parse(phone.record) as RoadmapFile).screenings).toEqual(file.screenings);
    // A row drawn ready is written, and one that is not writes nothing.
    expect(outcome.screenings ?? 0).toBe(ours?.ready ? 1 : 0);
  });

  it('first drawn: ticked with its date, the Result blank and nothing to write until it is answered', () => {
    expect(view(colonoscopy()).letters).toEqual([{ fileId: 'f', title: 'Update colorectal screening date to 2 Oct 2026', ready: false, day: DAY, dayLabel: 'Document date', pickerLine: 'Set the date',
      screening: { lead: 'Update ', type: 'colorectal', tail: ' screening date to 2 Oct 2026', checked: true, disabled: false,
        result: { label: 'Result', value: '', hint: expect.stringContaining('Without a result, this date is not updated.') as string, options: expect.any(Array) as unknown[] } } }]);
    expect(view(chose(colonoscopy(), { result: 'normal' })).letters).toMatchObject([{ ready: true }]);
  });

  it('a month alone, or no date, leaves the day to pick', () => {
    expect(view(colonoscopy({}, '2026-06')).letters).toMatchObject([{ day: null, pickerLine: 'Set the date', title: 'Update colorectal screening date to Jun 2026' }]);
    expect(view(colonoscopy({}, null)).letters).toMatchObject([{ day: null, ready: false, screening: { checked: false, disabled: true } }]);
  });

  it('a tick the page did not show as ready writes nothing', async () => {
    const saving = { ...colonoscopy({ result: 'normal' }), phase: 'saving', attempt: 1 };
    for (const s of [saving, { ...saving, reviewedLetters: [] }, { ...saving, reviewedLetters: ['other'] }]) expect(plain((await save(s)).record)).toEqual([]);
    expect(answered((await save({ ...saving, reviewedLetters: ['f'] })).record)).toEqual(['colonoscopy_10yr', DAY, 'normal']);
  });

  it('a letter left out of the list does not silence the line for a FIT that was not saved', async () => {
    const s = { ...opened([read('f', scan('colorectal', 'colonoscopy', DAY), { screening: false }), read('fit', FIT)]), phase: 'saving', attempt: 1, reviewedFits: ['fit'], reviewedLetters: [] };
    const out = await save(s, record({ colorectal_method: 'colonoscopy_10yr', colorectal_last_date: '2020-03', colorectal_result: 'normal' }));
    expect(out.outcome.refused).toEqual([{ line: expect.stringContaining('the FIT was not saved') as string }]);
  });
});

it('US-13 AC33: a letter the page says changes nothing is not ready, and stays unwritten when a follow-up month lands before Save', async () => {
  const before = record({ breast_frequency: 'annual', breast_last_date: '2024-05', breast_result: 'abnormal', breast_followup_status: 'completed' });
  const letter = chose(opened([read('f', scan('breast', 'mammogram', DAY))]), { result: 'normal' });
  expect(view(letter, before).letters).toMatchObject([{ ready: false, screening: { result: { hint: expect.stringMatching(/^This letter does not change your screening answers\./) } } }]);
  const saving = tapped(letter, before);
  const out = await save(saving, setScreening(before, 'breast_followup_date', '2024-06', '2026-09-30T00:00:00.000Z'));
  const { breastLastDate, breastResult } = (JSON.parse(out.record) as { screenings: Record<string, string> }).screenings;
  expect([out.ok, breastLastDate, breastResult]).toEqual([true, '2024-05', 'abnormal']);
});

it.each(['2024-05-01', '2024-04-30'])('US-13 AC33: picking %s keeps the letter editable only on a phone that asks for it', async (date) => {
  const r = record({ colorectal_method: 'colonoscopy_10yr', colorectal_last_date: '2024-05' });
  const letter = chose(colonoscopy({ result: 'normal' }), { date });
  expect(view(letter, r).letters).toMatchObject([{
    day: date, dayLabel: 'Document date', pickerLine: 'Set the date', ready: false,
    screening: { checked: false, disabled: true, result: null },
    line: 'The document date must be later than your saved screening date.',
  }]);
  expect(answered((await save(tapped(letter, r), r)).record)[1]).toBe('2024-05');
  expect(view(chose(letter, { date: DAY }), r).letters).toMatchObject([{ ready: true, screening: { checked: true, disabled: false } }]);
  expect(view(colonoscopy({}, date), r).letters).toBeUndefined();
  expect(view(letter, r, [true]).letters).toBeUndefined();
  const web = { ...letter, platform: 'web' } as UploadState;
  const [row] = uploadListPage(web, r, NOW, uploadReview(web, r, NOW), false, { age: 60, sex: 'female' }).letters;
  expect([row.screening, row.line]).toEqual([undefined, undefined]);
});
