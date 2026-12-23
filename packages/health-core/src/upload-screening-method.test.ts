/** US-13 AC6a: a ticked letter that names its test also sets the method. Synthetic values only. */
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
import { uploadSave } from './upload-save';

type Letter = { type: ScreeningId; scan?: unknown; day?: string; fix?: DocumentFix };
const PERSON = { age: 66, sex: 'female' as const };
const RECORD = [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']].reduce((f, [k, v]) => saveRecordScreening(f, k, v, NOW),
  { ...EMPTY, profile: { ...EMPTY.profile, sex: 'female', birthYear: 1960, birthMonth: 4, heightCm: 165 } } as RoadmapFile);

const extraction = ({ type, scan, day = '2026-10-20' }: Letter): UnifiedExtractionResult => ({
  classification: 'scan_result', reportDate: null, values: [], additionalValues: [], unrecognized: [],
  document: { classification: 'scan_result', title: 'Synthetic scan', documentDate: day, contentMarkdown: 'Synthetic', metadata: { screeningType: type, ...(scan === undefined ? {} : { scanType: scan }) } },
});
const files = (letters: Letter[]): UploadFile[] => letters.map((l, i) => ({
  id: `f${i}`, name: `f${i}.pdf`, bytes: 1, hash: `h${i}`, pages: { count: 1, truncated: false },
  status: { s: 'read', extraction: extraction(l), choices: { ...NO_CHOICES, document: l.fix ?? {} } },
}));
const saving = (platform: 'web' | 'phone', picked: UploadFile[]): UploadState =>
  ({ phase: 'saving', platform, run: 1, files: picked, started: NOW, firstRead: NOW, attempt: 1 });
async function save(s: UploadState, record = RECORD, at = record): Promise<RoadmapFile> {
  let n = 0;
  const out = await uploadSave(s, record, NOW, false, { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {}, now: () => NOW, newId: () => `id-${n++}` }, PERSON);
  if (!out.ok) throw new Error(out.reason);
  return out.commit(at).file;
}
const web = (...letters: Letter[]) => save(saving('web', files(letters)));
const field = (f: RoadmapFile, key: string) => (f.screenings as unknown as Record<string, unknown>)[screeningFieldName(key)];
const held = (f: RoadmapFile, type: ScreeningId) => [field(f, ruleOf(type).choice.key) ?? null, field(f, ruleOf(type).dateKey!) ?? null];
const cards = (f: RoadmapFile, type: ScreeningId) => computePlan(f, new Date(NOW)).results.suggestions.map((s) => s.id).filter((id) => id.startsWith(`screening-${type}`));

const NAMED = [
  ['colorectal', 'colonoscopy', 'colonoscopy_10yr', 'Colonoscopy (every 10 years)'],
  ['breast', 'mammogram', 'annual', 'Annual'],
  ['lung', 'ct', 'annual_ldct', 'Annual low-dose CT'],
  ['dexa', 'dexa', 'dexa_scan', 'Had a DEXA scan'],
] as const;

describe('US-13 AC6a: the upload sets the method the report names', () => {
  it.each(NAMED)('%s, scan type %s: the web Save and an Inbox review both store %s, and the plan, reminders and form option follow', async (type, scan, method, label) => {
    const result = { extraction: extraction({ type, scan }), pages: null, bytes: 1, at: NOW };
    const sha256 = 'a'.repeat(64);
    const event = inboxReview({ phase: 'reviewing', book: { account: 'one', erase: '[0,null]', entries: [{ sha256, status: 'waiting', file: { name: 'a.pdf' }, result }] }, originals: { [sha256]: false } } as unknown as Parameters<typeof inboxReview>[0]);
    const inbox = transition(transition(initialUpload('web'), event).state, { type: 'saveStarted' }).state;
    expect(cards(RECORD, type)).toEqual([`screening-${type}`]);
    for (const [door, f] of [['web', await web({ type, scan })], ['inbox', await save(inbox)]] as const) {
      expect(held(f, type), door).toEqual([method, '2026-10-20']);
      expect(cards(f, type), door).toEqual([`screening-${type}-upcoming`]);
      expect(computeReminderSchedule(f, new Date(NOW)).some((i) => i.category === `screening_${type}`), door).toBe(true);
    }
    expect(ruleOf(type).choice.options.find((o) => o.value === method)?.label).toBe(label);
  });

  it('a report that does not name the test, and any FIT, cervical or prostate report, saves its date and no method', async () => {
    const scans = [undefined, null, 7, 'other', 'ultrasound', 'mri', 'xray', 'Colonoscopy', ['colonoscopy'], ['mammogram'], ['ct'], ['dexa']];
    for (const [type, named] of [...NAMED, ['cervical', null] as const]) {
      for (const scan of [...scans, 'colonoscopy', 'mammogram', 'ct', 'dexa'].filter((s) => s !== named))
        expect(held(await web({ type, scan }), type), `${type} ${String(scan)}`).toEqual([null, '2026-10-20']);
    }
    const man = { ...RECORD, profile: { ...RECORD.profile, sex: 'male' as const } };
    const out = await uploadSave(saving('web', files([{ type: 'prostate', scan: 'other' }])), man, NOW, false, { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {} }, { age: 66, sex: 'male' });
    expect(out.ok && held(out.commit(man).file, 'prostate')).toEqual([null, '2026-10-20']);
  });

  it('a stored answer stays byte for byte, one saved while the upload was open and one this build cannot read included', async () => {
    for (const [type, scan] of NAMED) {
      const { key, options } = ruleOf(type).choice;
      for (const answer of [...options.map((o) => o.value), 'a_later_method']) {
        const record = setScreening(RECORD, key, answer, NOW);
        for (const seen of [record, RECORD]) {
          const f = await save(saving('web', files([{ type, scan }])), seen, record);
          expect(held(f, type), `${type} ${answer}`).toEqual([answer, '2026-10-20']);
          expect(f.screenings.fieldStamps?.[screeningFieldName(key)]).toEqual(record.screenings.fieldStamps?.[screeningFieldName(key)]);
        }
      }
    }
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
        for (const f of [ours, ...merged(ours, read)]) expect(held(f, type)).toEqual([method, '2026-10-20']);
        for (const answer of [...options.map((o) => o.value).filter((v) => v !== method), ''])
          for (const f of merged(ours, setScreening(answer ? other : setScreening(other, key, method, LATER), key, answer, LATER))) expect(held(f, type), `${type} ${answer}`).toEqual([answer, '2026-10-20']);
      }
    }
  });

  it('a cleared answer counts as none, and the method is written as the form writes it: a follow-up time left without a method goes', async () => {
    const left = setScreening(RECORD, 'colorectal_followup_interval_years', '3', NOW);
    const f = await save(saving('web', files([{ type: 'colorectal', scan: 'colonoscopy' }])), left);
    expect([field(f, 'colorectal_followup_interval_years'), saveRecordScreening(left, 'colorectal_method', 'colonoscopy_10yr', NOW).screenings.colorectalFollowupIntervalYears]).toEqual([null, null]);
    expect(held(await save(saving('web', files([{ type: 'breast', scan: 'mammogram' }])), setScreening(RECORD, 'breast_frequency', '', NOW)), 'breast')).toEqual(['annual', '2026-10-20']);
    const [older, newer] = ['3', '5'].map((v, i) => setScreening(RECORD, 'colorectal_followup_interval_years', v, `2026-11-02T00:00:0${i}.000Z`));
    const ours = await save(saving('web', files([{ type: 'colorectal', scan: 'colonoscopy' }])), older);
    expect([older, newer].map((f) => field(mergeFiles(ours, f, { deviceId: 'x', now: NOW }), 'colorectal_followup_interval_years'))).toEqual([null, 5]);
  });

  it('an unticked box, a removed date, a phone Save and a date no later than the record\'s set no method', async () => {
    const scope = { type: 'colorectal', scan: 'colonoscopy' } as const;
    for (const fix of [{ screening: false }, { date: null }]) expect(held(await web({ ...scope, fix }), 'colorectal')).toEqual([null, null]);
    expect(held(await save(saving('phone', files([scope]))), 'colorectal')).toEqual([null, null]);
    const dated = setScreening(RECORD, 'colorectal_last_date', '2026-10-25', NOW);
    for (const seen of [dated, RECORD]) expect(held(await save(saving('web', files([scope])), seen, dated), 'colorectal')).toEqual([null, '2026-10-25']);
  });

  it('two letters of one type: the method comes from a letter on the date saved, in either order', async () => {
    const scope = (day: string): Letter => ({ type: 'colorectal', scan: 'colonoscopy', day }), fit = (day: string): Letter => ({ type: 'colorectal', scan: 'other', day });
    for (const [a, b, want] of [
      [scope('2020-03-02'), fit('2026-10-20'), [null, '2026-10-20']],
      [fit('2025-03-02'), scope('2026-10-20'), ['colonoscopy_10yr', '2026-10-20']],
      [scope('2026-10-20'), fit('2026-10-20'), ['colonoscopy_10yr', '2026-10-20']],
    ] as const) for (const pair of [[a, b], [b, a]]) expect(held(await web(...pair), 'colorectal')).toEqual(want);
  });
});
