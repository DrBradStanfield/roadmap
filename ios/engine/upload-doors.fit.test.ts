// US-13 AC31: the FIT row on the iPhone. `fits` true is an app that draws it. Synthetic values only.
import { describe, expect, it } from 'vitest';
import { setScreening } from '../../packages/health-core/src/state-edits';
import { createEmptyFile, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { uploadListPage } from '../../packages/health-core/src/upload-list-page';
import { uploadReview } from '../../packages/health-core/src/upload-review';
import { uploadSave } from '../../packages/health-core/src/upload-save';
import type { UploadState } from '../../packages/health-core/src/upload-flow';
import { NOW } from './cloud.test-helpers';
import { InboxDropbox, inboxPhone, lab, stateOf } from './inbox.test-helpers';
import { uploadSaveJson, uploadSavePlanJson, uploadStepJson, uploadUsageJson, uploadViewJson } from './upload-doors.test-helpers';

const DAY = '2026-10-02';
const stool = (result = 'Negative', more = {}) => ({ name: 'FIT', result, range: '', flag: '', day: DAY, unit: '', symptoms: '', previous: false, ...more });
const LDL = { metric: 'ldl', valueSI: 3.1, displayValue: 3.1, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' };
const NONE = { ticks: {}, testDay: null, previousDay: null, replace: {}, edits: {}, document: {} };
type Row = { fileId: string; title: string; printed?: string; line?: string; ready: boolean; day?: string | null; dayLabel?: string; pickerLine?: string;
  screening?: { checked: boolean; disabled: boolean; result?: { label: string; value: string; hint?: string; options: { value: string; label: string }[] } } };

function opened(test: object, { platform = 'phone', values = [] as object[], document = {} } = {}): UploadState {
  return { phase: 'open', platform, run: 1, started: NOW, firstRead: NOW, files: [{ id: 'f', name: 'report.pdf', bytes: 1, hash: 'h', pages: { count: 1, truncated: false },
    status: { s: 'read', choices: { ...NONE, document }, extraction: { classification: 'lab_report', reportDate: DAY, values, additionalValues: [], unrecognized: [], document: null, stoolTests: [test] } } }] } as unknown as UploadState;
}
const record = (screenings: Record<string, string> = {}, birthYear: number | null = 1966): RoadmapFile => Object.entries(screenings).reduce((f, [k, v]) => setScreening(f, k, v, '2026-01-02T00:00:00.000Z'),
  { ...createEmptyFile({ deviceId: 'phone', now: '2026-01-01T00:00:00.000Z' }), profile: birthYear === null ? {} : { birthYear } } as RoadmapFile);
const COLONOSCOPY = record({ colorectal_method: 'colonoscopy_10yr', colorectal_last_date: '2020-03', colorectal_result: 'normal' });

const view = (s: object, r = record(), fits: boolean | null = true) => JSON.parse(uploadViewJson(JSON.stringify(s), JSON.stringify(r), NOW, false, 'phone', fits ?? undefined)) as {
  fits?: Row[]; reviewed: object[]; notices: object[]; files: { rows: { status: string }[] }; done: { line: string; notSaved: string[] } | null; save: { label: string; enabled: boolean } };
const step = (s: object, event: object, fits: boolean | null = true) => {
  const answer = JSON.parse(uploadStepJson(JSON.stringify(s), JSON.stringify(event), '', 'phone', fits ?? undefined)) as { state: UploadState; reason?: string };
  return answer.reason ? answer.reason : answer.state;
};
const chose = (s: object, document: object) => step(s, { type: 'chose', id: 'f', now: NOW, change: { document } }) as UploadState;
const save = async (s: object, r = record(), fits: boolean | null = true) =>
  JSON.parse(await uploadSaveJson(JSON.stringify(s), JSON.stringify(r), '', NOW, 'phone', '{}', () => null, fits ?? undefined)) as { ok: boolean; reason?: string; record: string; outcome: Record<string, number> };
/** What the app does at Save: the page's own ready rows go back. */
const tapped = (s: UploadState, r = record()) => {
  const page = view(s, r);
  return step(s, { type: 'saveStarted', reviewed: page.reviewed, reviewedFits: page.fits?.filter((f) => f.ready).map((f) => f.fileId) }) as UploadState;
};
const colorectal = (text: string) => { const { colorectalMethod: m, colorectalLastDate: d, colorectalResult: r } = (JSON.parse(text) as { screenings: Record<string, string> }).screenings; return [m, d, r]; };

describe('US-13 AC31: an app that does not ask keeps the answers it shipped with', () => {
  it.each([null, false])('fits %s: no row, no write, and every FIT answer refused by name', async (fits) => {
    const plain = opened(stool()), at = [JSON.stringify(record()), NOW, false, 'phone'] as const;
    expect(uploadViewJson(JSON.stringify(plain), ...at, fits ?? undefined)).toBe(uploadViewJson(JSON.stringify(plain), ...at));
    expect(view(plain, record(), fits)).not.toHaveProperty('fits');
    expect((await save({ ...plain, phase: 'saving', attempt: 1 }, record(), fits)).outcome).not.toHaveProperty('labScreenings');

    expect(step(plain, { type: 'chose', id: 'f', now: NOW, change: { document: { screening: true } } }, fits)).toBe('invalid-event');
    expect(step(plain, { type: 'saveStarted', reviewed: [], reviewedFits: ['f'] }, fits)).toBe('invalid-event');
    const saving = { ...plain, phase: 'saving', attempt: 1 };
    expect(step(saving, { type: 'saved', run: 1, attempt: 1, outcome: { values: 0, documents: 0, archived: 0, labScreenings: 1 } }, fits)).toBe('invalid-event');
    for (const held of [opened(stool(), { document: { result: 'normal' } }), { ...saving, reviewedFits: ['f'] }]) {
      expect(step(held, { type: 'stop' }, fits)).toBe('invalid-state');
      expect(JSON.parse(uploadSavePlanJson(JSON.stringify(held), ...at, fits ?? undefined))).toMatchObject({ reason: 'invalid-state' });
      expect((await save({ ...held, phase: 'saving', attempt: 1 }, record(), fits)).reason).toBe('invalid-state');
    }
  });

  it('asking changes nothing for a report with no stool test', () => {
    const plain = opened({ ...stool(), name: 'Calprotectin' }, { values: [LDL] }), at = [JSON.stringify(record()), NOW, false, 'phone'] as const;
    expect(uploadViewJson(JSON.stringify(plain), ...at, true)).toBe(uploadViewJson(JSON.stringify(plain), ...at));
    expect(uploadSavePlanJson(JSON.stringify(plain), ...at, true)).toBe(uploadSavePlanJson(JSON.stringify(plain), ...at));
  });
});

describe('US-13 AC31: the row the new app draws and saves', () => {
  it.each([
    ['clear', stool(), record()], ['symptoms', stool('Negative', { symptoms: 'Bleeding' }), record()], ['no day', stool('Positive', { day: '' }), record()],
    ['unclear', stool('borderline'), record()], ['a stored colonoscopy', stool('Positive'), COLONOSCOPY],
  ])('%s: the same row as the website', (_name, test, r) => {
    const s = opened(test), web = opened(test, { platform: 'web' });
    const { fits } = uploadListPage(web, r, NOW, uploadReview(web, r, NOW), false, { age: 60 });
    expect(fits).toHaveLength(1);
    expect(view(s, r).fits).toEqual(JSON.parse(JSON.stringify(fits)));
  });

  it.each([null, 1893, 1995, 1940])('birth year %s: the record\'s own age gives no row', (year) => {
    expect(view(opened(stool()), record({}, year)).fits).toBeUndefined();
  });

  it.each([['Negative', 'normal'], ['Positive', 'abnormal']])('%s as the only tick: Save is on, no line says the file held nothing, and Done counts it', async (printed, result) => {
    const s = opened(stool(printed)), page = view(s);
    expect(page.save).toMatchObject({ enabled: true, label: 'Save 1 value' });
    expect(page.notices).toEqual([]);
    const saving = tapped(s), out = await save(saving);
    expect(out.outcome).toMatchObject({ values: 0, labScreenings: 1 });
    expect(colorectal(out.record)).toEqual(['fit_annual', DAY, result]);
    const { values, documents, archived, labScreenings } = out.outcome;
    const done = step(saving, { type: 'saved', run: 1, attempt: 1, outcome: { values, documents, archived, labScreenings } }) as UploadState;
    const last = view(done, JSON.parse(out.record) as RoadmapFile);
    expect([last.done?.line, last.notices, last.files.rows[0].status]).toEqual(['Saved 1 value.', [], 'Read']);
    expect(JSON.parse(uploadUsageJson(JSON.stringify(done)))).toEqual({ firstReadSeconds: 0, known: 0, failedFinal: 0 });
  });

  it.each([['Negative', {}], ['Positive', {}], ['Negative', { date: '2026-09-20', result: 'abnormal' }]])('%s %j saves the record the website saves', async (printed, fix) => {
    const r = record({ colorectal_method: 'not_yet_started' });
    const s = tapped(chose(opened(stool(printed), { values: [LDL] }), fix), r);
    const phone = JSON.parse((await save(s, r)).record) as RoadmapFile;
    const web = await uploadSave({ ...s, platform: 'web' }, r, NOW, false, { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {} }, { age: 60 });
    if (!web.ok) throw new Error(web.message);
    const { file } = web.commit(r);
    expect(file.labValues).toHaveLength(1);
    expect(phone.screenings).toEqual(file.screenings);
    const own = ({ id: _i, ...row }: RoadmapFile['labValues'][number]) => row;
    expect(phone.labValues.map(own)).toEqual(file.labValues.map(own));
  });

  it('unticked, or not in the list the page showed as ready, writes no screening answer', async () => {
    const unticked = chose(opened(stool()), { screening: false });
    expect(view(unticked)).toMatchObject({ save: { enabled: false }, fits: [{ ready: false, screening: { checked: false } }] });
    const saving = { ...opened(stool()), phase: 'saving', attempt: 1 };
    for (const s of [saving, { ...saving, reviewedFits: [] }, { ...unticked, phase: 'saving', attempt: 1, reviewedFits: ['f'] }]) {
      expect(colorectal((await save(s)).record)).toEqual([undefined, undefined, undefined]);
    }
  });

  it('a day picked on or before the saved one keeps the picker, says why, and a later one turns the row on again', () => {
    const r = record({ colorectal_method: 'fit_annual', colorectal_last_date: '2026-05', colorectal_result: 'normal' });
    const wrong = chose(opened(stool()), { date: '2026-04-30' });
    expect(view(wrong, r).fits).toMatchObject([{ day: '2026-04-30', dayLabel: 'Day of the test', ready: false, line: 'The test day must be later than your saved screening date.', screening: { checked: false, disabled: true } }]);
    expect(view(chose(wrong, { date: '2026-09-20' }), r).fits).toMatchObject([{ day: '2026-09-20', ready: true }]);
  });

  it('symptoms: unticked, and ticked with a blank result until the person answers', () => {
    const s = opened(stool('Negative', { symptoms: 'Bleeding' }));
    expect(view(s).fits).toMatchObject([{ ready: false, screening: { checked: false }, line: expect.stringContaining('ordered for symptoms') as string }]);
    const ticked = chose(s, { screening: true });
    expect(view(ticked).fits).toMatchObject([{ ready: false, screening: { checked: true, result: { label: 'Result', value: '' } } }]);
    expect(view(chose(ticked, { result: 'normal' })).fits).toMatchObject([{ ready: true }]);
  });

  it('a record that changed during review explains the refusal on Done', async () => {
    const out = await save(tapped(opened(stool())), COLONOSCOPY);
    expect(colorectal(out.record)).toEqual(['colonoscopy_10yr', '2020-03', 'normal']);
    expect(out.outcome.refused).toEqual([{ line: 'Your screening answers changed during review, so the FIT was not saved.' }]);
  });
});

describe('US-12 AC6a: a FIT lost on a phone redraw', () => {
  const line = 'Your screening answers changed during review, so the FIT was not saved.';
  const batch = () => opened(stool(), { values: [LDL] });
  const ready = (s: UploadState) => {
    const page = view(s);
    expect(page).not.toHaveProperty('shownFits');
    expect(page.fits).toMatchObject([{ ready: true }]);
  };
  const redraw = (s: UploadState) => {
    expect(view(s, COLONOSCOPY).fits).toBeUndefined();
    return tapped(s, COLONOSCOPY);
  };
  const done = (s: UploadState, outcome: object) => {
    if (s.phase !== 'saving') throw new Error('Expected Save');
    const last = step(s, { type: 'saved', run: s.run, attempt: s.attempt, outcome });
    if (typeof last === 'string') throw new Error(last);
    return view(last).done?.notSaved;
  };

  it.each(['first view', 'ticked again', 'retry', 'unticked', 'saved'])('%s', async path => {
    let s = batch();
    if (path === 'retry') s = step(tapped(s, COLONOSCOPY), { type: 'saveFailed', run: 1, attempt: 1, message: 'Retry' }) as UploadState;
    ready(s);
    if (path === 'unticked' || path === 'ticked again') s = chose(s, { screening: false });
    if (path === 'ticked again') {
      s = chose(s, { screening: true });
      ready(s);
    }
    const saving = path === 'saved' ? tapped(s) : redraw(s);
    const out = await save(saving, path === 'saved' ? record() : COLONOSCOPY);
    expect(out.ok).toBe(true);
    expect(out.outcome.labScreenings ?? 0).toBe(path === 'saved' ? 1 : 0);
    expect(done(saving, out.outcome)).toEqual(path === 'unticked' || path === 'saved' ? [] : [line]);
  });

  it('a late view from before the untick brings back no line', async () => {
    const before = batch();
    ready(before);
    const s = chose(before, { screening: false });
    ready(before);
    const saving = redraw(s);
    const out = await save(saving, COLONOSCOPY);
    expect(done(saving, out.outcome)).toEqual([]);
  });

  it('a different review and an older app inherit no ready rows', () => {
    const s = batch();
    ready(s);
    expect(redraw({ ...s, run: 2 })).not.toHaveProperty('shownFits');
    ready(s);
    const old = step(s, { type: 'saveStarted', reviewed: [] }, null);
    expect(old).toMatchObject({ phase: 'saving' });
    expect(old).not.toHaveProperty('shownFits');
    expect(step(old as UploadState, { type: 'saveFailed', run: 1, attempt: 1, message: 'Retry' }, null)).toMatchObject({ phase: 'saveFailed' });
  });

  it.each(['save', 'erase'])('Inbox review through %s', async action => {
    const cloud = new InboxDropbox();
    cloud.put(COLONOSCOPY);
    const p = await inboxPhone(cloud);
    const data = { ...lab(DAY), stoolTests: [stool()] };
    p.port.end = () => ({ line: JSON.stringify({ status: 200, body: { success: true, data } }), pages: { count: 1, truncated: false } });
    await p.waiting();
    const s = stateOf(await p.ask('show'));
    const engine = p.engine as typeof p.engine & {
      uploadViewJson: typeof uploadViewJson; uploadStepJson: typeof uploadStepJson; uploadSaveJson: typeof uploadSaveJson;
    };
    const draw = (state: UploadState, r: RoadmapFile) => {
      const text = engine.uploadViewJson(JSON.stringify(state), JSON.stringify(r), NOW, true, 'phone', true, true);
      return JSON.parse(text) as ReturnType<typeof view>;
    };
    const send = (state: UploadState, event: object) => {
      const text = engine.uploadStepJson(JSON.stringify(state), JSON.stringify(event), JSON.stringify(COLONOSCOPY), 'phone', true, true);
      return (JSON.parse(text) as { state: UploadState }).state;
    };
    expect(draw(s, record()).fits).toMatchObject([{ ready: true }]);
    const page = draw(s, COLONOSCOPY);
    expect(page.fits).toBeUndefined();
    const saving = send(s, { type: 'saveStarted', reviewed: page.reviewed });
    if (action === 'erase') {
      await p.engine.cloudErase(null, NOW, () => '');
      expect(p.port.list).toBeNull();
      expect(p.port.originals.size).toBe(0);
      expect(send(saving, { type: 'discard' })).toEqual({ phase: 'choosing', run: s.run, platform: 'phone' });
      return;
    }
    const out = JSON.parse(await engine.uploadSaveJson(JSON.stringify(saving), '', p.erase, NOW, 'phone', '{}', () => null, true, true)) as { outcome: object };
    const last = send(saving, { type: 'saved', run: s.run, attempt: 1, outcome: out.outcome });
    expect(draw(last, COLONOSCOPY).done?.notSaved).toEqual([line]);
  });
});
