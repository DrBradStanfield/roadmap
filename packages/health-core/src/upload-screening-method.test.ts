/** US-13 AC6a: a ticked letter's date, result and method are written together, or not at all. Synthetic values only. */
import { expect, it } from 'vitest';
import { inboxReview } from './inbox-review';
import { EMPTY, NOW } from './import-review.test-helpers';
import type { UnifiedExtractionResult } from './lab-extraction';
import { mergeFiles } from './merge';
import { computePlan } from './plan';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule } from './reminder-schedule';
import type { RoadmapFile } from './roadmap-file';
import { ruleOf, type ScreeningId } from './screening-rules';
import { agreedAnswerCounts, screeningFieldName } from './file-inputs';
import { setScreening } from './state-edits';
import { NO_CHOICES, type DocumentFix } from './upload-choices';
import type { ScreeningPerson } from './upload-screening';
import { initialUpload, transition, type UploadFile, type UploadState } from './upload-flow';
import { screeningForm } from './input-form';
import { uploadListPage } from './upload-list-page';
import { uploadReview } from './upload-review';
import { uploadView } from './upload-view';
import { uploadSave } from './upload-save';

type Letter = { type: ScreeningId; scan?: unknown; day?: string; fix?: DocumentFix };
const PERSON: { age?: number; sex?: 'male' | 'female' } = { age: 62, sex: 'female' };
const RECORD = [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']].reduce((f, [k, v]) => saveRecordScreening(f, k, v, NOW),
  { ...EMPTY, profile: { ...EMPTY.profile, sex: 'female', birthYear: 1964, birthMonth: 4, heightCm: 165 } } as RoadmapFile);

const extraction = ({ type, scan, day = '2026-10-20' }: Letter): UnifiedExtractionResult => ({
  classification: 'scan_result', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: { classification: 'scan_result', title: 'Synthetic scan', documentDate: day, contentMarkdown: 'Synthetic', metadata: { screeningType: type, ...(scan === undefined ? {} : { scanType: scan }) } } });
const files = (letters: Letter[]): UploadFile[] => letters.map((l, i) => ({ id: `f${i}`, name: `f${i}.pdf`, bytes: 1, hash: `h${i}`, pages: { count: 1, truncated: false },
  status: { s: 'read', extraction: extraction(l), choices: { ...NO_CHOICES, document: { result: 'normal', ...l.fix } } } }));
const saving = (picked: UploadFile[]): UploadState => ({ phase: 'saving', platform: 'web', run: 1, files: picked, reviewedFits: picked.filter(f => f.status.s === 'read' && f.status.extraction.stoolTests).map(f => f.id), started: NOW, firstRead: NOW, attempt: 1 });
async function commit(s: UploadState, record = RECORD, at = record, person: ScreeningPerson = PERSON) {
  let n = 0; const out = await uploadSave(s, record, NOW, false, { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {}, now: () => NOW, newId: () => `id-${n++}` }, person); if (!out.ok) throw new Error(out.reason); return out.commit(at);
}
const save = async (...args: Parameters<typeof commit>) => (await commit(...args)).file;
const web = (letters: Letter[], record = RECORD, person = PERSON) => save(saving(files(letters)), record, record, person);
const field = (f: RoadmapFile, key: string) => (f.screenings as unknown as Record<string, unknown>)[screeningFieldName(key)];
const held = (f: RoadmapFile, type: ScreeningId) => [ruleOf(type).choice.key, ruleOf(type).dateKey!, ruleOf(type).result!.key].map((k) => field(f, k) || null);
const cards = (f: RoadmapFile, type: ScreeningId) => computePlan(f, new Date(NOW)).results.suggestions.map((s) => s.id).filter((id) => id.startsWith(`screening-${type}`));
const page = (l: Letter, record = RECORD, person = PERSON, s = { ...saving(files([l])), phase: 'open' } as UploadState) => uploadListPage(s, record, NOW, uploadReview(s, record, NOW), false, person).letters[0];
const box = (l: Letter, record = RECORD) => page(l, record).screening;
const [ONLY, KEPT, FOLLOWUP, NORMAL, NEWER] = ['Only this date is updated. Your stored result and follow-up answers stay as they are. If this is a newer test and the result was abnormal, talk to your doctor.', 'This letter does not change your screening answers.', ' If it is the report from your follow-up, update the follow-up questions.', ' If it is a newer screening test and the result was normal, enter its date and result in the screening questions.', ' If it is a newer test and the result was abnormal, talk to your doctor.'];
const DAY = '2026-10-20', answers = (type: ScreeningId, method: string, date: string, more: Record<string, string> = {}) => Object.entries({ [ruleOf(type).choice.key]: method, [`${type}_last_date`]: date, ...more }).reduce((f, [k, v]) => setScreening(f, k, v, NOW), RECORD);

// What the reader says, the method it sets, and the stored methods it may be the same test as.
const LETTERS: Array<[ScreeningId, string | undefined, string | null, string[]]> = [
  ['colorectal', 'colonoscopy', 'colonoscopy_10yr', ['colonoscopy_10yr']], ['breast', 'mammogram', 'annual', ['annual', 'biennial']], ['lung', 'ct', null, ['annual_ldct']], ['dexa', 'dexa', 'dexa_scan', ['dexa_scan']],
  ...(['other', undefined] as const).flatMap((none): Array<[ScreeningId, string | undefined, null, string[]]> => [
    ['colorectal', none, null, ['fit_annual', 'other']], ['cervical', none, null, ['hpv_every_5yr', 'hpv_self_every_3yr', 'cotest_every_5yr', 'pap_every_3yr', 'other']], ['breast', none, null, []], ['lung', none, null, []], ['dexa', none, null, []]]),
];
const NAMED = LETTERS.filter((l) => l[2] !== null) as Array<[ScreeningId, string, string, string[]]>;
for (const scan of ['colonoscopy', 'mri', 'ct', 'dexa', 'mammogram', 'ultrasound', 'xray', 'echocardiogram', 'Colonoscopy'])
  for (const type of ['colorectal', 'breast', 'cervical', 'lung', 'dexa'] as const) if (!LETTERS.some((l) => l[0] === type && l[1] === scan)) LETTERS.push([type, scan, null, []]);

it('US-13 AC6a: each screening, scan type, stored method and answer: the date, result and method are written together or not at all', async () => {
  for (const [type, scan, sets, same] of LETTERS) for (const stored of ['', ...ruleOf(type).choice.options.map((o) => o.value), 'a_later_method']) {
    const { choice, notStarted, result } = ruleOf(type), record = stored ? setScreening(RECORD, choice.key, stored, NOW) : RECORD, takes = ['', notStarted, ...same].includes(stored);
    for (const answer of ['', 'awaiting', 'junk', ...result!.options.map((o) => o.value)]) {
      const name = `${type} ${scan} over ${stored}, ${answer}`, letter = { type, scan, fix: { result: answer } }, f = await web([letter], record), known = !['', 'awaiting', 'junk'].includes(answer), started = !['', notStarted].includes(stored || sets || ''), finding = result!.options.find((o) => o.value === answer)?.followup;
      expect(box(letter, record)?.checked, name).toBe(takes ? true : undefined); if (takes) expect(!box(letter, record)!.result!.hint, name).toBe(known);
      if (!takes || !known) { expect(f.screenings, name).toBe(record.screenings); continue; }
      expect(held(f, type), name).toEqual([stored || sets, DAY, answer]);
      expect(Math.max(...Object.values(f.screenings.fieldStamps!).map((c) => c.lamport!)), name).toBeLessThanOrEqual(f.screenings.lamport!);
      if (stored) expect(f.screenings.fieldStamps![screeningFieldName(choice.key)]).toEqual(record.screenings.fieldStamps![screeningFieldName(choice.key)]);
      expect(cards(f, type), name).toEqual([`screening-${type}${!started ? '' : finding ? '-followup' : '-upcoming'}`]);
    }
  }
});

it('US-13 AC6a: the question is the form\'s own, label and options, and an Inbox review saves the same', async () => {
  for (const [type, scan, method] of NAMED) {
    const asked = screeningForm(62, 'female', { ...answers(type, method, DAY).screenings } as Parameters<typeof screeningForm>[2]).flatMap((s) => s.groups).flatMap((g) => g.fields).find((f) => 'key' in f && f.key === `${type}_result`);
    expect(asked).toMatchObject({ label: box({ type, scan })!.result!.label, options: box({ type, scan })!.result!.options }); const result = { extraction: extraction({ type, scan }), pages: null, bytes: 1, at: NOW }, sha256 = 'a'.repeat(64), event = inboxReview({ phase: 'reviewing', book: { account: 'one', erase: '[0,null]', entries: [{ sha256, status: 'waiting', file: { name: 'a.pdf' }, result }] }, originals: { [sha256]: false } } as unknown as Parameters<typeof inboxReview>[0]);
    const open = transition(initialUpload('web'), event).state, id = 'files' in open ? open.files[0].id : '', chosen = transition(open, { type: 'chose', id, change: { document: { result: 'normal' } }, now: NOW }).state;
    for (const [state, want] of [[open, [null, null, null]], [chosen, [method, DAY, 'normal']]] as const) expect(held(await save(transition(state, { type: 'saveStarted' }).state), type)).toEqual(want);
    expect(computeReminderSchedule(await web([{ type, scan }]), new Date(NOW)).some((i) => i.category === `screening_${type}`)).toBe(true);
  }
});

it.each([...NAMED, ['cervical', 'other', 'hpv_every_5yr'], ['lung', 'ct', 'annual_ldct'], ['colorectal', 'other', 'fit_annual'], ['breast', 'mammogram', 'biennial']] as Array<[ScreeningId, string, string]>)('US-13 AC6a: %s, %s over %s: while an abnormal result is stored, a letter is taken only from the month the next test is due, for breast and lung, and the review says when it is not', async (type, scan, method) => {
  const plan = (f: RoadmapFile) => computePlan(f, new Date(NOW)).results.suggestions.filter((s) => s.id.startsWith(`screening-${type}`)).map((s) => [s.title, s.description]);
  const chain = (result: string, status: string, done = '') => answers(type, method, '2026-03', { [`${type}_result`]: result, [`${type}_followup_status`]: status, [`${type}_followup_date`]: done, ...(type === 'colorectal' && done ? { colorectal_followup_interval_years: '3' } : {}) }), { options } = ruleOf(type).result!, bad = options.find((o) => o.followup)!.value;
  // "a_later_status" is a word this build cannot read, so its plan still says Organize.
  for (const [status, done] of [['', ''], ['not_organized', ''], ['scheduled', '2026-09'], ['completed', ''], ['completed', '2026-10'], ['completed', '2026-09'], ['a_later_status', '']]) for (const { value: result } of options) {
    const record = chain(bad, status, done), f = await web([{ type, scan, fix: { result } }], record);
    expect.soft([plan(f), box({ type, scan }, record), page({ type, scan }, record).line, f.screenings], `${status} ${done}, ${result}`).toEqual([plan(record), undefined, KEPT + FOLLOWUP + NEWER, record.screenings]);
  }
  // Brad, 2027-01-01: mammograms are due in September even with reminders off. Other cards keep October.
  const start = method === 'biennial' ? '2024' : '2025', chainOf = (done: string, status = 'completed') => answers(type, method, `${start}-09-20`, { [`${type}_result`]: bad, [`${type}_followup_status`]: status, [`${type}_followup_date`]: done, ...(type === 'colorectal' ? { colorectal_followup_interval_years: '1' } : {}) }), due = { ...chainOf(`${start}-10`), reminderPreferences: [{ category: `screening_${type}`, enabled: false, updatedAt: NOW }] } as RoadmapFile, unborn = { ...due, profile: { ...due.profile, birthYear: undefined } } as unknown as RoadmapFile, late = { type, scan, day: '2026-10-28' }, restarts = ['breast', 'lung'].includes(type);
  for (const [name, record, letters, want] of [
    ['due month', due, [{ type, scan }], 'normal'], ['a finding, and a later normal letter', due, [late, { type, scan, fix: { result: bad } }], bad], ['before either month', due, [{ type, scan, day: '2026-08-31' }], null], ['routine month', due, [{ type, scan, day: '2026-09-30' }], type === 'breast' ? 'normal' : null], ['no month in the plan', unborn, [{ type, scan }], null], ['a scan of another kind', due, [{ type, scan: 'xray' }], null],
    ['no line: a letter no later than the stored test', due, [{ type, scan, day: `${start}-09-01` }], null], ['no line: another kind of scan, nothing abnormal stored', chain('normal', ''), [{ type, scan: 'xray' }], null], ...['', 'not_organized', 'scheduled', 'a_later_status'].map((status) => [`follow-up "${status}"`, chainOf(`${start}-10`, status), [{ type, scan }], null]),
    ...['', `${start}-13`].map((done) => [`follow-up date "${done}"`, chainOf(done), [{ type, scan }], null]),
    ['a follow-up in the month of the test', chainOf(`${start}-09`), [{ type, scan }], 'normal'], ['no step: an abnormal test after the follow-up', chainOf(`${start}-08`), [{ type, scan }], null], ['a month with no day', due, [{ type, scan, day: '2026-10' }], 'normal'], ['no line: no letter date', due, [{ type, scan, day: 'junk' }], null]] as Array<[string, RoadmapFile, Letter[], string | null]>) {
    const f = await web(letters, record), line = name.startsWith('no line') ? undefined : KEPT + (type === 'colorectal' && name.startsWith('no step') ? '' : FOLLOWUP) + (want && type !== 'colorectal' && !name.startsWith('no step') ? NORMAL : '') + NEWER;
    // No usable follow-up month: the result is asked, and "normal" changes nothing (US-07 AC1n).
    if (restarts && name.startsWith('follow-up date')) expect.soft([f.screenings, box(letters[0], record)?.result?.hint, page(letters[0], record).line], name).toEqual([record.screenings, KEPT + FOLLOWUP + NORMAL + NEWER, undefined]);
    else if (want === null || !restarts) expect.soft([f.screenings, box(letters[0], record), page(letters[0], record).line], name).toEqual([record.screenings, undefined, line]);
    else expect.soft([held(f, type), field(f, `${type}_followup_status`) || '', String(field(f, `${type}_followup_date`) || '').replace(/.*-13$/, ''), cards(f, type)], name).toEqual([[method, letters.at(-1)!.day ?? DAY, want], '', '', [`screening-${type}-${want === bad ? 'followup' : 'upcoming'}`]]);
  }
  // A completed follow-up a merge left beside a normal result never answers a new finding, and a later Save keeps the finding.
  const f = await web([{ type, scan, fix: { result: bad } }], chain('normal', 'completed', '2026-10')); expect([field(f, `${type}_followup_status`) || '', field(f, `${type}_followup_date`) || '', cards(f, type), (await web([late], f)).screenings]).toEqual(['', '', [`screening-${type}-followup`], f.screenings]);
});

// The cards for a follow-up not organized, one completed in a month before the letter's, and one completed with no month before the letter gave the test's date. A row with fewer pins the date alone for the rest; '' is no card.
it('US-13 AC6a: over an abnormal result with no last date a letter writes its date alone, whatever its test or answer, and the follow-up card and reminder come back', async () => {
  for (const [type, method, own, age, sex, packs, ...want] of [
    ['colorectal', 'fit_annual', 'other', 62, 'male', '30', 'urgent Organize colonoscopy', 'info Colorectal screening up to date', 'attention Add your colonoscopy date'], ['colorectal', 'colonoscopy_10yr', 'colonoscopy', 76, 'male', '30'],
    ['breast', 'annual', 'mammogram', 62, 'female', '30', 'urgent Organize diagnostic imaging/biopsy', 'urgent Organize diagnostic imaging/biopsy', 'urgent Organize diagnostic imaging/biopsy'], ['cervical', 'hpv_every_5yr', 'other', 62, 'female', '30', 'urgent Organize colposcopy', 'urgent Organize colposcopy', 'urgent Organize colposcopy'],
    ['cervical', 'pap_every_3yr', undefined, 66, 'female', '30'], ['lung', 'annual_ldct', 'ct', 62, 'male', '30', 'urgent Organize follow-up imaging', 'urgent Organize follow-up imaging', 'urgent Organize follow-up imaging'], ['lung', 'annual_ldct', 'ct', 81, 'male', '30', 'urgent Organize follow-up imaging'],
    ['lung', 'annual_ldct', 'ct', 62, 'female', '19', 'urgent Organize follow-up imaging'], ['dexa', 'dexa_scan', 'dexa', 62, 'female', '30', 'urgent Organize treatment review', 'info DEXA screening up to date', 'info Bone density scan up to date'], ['dexa', 'dexa_scan', 'dexa', 59, 'male', '30', '', '', ''],
  ] as Array<[ScreeningId, string, string | undefined, number, 'male' | 'female', string, ...string[]]>) for (const [i, status, done] of [[0, '', ''], [0, 'not_organized', ''], [1, 'completed', '2025-10'], [2, 'completed', '']] as const) for (const stored of ['', ...ruleOf(type).choice.options.map((o) => o.value)]) for (const none of ['', '2026-02-30', '2027-03']) {
    const bad = ruleOf(type).result!.options.find((o) => o.followup)!.value, record = { ...answers(type, stored, none, { [`${type}_result`]: bad, [`${type}_followup_status`]: status, [`${type}_followup_date`]: done, lung_pack_years: packs }), profile: { ...RECORD.profile, sex, birthYear: 2026 - age } } as RoadmapFile;
    for (const scan of [own, 'xray']) for (const result of ['', 'normal', bad]) {
      const letter = { type, scan, fix: { result } }, f = await web([letter], record, { age, sex }), { screening, line } = page(letter, record, { age, sex }), name = `${type} ${age} ${packs}, ${stored}, ${status} ${done}, "${none}", ${scan} ${result}`;
      if (stored === method && i < want.length) expect([computePlan(f, new Date(NOW)).results.suggestions.filter((s) => s.id.startsWith(`screening-${type}`)).map((s) => `${s.priority} ${s.title}`), i > 0 || computeReminderSchedule(f, new Date(NOW)).some((r) => r.category === `screening_${type}`)], name).toEqual([want[i] ? [want[i]] : [], i > 0 || !!want[0]]);
      expect([f.screenings, screening?.checked, screening?.result, line], name).toEqual([setScreening(record, `${type}_last_date`, DAY, NOW).screenings, true, null, ONLY]);
    }
  }
  expect(page({ type: 'breast', scan: 'mammogram' }, answers('breast', 'annual', '', { breast_result: 'normal' })).screening?.result?.value, 'a normal result with no last date: the question stays').toBe('normal');
  // Two letters in one Save, on a page that read the abnormal result or did not: the latest date, though the older one is a finding and the later one would be taken after it.
  const none = answers('breast', 'annual', '', { breast_result: 'abnormal', breast_followup_status: 'completed', breast_followup_date: '2023-10' }), old: Letter = { type: 'breast', scan: 'mammogram', day: '2023-09-15', fix: { result: 'abnormal' } }, late: Letter = { type: 'breast', scan: 'mammogram' };
  for (const seen of [none, RECORD]) for (const pair of [[old, late], [late, old]]) expect((await save(saving(files(pair)), seen, none)).screenings).toEqual(setScreening(none, 'breast_last_date', DAY, NOW).screenings);
  const dated = setScreening(none, 'breast_last_date', '2023-09', NOW); // A last date saved elsewhere before the Save, an unticked box and a removed date write nothing.
  expect((await save(saving(files([late])), none, dated)).screenings).toBe(dated.screenings);
  for (const fix of [{ screening: false }, { date: null }]) expect([(await web([{ ...late, fix }], none)).screenings, page({ ...late, fix }, none).screening?.checked, page({ ...late, fix }, none).line]).toEqual([none.screenings, false, undefined]);
});

// The form keeps a month and a letter has a day, so a letter of the stored month may be that test's own.
it.each([
  ['colorectal', 'fit_annual', 'other', 'colonoscopy'], ['breast', 'annual', 'mammogram', 'diagnostic imaging/biopsy'], ['cervical', 'hpv_every_5yr', 'other', 'colposcopy'], ['lung', 'annual_ldct', 'ct', 'follow-up imaging'], ['dexa', 'dexa_scan', 'dexa', 'treatment review'],
] as Array<[ScreeningId, string, string, string]>)('US-13 AC6a, US-07 AC1l: %s: after "Not having it", only a letter of the same test from a later month is taken, for its date alone, and the urgent card is back', async (type, method, scan, name) => {
  const bad = ruleOf(type).result!.options.find((o) => o.followup)!.value, record = answers(type, method, '2023-09', { [`${type}_result`]: bad, [`${type}_followup_status`]: 'agreed_not_having' }), dated = (day: string) => setScreening(record, `${type}_last_date`, day, NOW).screenings;
  const plan = (f: RoadmapFile) => computePlan(f, new Date(NOW)).results.suggestions.filter((s) => s.id.startsWith(`screening-${type}`)).map((s) => `${s.priority} ${s.title}`), calm = `info ${type === 'breast' ? 'Diagnostic imaging or biopsy' : name[0].toUpperCase() + name.slice(1)}: decided with your doctor`;
  const again = 'Only this date is updated. Your stored result stays as it is. Your answer "Not having it" was for the date stored before, so it no longer counts. If this is a newer test and the result was abnormal, talk to your doctor.';
  for (const result of ['', 'normal', bad]) {
    for (const day of ['2023-10-01', DAY]) {
      const letter = { type, scan, day, fix: { result } }, f = await web([letter], record), { screening, line } = page(letter, record);
      expect([f.screenings, screening?.checked, screening?.result, line, plan(f), held(f, type)], `${day} ${result}`).toEqual([dated(day), true, null, again, [`urgent Organize ${name}`], [method, day, bad]]);
      // The page had not read the answer, so it asked for a result. Save drops it.
      expect((await save(saving(files([letter])), RECORD, record)).screenings).toEqual(dated(day));
    }
    for (const [day, kind, says] of [['2023-09-20', scan, KEPT + FOLLOWUP + NEWER], ['2023-08-31', scan, undefined], [DAY, type === 'colorectal' ? 'colonoscopy' : 'xray', KEPT + FOLLOWUP + NEWER]] as const) for (const seen of [record, RECORD]) {
      const letter = { type, scan: kind, day, fix: { result } }, f = await save(saving(files([letter])), seen, record), { screening, line } = page(letter, record);
      expect([f.screenings, screening, line, plan(f)], `${day} ${kind} ${result}`).toEqual([record.screenings, undefined, says, [calm]]);
    }
  }
  const none = setScreening(answers(type, ruleOf(type).notStarted!, '2023-09', { [`${type}_result`]: bad }), `${type}_followup_status`, 'agreed_not_having', NOW);
  expect([(await web([{ type, scan }], none)).screenings, page({ type, scan }, none).screening], 'Not yet started is no test').toEqual([none.screenings, undefined]);
  // Changed elsewhere before the Save: the follow-up is scheduled, the date moved so the answer no longer counts, or the last date is already this month's. Then two letters in one Save.
  const late = { type, scan }, early = { type, scan, day: '2025-03-02' };
  for (const at of [setScreening(record, `${type}_followup_status`, 'scheduled', NOW), setScreening(record, `${type}_last_date`, '2023-10', NOW), answers(type, method, '2026-10', { [`${type}_result`]: bad, [`${type}_followup_status`]: 'agreed_not_having' })]) expect((await save(saving(files([late])), record, at)).screenings).toBe(at.screenings);
  for (const pair of [[early, late], [late, early]]) expect((await web(pair, record)).screenings).toEqual(dated(DAY));
});

// First a man of 62 on yearly FIT, abnormal in Sep 2023, colonoscopy in Oct 2023, 3 years, with a FIT letter.
it('US-13 AC6a: after an abnormal colorectal result the next test is a colonoscopy, so no letter is taken and no sentence says to enter a normal one', async () => {
  for (const method of ['fit_annual', 'colonoscopy_10yr', 'other']) for (const years of ['3', '1', '5', '10', '']) for (const scan of ['other', 'colonoscopy']) for (const result of ['normal', 'abnormal']) {
    const start = 2026 - Number(years || 3), letter: Letter = { type: 'colorectal', scan, fix: { result } }, record = { ...answers('colorectal', method, `${start}-09`, { colorectal_result: 'abnormal', colorectal_followup_status: 'completed', colorectal_followup_date: `${start}-10`, colorectal_followup_interval_years: years }), profile: { ...RECORD.profile, sex: 'male' } } as RoadmapFile, { screening, line } = page(letter, record, { age: 62, sex: 'male' }), title = computePlan(record, new Date(NOW)).results.suggestions.find((s) => s.id === 'screening-colorectal-followup')?.title;
    expect.soft([title, (await web([letter], record)).screenings, screening, line], `${method}, ${years} years, ${scan} ${result}`).toEqual(['Colonoscopy overdue', record.screenings, undefined, KEPT + FOLLOWUP + NEWER]);
  }
});

it('US-13 AC6a: each sentence names the screening form only where it asks this person', () => {
  for (const [type, age, sex, inForm, record, day] of [
    ['colorectal', 75, 'male', true], ['colorectal', 76, 'male', false], ['colorectal', undefined, 'male', false], ['cervical', 65, 'female', true], ['cervical', 66, 'female', false], ['breast', 62, undefined, false], ['dexa', 59, 'male', false], ['dexa', 60, 'male', true], ['lung', 80, 'male', true], ['lung', 81, 'male', false], ['lung', 62, 'male', false, setScreening(RECORD, 'lung_smoking_history', '', NOW)], ['lung', 62, 'male', false, setScreening(RECORD, 'lung_pack_years', '19', NOW)], ['colorectal', 62, 'male', true, RECORD, '2006-01-15'], ['colorectal', 62, 'male', false, RECORD, '2005-12-15'],
  ] as Array<[ScreeningId, number | undefined, 'male' | 'female' | undefined, boolean, RoadmapFile?, string?]>)
    expect.soft(page({ type, day, fix: { result: '', screening: true } }, record, { age, sex }).screening?.result?.hint, `${type} ${age} ${sex} ${day}`).toBe(`Without a result, this date is not updated.${inForm ? ' You can add both later in the screening questions.' : ''}`);
  for (const [age, last, method, says] of [[75, '2026-03', 'fit_annual', FOLLOWUP], [undefined, '2026-03', 'fit_annual', ''], [62, '2026-03', '', '']] as const) expect(page({ type: 'colorectal', scan: 'colonoscopy' }, answers('colorectal', method, last, { colorectal_result: 'abnormal' }), { age }).line).toBe(KEPT + says + NEWER);
  for (const [age, says, done] of [[60, FOLLOWUP + NORMAL, '2025-09'], [60, FOLLOWUP, ''], [59, '', '2025-09']] as const) expect(page({ type: 'dexa', scan: 'dexa' }, answers('dexa', 'dexa_scan', done || '2020-09', { dexa_result: 'osteoporosis', dexa_followup_status: 'completed', dexa_followup_date: done }), { age, sex: 'male' }).line).toBe(KEPT + says + NEWER);
});

it('US-13 AC6a: an unticked box, a removed date and a date no later than the record\'s write nothing', async () => {
  const scope = { type: 'colorectal', scan: 'colonoscopy' } as const, dated = setScreening(RECORD, 'colorectal_last_date', '2026-10-25', NOW), fit = answers('colorectal', 'fit_annual', '');
  for (const fix of [{ screening: false }, { date: null }]) expect([held(await web([{ ...scope, fix }]), 'colorectal'), box({ ...scope, fix })?.result]).toEqual([[null, null, null], null]);
  for (const [seen, at] of [[dated, dated], [RECORD, dated], [RECORD, fit]]) expect((await save(saving(files([scope])), seen, at)).screenings).toBe(at.screenings);
});

it('US-13 AC6a: two letters in one Save, whatever the pick order: a finding first, then a letter that sets a method, then the latest, and on one day a normal result last', async () => {
  const [scope, fit, dexa] = ([['colorectal', 'colonoscopy'], ['colorectal', 'other'], ['dexa', 'dexa']] as const).map(([type, scan]) => (day: string, result = 'normal'): Letter => ({ type, scan, day, fix: { result } }));
  for (const [a, b, want] of [
    [scope('2020-03-02'), fit(DAY), ['colonoscopy_10yr', '2020-03-02', 'normal']], [fit('2025-03-02'), scope(DAY), ['colonoscopy_10yr', DAY, 'normal']], [scope(DAY), fit(DAY), ['colonoscopy_10yr', DAY, 'normal']], [scope(DAY), scope(DAY, 'abnormal'), ['colonoscopy_10yr', DAY, 'abnormal']],
    [scope('2025-03-02'), scope(DAY, 'abnormal'), ['colonoscopy_10yr', DAY, 'abnormal']], [scope('2025-03-02', 'abnormal'), scope(DAY), ['colonoscopy_10yr', '2025-03-02', 'abnormal']], [scope('2020-03-02'), fit(DAY, 'abnormal'), [null, DAY, 'abnormal']], [scope('2020-03-02', 'abnormal'), fit(DAY, 'abnormal'), ['colonoscopy_10yr', '2020-03-02', 'abnormal']],
    [scope('2025-03-02', 'abnormal'), scope(DAY, 'abnormal'), ['colonoscopy_10yr', DAY, 'abnormal']], [scope('2025-03-02'), scope(DAY, ''), ['colonoscopy_10yr', '2025-03-02', 'normal']], [dexa(DAY), dexa(DAY, 'osteopenia'), ['dexa_scan', DAY, 'osteopenia']],
  ] as const) for (const pair of [[a, b], [b, a]]) expect(held(await web(pair), a.type)).toEqual(want);
});

it('US-13 AC6a: an answer or a clear saved elsewhere that this page has not read wins the merge, and a clear it had read does not', async () => {
  const [AHEAD, LATER] = ['2027-05-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z'], merged = (a: RoadmapFile, b: RoadmapFile) => [mergeFiles(a, b, { deviceId: 'x', now: NOW }), mergeFiles(b, a, { deviceId: 'x', now: NOW })];
  for (const [type, scan, method] of NAMED) {
    const { key, options } = ruleOf(type).choice, bad = ruleOf(type).result!.options.find((o) => o.followup)!.value, blank = { ...RECORD, screenings: { updatedAt: '2026-10-01T00:00:00.000Z', lamport: 9 } } as RoadmapFile, cleared = setScreening(blank, key, '', '2026-10-02T00:00:00.000Z'), { fieldStamps: _none, ...plain } = cleared.screenings, newer = { ...blank, screenings: { ...blank.screenings, updatedAt: NOW } };
    for (const read of [blank, newer, cleared, { ...cleared, screenings: { ...plain, [screeningFieldName(key)]: null } } as RoadmapFile, setScreening(blank, key, '', AHEAD)]) {
      const other = read === newer ? blank : read, ours = await save(saving(files([{ type, scan }])), read); for (const f of [ours, ...merged(ours, read)]) expect(held(f, type)).toEqual([method, DAY, 'normal']);
      for (const answer of [...options.map((o) => o.value).filter((v) => v !== method), '']) for (const f of merged(ours, setScreening(answer ? other : setScreening(other, key, method, LATER), key, answer, LATER))) expect(held(f, type), `${type} ${answer}`).toEqual([answer || null, DAY, 'normal']);
    }
    // A finding wins either way: one not read here stays under a normal result, and one given here replaces a normal one not read.
    for (const [here, there] of [['normal', bad], [bad, 'normal']]) for (const f of merged(await web([{ type, scan, fix: { result: here } }], blank), setScreening(blank, `${type}_result`, there, '2026-10-30T00:00:00.000Z'))) expect(held(f, type)).toEqual([method, DAY, bad]);
  }
  // The method is written as the form writes it: a follow-up time left without a method goes, unless it is newer than this page read.
  const [older, newer] = ['3', '5'].map((v, i) => setScreening(RECORD, 'colorectal_followup_interval_years', v, `2026-11-02T00:00:0${i}.000Z`)), ours = await web([{ type: 'colorectal', scan: 'colonoscopy' }], older);
  expect([older, newer].map((f) => field(merged(ours, f)[0], 'colorectal_followup_interval_years'))).toEqual([null, 5]);
});

const fit = (result = 'Negative', day = DAY, document: DocumentFix = {}, symptoms = '', id = 'a'): UploadFile => ({
  id, name: id + '.pdf', hash: id, bytes: 1, pages: null,
  status: { s: 'read', choices: { ...NO_CHOICES, document }, extraction: {
    classification: 'lab_report', reportDate: '2026-10-30', document: null, values: [], additionalValues: [], unrecognized: [],
    stoolTests: [{ name: 'FIT', result, day, symptoms, previous: false, range: '', flag: '', unit: '' }],
  } },
});
const rows = (files: UploadFile[], age?: number, record = RECORD) => {
  const s: UploadState = { ...saving(files), phase: 'open' } as UploadState;
  return uploadListPage(s, record, NOW, uploadReview(s, record, NOW), false, { age }).fits ?? [];
};
it('US-13 AC30: age boundaries, symptoms, collection day only and unclear cells', () => {
  for (const age of [undefined, 34, 76]) expect(rows([fit()], age)).toEqual([]);
  for (const age of [35, 44, 45, 75]) expect(rows([fit()], age)[0]).toMatchObject({ day: DAY, ready: true, screening: { checked: true, tail: ' Negative' } });
  expect(rows([fit('Negative', '')], 60)[0]).toMatchObject({ day: null, screening: { checked: false, disabled: true } });
  expect(rows([fit('Negative', DAY, {}, 'symptoms')], 60)[0]).toMatchObject({ screening: { checked: false }, line: expect.stringContaining('symptoms') });
  expect(rows([fit('Negative', DAY, { screening: true }, 'symptoms')], 60)[0].screening?.result?.value).toBe('');
  expect(rows([fit('borderline')], 60)).toEqual([{ fileId: 'a', ready: false, title: 'Colorectal screening: FIT test', line: expect.stringContaining('screening questions') }]);
  expect(rows([fit('pending')], 60)).toEqual([]);
});
it('US-13 AC30: saving a FIT as the review first drew it updates colorectal screening at 38, as at 60', async () => {
  for (const age of [38, 60]) {
    const files = [fit()], drawn = rows(files, age).filter((row) => row.ready).map((row) => row.fileId);
    const saved = await uploadSave({ ...saving(files), reviewedFits: drawn } as UploadState, RECORD, NOW, false, { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {} }, { age });
    expect(saved.ok && held(saved.commit(RECORD).file, 'colorectal'), `age ${age}`).toEqual(['fit_annual', DAY, 'normal']);
  }
});
it("US-13 AC30: a lab's general advice about symptoms is not a reason the test was ordered", () => {
  const advice = 'If you do not have any bowel symptoms, this result is reassuring. If you have ongoing symptoms such as bleeding, see your doctor.';
  expect(rows([fit('Negative', DAY, {}, advice)], 60)[0]).toMatchObject({ ready: true, screening: { checked: true } });
  expect(rows([fit('Negative', DAY, {}, advice)], 60)[0].line).toBeUndefined();
  for (const reason of ['Rectal bleeding. ' + advice, 'Rectal bleeding, please advise if symptoms need referral', 'Bleeding 3 weeks - refer if symptoms persist',
    'Change in bowel habit, ?if symptoms due to IBS', 'Rectal bleeding: if you have ongoing bleeding see your doctor', 'Symptoms: Yes (if yes, specify symptoms: bleeding)'])
    expect(rows([fit('Negative', DAY, {}, reason)], 60)[0], reason).toMatchObject({ ready: false, screening: { checked: false }, line: expect.stringContaining('ordered for symptoms') });
});
it('US-13 AC30: stored and live gates protect all three answers and an agreed follow-up', async () => {
  for (const method of ['', 'fit_annual', 'not_yet_started', 'other', 'colonoscopy_10yr', 'unknown']) {
    for (const day of ['', '2026-10', DAY, '2026-11', '2027-01']) for (const result of ['normal', 'abnormal']) {
      const record = answers('colorectal', method, day, { colorectal_result: result, ...(result === 'abnormal' ? { colorectal_followup_status: 'agreed_not_having' } : {}) });
      const ok = ['', 'fit_annual', 'not_yet_started'].includes(method) && day < DAY && result === 'normal';
      expect(!!rows([fit()], 60, record)[0]?.screening).toBe(ok);
      const out = await save(saving([fit()]), RECORD, record);
      if (ok) expect(held(out, 'colorectal')).toEqual(['fit_annual', DAY, 'normal']);
      else expect(out.screenings).toBe(record.screenings);
    }
  }
});
it('US-13 AC30: tick, answer and date are independent of lab rows. One finding wins either order and replay does nothing', async () => {
  for (const fix of [{ screening: false }, { result: '' }, { result: 'awaiting' }, { date: null }])
    expect((await save(saving([fit('Negative', DAY, fix)]))).screenings).toBe(RECORD.screenings);
  const changed = fit('Negative', '', { screening: true, result: 'abnormal', date: '2026-09-10' }, '', 'b');
  for (const pair of [[fit(), changed], [changed, fit()]]) {
    expect(rows(pair, 60)).toHaveLength(2);
    const out = await save(saving(pair));
    expect(held(out, 'colorectal')).toEqual(['fit_annual', '2026-09-10', 'abnormal']);
    expect(cards(out, 'colorectal')).toEqual(['screening-colorectal-followup']);
  }
  expect(rows([fit(), fit()], 60)).toHaveLength(1);
  const first = await save(saving([fit()]));
  expect((await save(saving([fit()]), first)).screenings).toBe(first.screenings);
  const onPhone = { ...saving([fit()]), platform: 'phone' as const };
  const noPerson = await uploadSave(onPhone, RECORD, NOW, false, { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {} });
  expect(noPerson.ok && noPerson.commit(RECORD).file.screenings).toBe(RECORD.screenings);
  expect(held(await save(onPhone), 'colorectal')).toEqual(['fit_annual', DAY, 'normal']);
  const inbox = transition(initialUpload('web'), { type: 'alreadyRead', account: 'one', erase: 'before', now: NOW, files: [fit('Positive')] }).state;
  expect(held(await save(transition(inbox, { type: 'saveStarted', reviewedFits: ['a'], erase: 'after' }).state), 'colorectal')).toEqual(['fit_annual', DAY, 'abnormal']);
});
it('US-13 AC30: Normal yields to unread answers in both merge orders, including the date and agreement', async () => {
  for (const method of ['', 'not_yet_started', 'fit_annual']) {
    const base = setScreening({ ...RECORD, screenings: { updatedAt: '2026-01-01T00:00:00Z' } }, 'colorectal_method', method, '2026-01-02T00:00:00Z');
    const ours = await save(saving([fit()]), base);
    const other = Object.entries({ colorectal_method: 'colonoscopy_10yr', colorectal_last_date: '2026-09', colorectal_result: 'abnormal', colorectal_followup_status: 'agreed_not_having' })
      .reduce((f, [k, v]) => setScreening(f, k, v, '2026-10-31T00:00:00Z'), base);
    for (const [a,b] of [[ours,other], [other,ours]]) {
      const merged = mergeFiles(a, b, { deviceId: 'x', now: NOW });
      expect(held(merged, 'colorectal')).toEqual(['colonoscopy_10yr', '2026-09', 'abnormal']);
      expect(agreedAnswerCounts(merged.screenings, ruleOf('colorectal'))).toBe(true);
    }
  }
});

it('US-13 AC30: the other device keeps its agreement when its whole test wins. A new finding never inherits it', async () => {
  const base = { ...RECORD, screenings: { updatedAt: '2026-01-01T00:00:00Z' } };
  const normal = await save(saving([fit()]), base);
  const finding = await save(saving([fit('Positive')]), base);
  const other = (at: string) => Object.entries({ colorectal_method: 'colonoscopy_10yr', colorectal_last_date: '2026-09', colorectal_result: 'abnormal', colorectal_followup_status: 'agreed_not_having' })
    .reduce((f, [k, v]) => setScreening(f, k, v, at), base);
  const later = other('2026-11-03T00:00:00Z'), earlier = other('2026-10-31T00:00:00Z');
  for (const [a, b] of [[normal, later], [later, normal], [finding, earlier], [earlier, finding]]) {
    const merged = mergeFiles(a, b, { deviceId: 'x', now: NOW });
    const kept = a === later || b === later;
    expect(held(merged, 'colorectal')).toEqual([kept ? 'colonoscopy_10yr' : 'fit_annual', kept ? '2026-09' : DAY, 'abnormal']);
    expect(agreedAnswerCounts(merged.screenings, ruleOf('colorectal'))).toBe(kept);
  }
});

it('US-13 AC30: two normal reports take only the later day. A newly available row needs review first', async () => {
  const pair = [fit(), fit('Negative', '2026-10-21', {}, '', 'b')];
  for (const files of [pair, [...pair].reverse()]) {
    expect(held(await save(saving(files)), 'colorectal')).toEqual(['fit_annual', '2026-10-21', 'normal']);
    const s = saving(files);
    if (s.phase !== 'saving') throw Error();
    expect((await save({ ...s, reviewedFits: [] })).screenings).toBe(RECORD.screenings);
  }
});

for (const printed of ['Negative', 'Positive']) for (const legacy of [false, true]) {
  it.each([['colonoscopy_10yr', '2018-06'], ['other', '2020-06'], ['not_yet_started', '']])(
    `US-13 AC30: ${printed} vs unread %s, legacy ${legacy}, both ways`, async (method, day) => {
      const base = { ...RECORD, screenings: { updatedAt: '2026-01-01T00:00:00Z' } };
      const make = (method: string, day: string) => {
        const f = Object.entries({ colorectal_method: method, ...(day && { colorectal_last_date: day, colorectal_result: 'normal' }) })
          .reduce((f, [k,v]) => setScreening(f, k, v, '2026-10-31T00:00:00Z'), base);
        return legacy ? { ...f, screenings: { ...f.screenings, fieldStamps: undefined } } : f;
      };
      const other = make(method, day), own = make('fit_annual', '2025-06');
      const finding = printed === 'Positive', expected = ['fit_annual', DAY, finding ? 'abnormal' : 'normal'];
      for (const read of [base, own, make('not_yet_started', '')]) {
        const ours = await save(saving([fit(printed)]), read);
        const peer = read === base ? other : read;
        const stamps = ours.screenings.fieldStamps!;
        const clocks = ['colorectalMethod', 'colorectalLastDate', 'colorectalResult'].map(k => stamps[k]);
        if (finding || read === base) expect(clocks).toEqual([clocks[0], clocks[0], clocks[0]]);
        const want = finding || read !== base ? expected : [method, day || DAY, 'normal'];
        for (const [a,b] of [[ours, peer], [peer, ours]])
          expect(held(mergeFiles(a, b, { deviceId: 'x', now: NOW }), 'colorectal')).toEqual(want);
      }
    });
}
it('US-13 AC30: a picked earlier or equal day stays correctable and cannot save', async () => {
  const record = answers('colorectal', 'fit_annual', '2026-05');
  for (const date of ['2026-04-30', '2026-05-01']) for (const file of [fit('Positive', '', { date, screening: true }), fit('Negative', DAY, { date })]) {
    expect(rows([file], 60, record)[0]).toMatchObject({ day: date, ready: false, screening: { checked: false, disabled: true }, line: expect.stringContaining('later') });
    expect((await save(saving([file]), record)).screenings).toBe(record.screenings);
  }
  expect(rows([fit('Negative', DAY, { date: '2026-05-02' })], 60, record)[0].ready).toBe(true);
});
it('US-13 AC30: a blocked Positive always names the test and result', () => {
  const says = 'This FIT was positive. If you have not followed it up yet, talk to your doctor.';
  for (const age of [undefined, 34, 76]) {
    expect(rows([fit('Positive')], age)).toEqual([{ fileId: 'a', ready: false, title: 'Colorectal screening: FIT test', printed: 'Positive', line: says }]);
  }
  for (const date of ['2026-04', DAY, '2026-11']) {
    expect(rows([fit('Positive')], 60, answers('colorectal', 'other', date))).toEqual([
      { fileId: 'a', ready: false, title: 'Colorectal screening: FIT test', printed: 'Positive', line: says },
    ]);
  }
});
it('US-13 AC30: no reviewed list writes nothing', async () => {
  const s = saving([fit()]);
  if (s.phase !== 'saving') throw Error();
  expect((await save({ ...s, reviewedFits: undefined })).screenings).toBe(RECORD.screenings);
});
it('US-13 AC30: a changed record explains a refused FIT', async () => {
  const s = saving([fit()]);
  const changed = answers('colorectal', 'other', DAY);
  const { outcome } = await commit(s, RECORD, changed);
  if (s.phase !== 'saving') throw Error();
  const done = { ...s, phase: 'done' as const, outcome };
  expect(uploadView(done, changed, NOW, uploadReview(done, changed, NOW), false).done).toMatchObject({
    line: 'Saved 0 values.', notSaved: ['Your screening answers changed during review, so the FIT was not saved.'],
  });
});

it('US-13 AC30: a refused FIT is explained even when a letter in the same save is kept', async () => {
  const { outcome } = await commit(saving([fit(), ...files([{ type: 'breast', scan: 'mammogram' }])]), RECORD, answers('colorectal', 'other', DAY));
  expect(outcome).toMatchObject({ screenings: 1, refused: [{ line: 'Your screening answers changed during review, so the FIT was not saved.' }] });
});
it('US-13 AC30: a FIT that gave way to a colonoscopy letter in the same save is not blamed on a change', async () => {
  const { outcome } = await commit(saving([fit('Negative'), ...files([{ type: 'colorectal', scan: 'colonoscopy' }])]));
  expect(outcome.labScreenings).toBeUndefined();
  expect(outcome).toMatchObject({ screenings: 1 });
  expect(outcome.refused).toBeUndefined();
});
for (const platform of ['web', 'phone'] as const) for (const result of ['Negative', 'Positive']) {
  it.each(['before Save', 'at commit'])(
    `US-12/US-14: ${platform} explains a refused ${result} FIT when answers change %s`, async (when) => {
      const letter = files([{ type: 'colorectal', scan: 'colonoscopy' }]);
      const later = fit('Negative', '2026-10-21', {}, '', 'b');
      const person = { ...PERSON, letters: true };
      for (const [other, changed, screenings, lab] of [
        [letter, answers('colorectal', 'colonoscopy_10yr', '2026-10-25'), 0, 0],
        [letter, answers('colorectal', 'colonoscopy_10yr', '2026-05'), 1, 0],
        [[later], answers('colorectal', 'fit_annual', DAY), 1, 1],
      ] as const) {
        const s = { ...saving([fit(result), ...other]), platform, reviewedLetters: ['f0'] } as UploadState;
        const { file, outcome } = await commit(s, when === 'before Save' ? changed : RECORD, changed, person);
        expect([outcome.screenings ?? 0, outcome.labScreenings ?? 0]).toEqual([screenings, lab]);
        const done = { ...s, phase: 'done' as const, outcome } as UploadState;
        expect(uploadView(done, file, NOW, uploadReview(done, file, NOW), false).done?.notSaved).toEqual([
          'Your screening answers changed during review, so the FIT was not saved.',
        ]);
      }
    });
}
it('US-12/US-14: an unticked FIT stays silent and two eligible FITs do not imply a change', async () => {
  const changed = answers('colorectal', 'fit_annual', DAY);
  const later = fit('Negative', '2026-10-21', {}, '', 'b');
  for (const platform of ['web', 'phone'] as const) {
    for (const [picked, record] of [
      [[fit('Positive', DAY, { screening: false }), later], changed],
      [[fit(), later], RECORD],
    ] as const) {
      const batch = [...picked];
      const reviewedFits = rows(batch, PERSON.age).filter(row => row.ready).map(row => row.fileId);
      const { outcome } = await commit({ ...saving(batch), platform, reviewedFits } as UploadState, record);
      expect([outcome.labScreenings, outcome.refused]).toEqual([1, undefined]);
    }
  }
});

it('US-13 AC30: a FIT that is saved, or was not ready on the review, brings no line', async () => {
  for (const platform of ['web', 'phone']) for (const [reviewedFits, labScreenings] of [[['a'], 1], [[], undefined]]) {
    const { outcome } = await commit({ ...saving([fit()]), platform, reviewedFits } as UploadState);
    expect([outcome.labScreenings, outcome.refused], platform).toEqual([labScreenings, undefined]);
  }
});

it('US-13 AC30: an unstamped blank newer than the unread test does not promote Normal', async () => {
  const blank = { ...RECORD, screenings: { updatedAt: NOW } };
  const ours = await save(saving([fit()]), blank);
  const other: RoadmapFile = { ...RECORD, screenings: { updatedAt: '2026-10-31T00:00:00Z', colorectalMethod: 'other', colorectalLastDate: '2020-06', colorectalResult: 'normal' } };
  for (const [a, b] of [[ours, other], [other, ours]])
    expect(held(mergeFiles(a, b, { deviceId: 'x', now: NOW }), 'colorectal')).toEqual(['other', '2020-06', 'normal']);
});

for (const platform of ['web', 'phone'] as const) {
  it.each([
    ['gone', {}, true],
    ['unticked', { screening: false }, false],
    ['edited date', { date: null }, false],
    ['cleared result', { result: '' }, false],
  ] as const)('US-12 AC6a: %s after a ticked FIT was ready on ' + platform, async (_, edit, explain) => {
    for (const result of ['Negative', 'Positive']) {
      const batch = [fit(result), ...files([{ type: 'breast', scan: 'mammogram' }])];
      const open: UploadState = { phase: 'open', platform, files: batch, run: 1, started: NOW, firstRead: NOW };
      const ready = uploadListPage(open, RECORD, NOW, uploadReview(open, RECORD, NOW), false, PERSON).fits;
      const ids = ready?.filter(row => row.ready).map(row => row.fileId) ?? [];
      expect(ids).toEqual(['a']);
      const shown = transition(open, { type: 'fitsShown', ids }).state;
      expect(transition(shown, { type: 'fitsShown', ids }).state).toBe(shown);
      const current = explain ? shown : transition(shown, { type: 'chose', id: 'a', change: { document: edit }, now: NOW }).state;
      const changed = answers('colorectal', 'other', DAY);
      const page = uploadListPage(current, changed, NOW, uploadReview(current, changed, NOW), false, PERSON);
      const reviewedFits = page.fits?.filter(row => row.ready).map(row => row.fileId);
      expect(reviewedFits ?? []).toEqual([]);
      const s = transition(current, { type: 'saveStarted', ...(reviewedFits && { reviewedFits }), reviewedLetters: ['f0'] }).state;
      const { outcome } = await commit(s, changed, changed, { ...PERSON, letters: true });
      expect(outcome.labScreenings).toBeUndefined();
      expect(outcome.refused).toEqual(explain ? [{ line: 'Your screening answers changed during review, so the FIT was not saved.' }] : undefined);
    }
  });
}

it('US-12 AC6a: two ready FITs disabled on redraw give one line, and a restored row can save', async () => {
  const batch = [fit('Negative', DAY, { date: DAY }), fit('Positive', DAY, { date: DAY }, '', 'b')];
  const open: UploadState = { phase: 'open', platform: 'web', files: batch, run: 1, started: NOW, firstRead: NOW };
  const shown = transition(open, { type: 'fitsShown', ids: ['a', 'b'] }).state;
  const changed = answers('colorectal', 'fit_annual', DAY);
  expect(rows(batch, PERSON.age, changed).map(r => r.screening?.disabled)).toEqual([true, true]);
  const saving = transition(shown, { type: 'saveStarted', reviewedFits: [] }).state;
  const { outcome } = await commit(saving, changed);
  expect(outcome.refused).toEqual([{ line: 'Your screening answers changed during review, so the FIT was not saved.' }]);
  const retry = transition(saving, { type: 'saveFailed', run: 1, attempt: 1, message: '' }).state;
  const again = transition(retry, { type: 'saveStarted', reviewedFits: ['a', 'b'] }).state;
  const restored = await commit(again);
  expect([restored.outcome.labScreenings, restored.outcome.refused]).toEqual([1, undefined]);
});
