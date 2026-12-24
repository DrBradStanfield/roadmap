/** US-13 AC6a: a ticked letter's date, result and method are written together, or not at all. Synthetic values only. */
import { describe, expect, it } from 'vitest';
import { inboxReview } from './inbox-review';
import { EMPTY, NOW } from './import-review.test-helpers';
import type { UnifiedExtractionResult } from './lab-extraction';
import { mergeFiles } from './merge';
import { computePlan } from './plan';
import { saveRecordScreening } from './record-writes';
import { computeReminderSchedule } from './reminder-schedule';
import type { RoadmapFile } from './roadmap-file';
import { ruleOf, type ScreeningId } from './screening-rules';
import { screeningFieldName } from './file-inputs';
import { setScreening } from './state-edits';
import { NO_CHOICES, type DocumentFix } from './upload-choices';
import { initialUpload, transition, type UploadFile, type UploadState } from './upload-flow';
import { screeningForm } from './input-form';
import { uploadListPage } from './upload-list-page';
import { uploadReview } from './upload-review';
import { uploadSave } from './upload-save';

type Letter = { type: ScreeningId; scan?: unknown; day?: string; fix?: DocumentFix };
const PERSON = { age: 62, sex: 'female' as const };
const RECORD = [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']].reduce((f, [k, v]) => saveRecordScreening(f, k, v, NOW),
  { ...EMPTY, profile: { ...EMPTY.profile, sex: 'female', birthYear: 1964, birthMonth: 4, heightCm: 165 } } as RoadmapFile);

const extraction = ({ type, scan, day = '2026-10-20' }: Letter): UnifiedExtractionResult => ({
  classification: 'scan_result', reportDate: null, values: [], additionalValues: [], unrecognized: [],
  document: { classification: 'scan_result', title: 'Synthetic scan', documentDate: day, contentMarkdown: 'Synthetic', metadata: { screeningType: type, ...(scan === undefined ? {} : { scanType: scan }) } },
});
const files = (letters: Letter[]): UploadFile[] => letters.map((l, i) => ({
  id: `f${i}`, name: `f${i}.pdf`, bytes: 1, hash: `h${i}`, pages: { count: 1, truncated: false },
  status: { s: 'read', extraction: extraction(l), choices: { ...NO_CHOICES, document: { result: 'normal', ...l.fix } } },
}));
const saving = (platform: 'web' | 'phone', picked: UploadFile[]): UploadState =>
  ({ phase: 'saving', platform, run: 1, files: picked, started: NOW, firstRead: NOW, attempt: 1 });
async function save(s: UploadState, record = RECORD, at = record): Promise<RoadmapFile> {
  let n = 0;
  const out = await uploadSave(s, record, NOW, false, { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {}, now: () => NOW, newId: () => `id-${n++}` }, PERSON);
  if (!out.ok) throw new Error(out.reason);
  return out.commit(at).file;
}
const web = (letters: Letter[], record = RECORD) => save(saving('web', files(letters)), record);
const field = (f: RoadmapFile, key: string) => (f.screenings as unknown as Record<string, unknown>)[screeningFieldName(key)];
const held = (f: RoadmapFile, type: ScreeningId) => [ruleOf(type).choice.key, ruleOf(type).dateKey!, ruleOf(type).result!.key].map((k) => field(f, k) || null);
const cards = (f: RoadmapFile, type: ScreeningId) => computePlan(f, new Date(NOW)).results.suggestions.map((s) => s.id).filter((id) => id.startsWith(`screening-${type}`));
const box = (l: Letter, record = RECORD) => {
  const s = { ...saving('web', files([l])), phase: 'open' } as UploadState;
  return uploadListPage(s, record, NOW, uploadReview(s, record, NOW), false, PERSON).letters[0].screening;
};
const answers = (type: ScreeningId, method: string, date: string, more: Record<string, string> = {}) => Object.entries({ [ruleOf(type).choice.key]: method, [`${type}_last_date`]: date, ...more })
  .reduce((f, [k, v]) => setScreening(f, k, v, NOW), RECORD);
const DAY = '2026-10-20';

// What the reader says, the method it sets, and the stored methods it may be the same test as.
const LETTERS: Array<[ScreeningId, string | undefined, string | null, string[]]> = [
  ['colorectal', 'colonoscopy', 'colonoscopy_10yr', ['colonoscopy_10yr']], ['breast', 'mammogram', 'annual', ['annual', 'biennial']],
  ['lung', 'ct', null, ['annual_ldct']], ['dexa', 'dexa', 'dexa_scan', ['dexa_scan']],
  ...(['other', undefined] as const).flatMap((none): Array<[ScreeningId, string | undefined, null, string[]]> => [
    ['colorectal', none, null, ['fit_annual', 'other']], ['cervical', none, null, ['hpv_every_5yr', 'pap_every_3yr', 'other']],
    ['breast', none, null, []], ['lung', none, null, []], ['dexa', none, null, []]]),
];
const NAMED = LETTERS.filter((l) => l[2] !== null) as Array<[ScreeningId, string, string, string[]]>;
for (const scan of ['colonoscopy', 'mri', 'ct', 'dexa', 'mammogram', 'ultrasound', 'xray', 'echocardiogram', 'Colonoscopy'])
  for (const type of ['colorectal', 'breast', 'cervical', 'lung', 'dexa'] as const) if (!LETTERS.some((l) => l[0] === type && l[1] === scan)) LETTERS.push([type, scan, null, []]);

describe('US-13 AC6a: an uploaded letter asks for its result first', () => {
  it('each screening, scan type, stored method and answer: the date, result and method are written together or not at all', async () => {
    for (const [type, scan, sets, same] of LETTERS) {
      const { choice, notStarted, result } = ruleOf(type);
      for (const stored of ['', ...choice.options.map((o) => o.value), 'a_later_method']) {
        const record = stored ? setScreening(RECORD, choice.key, stored, NOW) : RECORD;
        const takes = ['', notStarted, ...same].includes(stored);
        for (const answer of ['', 'awaiting', 'junk', ...result!.options.map((o) => o.value)]) {
          const name = `${type} ${scan} over ${stored}, ${answer}`, letter = { type, scan, fix: { result: answer } };
          const f = await web([letter], record), known = !['', 'awaiting', 'junk'].includes(answer);
          expect(box(letter, record)?.checked, name).toBe(takes ? true : undefined);
          if (takes) expect(!box(letter, record)!.result!.hint, name).toBe(known);
          if (!takes || !known) { expect(f.screenings, name).toBe(record.screenings); continue; }
          expect(held(f, type), name).toEqual([stored || sets, DAY, answer]);
          expect(Math.max(...Object.values(f.screenings.fieldStamps!).map((c) => c.lamport!)), name).toBeLessThanOrEqual(f.screenings.lamport!);
          if (stored) expect(f.screenings.fieldStamps![screeningFieldName(choice.key)]).toEqual(record.screenings.fieldStamps![screeningFieldName(choice.key)]);
          const started = !['', notStarted].includes(stored || sets || ''), finding = ruleOf(type).result!.options.find((o) => o.value === answer)!.followup;
          expect(cards(f, type), name).toEqual([`screening-${type}${!started ? '' : finding ? '-followup' : '-upcoming'}`]);
        }
      }
    }
  });

  it('the question is the form\'s own, label and options, and an Inbox review saves the same', async () => {
    for (const [type, scan, method] of NAMED) {
      const asked = screeningForm(62, 'female', { ...answers(type, method, DAY).screenings } as Parameters<typeof screeningForm>[2]).flatMap((s) => s.groups).flatMap((g) => g.fields).find((f) => 'key' in f && f.key === `${type}_result`);
      expect(asked).toMatchObject({ label: box({ type, scan })!.result!.label, options: box({ type, scan })!.result!.options });
      const result = { extraction: extraction({ type, scan }), pages: null, bytes: 1, at: NOW }, sha256 = 'a'.repeat(64);
      const event = inboxReview({ phase: 'reviewing', book: { account: 'one', erase: '[0,null]', entries: [{ sha256, status: 'waiting', file: { name: 'a.pdf' }, result }] }, originals: { [sha256]: false } } as unknown as Parameters<typeof inboxReview>[0]);
      const open = transition(initialUpload('web'), event).state, id = 'files' in open ? open.files[0].id : '';
      const chosen = transition(open, { type: 'chose', id, change: { document: { result: 'normal' } }, now: NOW }).state;
      for (const [state, want] of [[open, [null, null, null]], [chosen, [method, DAY, 'normal']]] as const) expect(held(await save(transition(state, { type: 'saveStarted' }).state), type)).toEqual(want);
      expect(computeReminderSchedule(await web([{ type, scan }]), new Date(NOW)).some((i) => i.category === `screening_${type}`)).toBe(true);
    }
  });

  it.each([...NAMED, ['cervical', 'other', 'hpv_every_5yr'], ['lung', 'ct', 'annual_ldct'], ['colorectal', 'other', 'fit_annual'], ['breast', 'mammogram', 'biennial']] as Array<[ScreeningId, string, string]>)('%s, %s over %s: while an abnormal result is stored, only a letter from the month the next test is due is taken', async (type, scan, method) => {
    const plan = (f: RoadmapFile) => computePlan(f, new Date(NOW)).results.suggestions.filter((s) => s.id.startsWith(`screening-${type}`)).map((s) => [s.title, s.description]);
    const chain = (result: string, status: string, done = '') => answers(type, method, '2026-03', { [`${type}_result`]: result, [`${type}_followup_status`]: status, [`${type}_followup_date`]: done, ...(type === 'colorectal' && done ? { colorectal_followup_interval_years: '3' } : {}) });
    const { options } = ruleOf(type).result!, bad = options.find((o) => o.followup)!.value;
    // "a_later_status" is a word this build cannot read, so its plan still says Organize.
    for (const [status, done] of [['', ''], ['not_organized', ''], ['scheduled', '2026-09'], ['completed', ''], ['completed', '2026-10'], ['completed', '2026-09'], ['a_later_status', '']]) for (const { value: result } of options) {
      const record = chain(bad, status, done), f = await web([{ type, scan, fix: { result } }], record);
      expect.soft([plan(f), box({ type, scan }, record), f.screenings], `${status} ${done}, ${result}`).toEqual([plan(record), undefined, record.screenings]);
    }
    if (type === 'colorectal') expect(JSON.stringify(plan(chain(bad, 'completed', '2026-09')))).toContain('Sep 2029');
    // Next due Oct 2026 on the card, whether or not the reminder is on, and though the last test alone would make it September.
    const start = method === 'biennial' ? '2024' : '2025', chainOf = (done: string) => answers(type, method, `${start}-09`, { [`${type}_result`]: bad, [`${type}_followup_status`]: 'completed', [`${type}_followup_date`]: done, ...(type === 'colorectal' ? { colorectal_followup_interval_years: '1' } : {}) });
    const due = { ...chainOf(`${start}-10`), reminderPreferences: [{ category: `screening_${type}`, enabled: false, updatedAt: NOW }] } as RoadmapFile, unborn = { ...due, profile: { ...due.profile, birthYear: undefined } } as unknown as RoadmapFile, late = { type, scan, day: '2026-10-28' };
    for (const [name, record, letters, want] of [
      ['due month', due, [{ type, scan }], 'normal'], ['a finding, and a later normal letter', due, [late, { type, scan, fix: { result: bad } }], bad],
      ['a month early', due, [{ type, scan, day: '2026-09-30' }], null], ['no month in the plan', unborn, [{ type, scan }], null],
      ...['', `${start}-13`].map((done) => [`follow-up date "${done}"`, chainOf(done), [{ type, scan }], ['breast', 'lung'].includes(type) ? 'normal' : null]),
      ['a month with no day', due, [{ type, scan, day: '2026-10' }], 'normal'], ['no letter date', due, [{ type, scan, day: 'junk' }], null],
    ] as Array<[string, RoadmapFile, Letter[], string | null]>) {
      const f = await web(letters, record);
      if (want === null) expect.soft([f.screenings, box(letters[0], record)], name).toEqual([record.screenings, undefined]);
      else expect.soft([held(f, type), field(f, `${type}_followup_status`) || '', String(field(f, `${type}_followup_date`) || '').replace(/.*-13$/, ''), cards(f, type)], name).toEqual([[method, letters.at(-1)!.day ?? DAY, want], '', '', [`screening-${type}-${want === bad ? 'followup' : 'upcoming'}`]]);
    }
    // A completed follow-up a merge left beside a normal result never answers a new finding.
    const f = await web([{ type, scan, fix: { result: bad } }], chain('normal', 'completed', '2026-10'));
    expect([field(f, `${type}_followup_status`) || '', field(f, `${type}_followup_date`) || '']).toEqual(['', '']);
  });

  it('an unticked box, a removed date, a phone Save and a date no later than the record\'s write nothing; an undated letter asks for its date first', async () => {
    const scope = { type: 'colorectal', scan: 'colonoscopy' } as const;
    for (const fix of [{ screening: false }, { date: null }]) expect([held(await web([{ ...scope, fix }]), 'colorectal'), box({ ...scope, fix })?.result]).toEqual([[null, null, null], null]);
    expect(box({ ...scope, day: 'junk' })).toMatchObject({ disabled: true, result: null });
    expect(held(await save(saving('phone', files([scope]))), 'colorectal')).toEqual([null, null, null]);
    const dated = setScreening(RECORD, 'colorectal_last_date', '2026-10-25', NOW), fit = answers('colorectal', 'fit_annual', '');
    for (const [seen, at] of [[dated, dated], [RECORD, dated], [RECORD, fit]]) expect((await save(saving('web', files([scope])), seen, at)).screenings).toBe(at.screenings);
  });

  it('two letters in one Save, whatever the pick order: a finding first, then a letter that names its test, then the latest, and on one day a normal result last', async () => {
    const scope = (day: string, result = 'normal'): Letter => ({ type: 'colorectal', scan: 'colonoscopy', day, fix: { result } }), fit = (day: string, result = 'normal'): Letter => ({ type: 'colorectal', scan: 'other', day, fix: { result } });
    for (const [a, b, want] of [
      [scope('2020-03-02'), fit(DAY), ['colonoscopy_10yr', '2020-03-02', 'normal']], [fit('2025-03-02'), scope(DAY), ['colonoscopy_10yr', DAY, 'normal']],
      [scope(DAY), fit(DAY), ['colonoscopy_10yr', DAY, 'normal']], [scope(DAY), scope(DAY, 'abnormal'), ['colonoscopy_10yr', DAY, 'abnormal']],
      [scope('2025-03-02'), scope(DAY, 'abnormal'), ['colonoscopy_10yr', DAY, 'abnormal']], [scope('2025-03-02', 'abnormal'), scope(DAY), ['colonoscopy_10yr', '2025-03-02', 'abnormal']],
      [scope('2020-03-02'), fit(DAY, 'abnormal'), [null, DAY, 'abnormal']], [scope('2020-03-02', 'abnormal'), fit(DAY, 'abnormal'), ['colonoscopy_10yr', '2020-03-02', 'abnormal']],
      [scope('2025-03-02', 'abnormal'), scope(DAY, 'abnormal'), ['colonoscopy_10yr', DAY, 'abnormal']], [scope('2025-03-02'), scope(DAY, ''), ['colonoscopy_10yr', '2025-03-02', 'normal']],
    ] as const) for (const pair of [[a, b], [b, a]]) expect(held(await web(pair), 'colorectal')).toEqual(want);
    const dexa = ['normal', 'osteopenia'].map((result): Letter => ({ type: 'dexa', scan: 'dexa', fix: { result } }));
    for (const pair of [dexa, [...dexa].reverse()]) expect(held(await web(pair), 'dexa')).toEqual(['dexa_scan', DAY, 'osteopenia']);
  });

  it('an answer or a clear saved elsewhere that this page has not read wins the merge, and a clear it had read does not', async () => {
    const [AHEAD, LATER] = ['2027-05-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z'];
    const merged = (a: RoadmapFile, b: RoadmapFile) => [mergeFiles(a, b, { deviceId: 'x', now: NOW }), mergeFiles(b, a, { deviceId: 'x', now: NOW })];
    for (const [type, scan, method] of NAMED) {
      const { key, options } = ruleOf(type).choice;
      const blank = { ...RECORD, screenings: { updatedAt: '2026-10-01T00:00:00.000Z', lamport: 9 } } as RoadmapFile;
      const cleared = setScreening(blank, key, '', '2026-10-02T00:00:00.000Z'), { fieldStamps: _none, ...plain } = cleared.screenings;
      const newer = { ...blank, screenings: { ...blank.screenings, updatedAt: NOW } };
      for (const read of [blank, newer, cleared, { ...cleared, screenings: { ...plain, [screeningFieldName(key)]: null } } as RoadmapFile, setScreening(blank, key, '', AHEAD)]) {
        const other = read === newer ? blank : read;
        const ours = await save(saving('web', files([{ type, scan }])), read);
        for (const f of [ours, ...merged(ours, read)]) expect(held(f, type)).toEqual([method, DAY, 'normal']);
        for (const answer of [...options.map((o) => o.value).filter((v) => v !== method), ''])
          for (const f of merged(ours, setScreening(answer ? other : setScreening(other, key, method, LATER), key, answer, LATER))) expect(held(f, type), `${type} ${answer}`).toEqual([answer || null, DAY, 'normal']);
      }
      // A finding wins either way: one not read here stays under a normal result, and one given here replaces a normal one not read.
      const bad = ruleOf(type).result!.options.find((o) => o.followup)!.value;
      for (const [here, there] of [['normal', bad], [bad, 'normal']])
        for (const f of merged(await web([{ type, scan, fix: { result: here } }], blank), setScreening(blank, `${type}_result`, there, '2026-10-30T00:00:00.000Z'))) expect(held(f, type)).toEqual([method, DAY, bad]);
    }
  });

  it('a cleared answer counts as none, and the method is written as the form writes it: a follow-up time left without a method goes', async () => {
    const left = setScreening(RECORD, 'colorectal_followup_interval_years', '3', NOW);
    const f = await save(saving('web', files([{ type: 'colorectal', scan: 'colonoscopy' }])), left);
    expect([field(f, 'colorectal_followup_interval_years'), saveRecordScreening(left, 'colorectal_method', 'colonoscopy_10yr', NOW).screenings.colorectalFollowupIntervalYears]).toEqual([null, null]);
    expect(held(await save(saving('web', files([{ type: 'breast', scan: 'mammogram' }])), setScreening(RECORD, 'breast_frequency', '', NOW)), 'breast')).toEqual(['annual', DAY, 'normal']);
    const [older, newer] = ['3', '5'].map((v, i) => setScreening(RECORD, 'colorectal_followup_interval_years', v, `2026-11-02T00:00:0${i}.000Z`));
    const ours = await save(saving('web', files([{ type: 'colorectal', scan: 'colonoscopy' }])), older);
    expect([older, newer].map((f) => field(mergeFiles(ours, f, { deviceId: 'x', now: NOW }), 'colorectal_followup_interval_years'))).toEqual([null, 5]);
  });
});
