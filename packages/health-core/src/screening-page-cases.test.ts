/**
 * US-83 AC5 and US-77 AC30, AC57: where each question of a screening stands, as one table from screening-page.ts. ScreeningPageTableTests.swift
 * replays it on the iPhone's ScreeningRecord. Made-up answers; the words are the form's own. After a change: regenerate with -u, check the
 * Swift against each changed row, then set its `tableSHA256`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readCode } from '../../../tests/source-code.mjs';
import type { FormGroup } from './input-form';
import { recordScreeningForms } from './record-screening-form';
import { createEmptyFile, type ScreeningTestId } from './roadmap-file';
import { keepsHistory, recordScreeningTest, screeningHistory, type ScreeningHistoryEntry } from './screening-history';
import { screeningPage } from './screening-page';
import { saveRecordScreening } from './record-writes';
import type { ScreeningInputs } from './types';

const NOW = '2026-12-10T00:00:00.000Z';
type Test = [ScreeningTestId, string, string, string | null];
type Person = { who: string; age: number; sex: 'male' | 'female'; answers?: ScreeningInputs; tests?: Test[]; then?: [string, string] };

const PEOPLE: Person[] = [
  { who: 'woman 55, nothing answered', age: 55, sex: 'female' },
  { who: 'woman 66, nothing answered', age: 66, sex: 'female' },
  { who: 'man 55, wants PSA', age: 55, sex: 'male', answers: { prostateDiscussion: 'will_screen' } },
  { who: 'man 65, smoker, no scan', age: 65, sex: 'male', answers: { lungSmokingHistory: 'former_smoker', lungPackYears: 30 } },
  { who: 'woman 60, methods without a month', age: 60, sex: 'female', answers: { colorectalMethod: 'fit_annual', breastFrequency: 'biennial', cervicalMethod: 'not_yet_started', dexaScreening: 'not_yet_started' } },
  { who: 'woman 60, months and no result', age: 60, sex: 'female', answers: { colorectalMethod: 'fit_annual', colorectalLastDate: '2025-09', breastFrequency: 'annual', breastLastDate: '2025-05-14' } },
  { who: 'woman 66, abnormal and booked', age: 66, sex: 'female', answers: { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-05', colorectalResult: 'abnormal', colorectalFollowupStatus: 'scheduled', colorectalFollowupDate: '2027-01' },
    tests: [['colorectal', 'colonoscopy_10yr', '2014-03', 'normal'], ['dexa', 'dexa_scan', '2026-02', 'osteoporosis']] },
  { who: 'man 65, smoker, two scans', age: 65, sex: 'male', answers: { lungSmokingHistory: 'current_smoker', lungPackYears: 30 }, tests: [['lung', 'annual_ldct', '2024-06', 'normal'], ['lung', 'annual_ldct', '2025-06', 'normal']] },
  { who: 'man 65, two scans, then never smoked', age: 65, sex: 'male', answers: { lungSmokingHistory: 'former_smoker', lungPackYears: 30 }, tests: [['lung', 'annual_ldct', '2024-06', 'normal'], ['lung', 'annual_ldct', '2025-06', 'normal']],
    then: ['lung_smoking_history', 'never_smoked'] },
  { who: 'man 65, never smoked, two scans', age: 65, sex: 'male', answers: { lungSmokingHistory: 'never_smoked' }, tests: [['lung', 'annual_ldct', '2024-06', 'normal'], ['lung', 'annual_ldct', '2025-06', 'normal']] },
  { who: 'woman 78, a cervical test at 76', age: 78, sex: 'female', tests: [['cervical', 'hpv_every_5yr', '2024-12', 'normal']] },
];

type Row = { name: string; group: FormGroup; history: ScreeningHistoryEntry[] };
const rowsOf = ({ who, age, sex, answers, tests = [], then }: Person): Row[] => {
  let file = createEmptyFile({ deviceId: 'page', now: '2026-12-01T00:00:00.000Z' });
  file.profile = { ...file.profile, sex, birthYear: 2026 - age, birthMonth: 1, heightCm: 170 };
  file.screenings = { ...file.screenings, ...answers };
  for (const [screening, method, date, result] of tests) file = recordScreeningTest(file, { screening, method, date, result }, NOW);
  if (then) file = saveRecordScreening(file, ...then, NOW);
  return recordScreeningForms(file, new Date(NOW)).screenings.flatMap((s) => s.groups)
    .map((group) => ({ name: `${who}: ${group.id}`, group, history: keepsHistory(group.id as ScreeningTestId) ? screeningHistory(file, group.id as ScreeningTestId).map((e, i) => ({ ...e, id: e.id && `r${i}` })) : [] }));
};
const rows = PEOPLE.flatMap(rowsOf);
const row = (name: string) => rows.find((r) => r.name === name)!;
// The history leaves out a month after the record's save stamp, and an erase elsewhere can leave rows with none of them current.
const booked = row('woman 66, abnormal and booked: colorectal');
const GONE = booked.group.fields.filter((f) => !('key' in f && f.key === 'colorectal_last_date'));
rows.push(
  { ...booked, name: 'the form holds a test the history does not', history: [] },
  { ...booked, name: 'no test is current', history: booked.history.map((e) => ({ ...e, current: false })) },
  { ...booked, name: 'the form asks no month', group: { ...booked.group, fields: GONE } },
);

const table = () => rows.map((r) => ({ ...r, page: screeningPage(r.group, r.history) }));
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

it('equals the committed table', async () => {
  expect(new Set(rows.map((r) => r.name)).size).toBe(rows.length);
  await expect(asciiJson(table())).toMatchFileSnapshot('./__fixtures__/screening-page-cases.json');
});

it('US-83 AC5: a dated test\'s own answers are read, and every other question is asked once', () => {
  for (const { name, group, page } of table()) {
    const all = group.fields.map((f) => (f.kind === 'measurement' ? f.metric : f.key));
    const own = page.latest ? all.filter((key) => /_(method|frequency|last_date|result)$|^lung_screening$|^dexa_screening$/.test(key)) : [];
    expect([...page.followup, ...page.asked].sort(), name).toEqual(all.filter((key) => !own.includes(key)).sort());
    expect(own, name).toEqual(expect.arrayContaining(page.shown));
  }
  const page = (name: string) => table().find((r) => r.name === name)!.page;
  expect(page('woman 66, abnormal and booked: colorectal')).toMatchObject({
    latest: { method: 'fit_annual', date: '2026-05', result: 'abnormal' }, shown: ['colorectal_method', 'colorectal_last_date', 'colorectal_result'],
    followup: ['colorectal_followup_status', 'colorectal_followup_date'], asked: [], past: [{ line: 'Mar 2014 · Colonoscopy (every 10 years) · Normal' }],
    seen: { method: 'fit_annual', date: '2026-05', result: 'abnormal' },
  });
  expect(page('man 65, smoker, two scans: lung')).toMatchObject({ shown: ['lung_last_date', 'lung_result'], asked: ['lung_smoking_history', 'lung_pack_years'] });
  expect(page('woman 60, methods without a month: colorectal')).toMatchObject({ latest: undefined, asked: ['colorectal_method', 'colorectal_last_date'] });
  expect(page('no test is current')).toMatchObject({ latest: undefined, followup: [], past: [{}, {}] });
  expect(page('the form asks no month')).toMatchObject({ shown: [], latest: { line: 'May 2026 · FIT test (annual) · Abnormal' } });
  expect(page('man 55, wants PSA: prostate')).toMatchObject({ asked: ['prostate_discussion', 'psa'], adds: false, tests: undefined, seen: undefined });
  // A test the form no longer asks about is still corrected and removed, and none is added.
  const kept = { adds: false, methodQuestion: undefined, tests: { methods: [], results: expect.arrayContaining([{ value: 'normal', label: 'Normal' }]), resultQuestion: 'Result' } };
  expect(page('man 65, two scans, then never smoked: lung')).toMatchObject({ ...kept, latest: undefined, past: [{ line: 'Jun 2025 · Normal' }, { line: 'Jun 2024 · Normal' }] });
  expect(page('man 65, never smoked, two scans: lung')).toMatchObject({ ...kept, latest: { line: 'Jun 2025 · Normal' }, past: [{ line: 'Jun 2024 · Normal' }] });
});

it('matches the hash the iPhone replay was checked against', () => {
  const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/screening-page-cases.json'))).digest('hex');
  const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/ScreeningPageTableTests.swift'));
  expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'check the Swift against each changed row, then update tableSHA256').toBe(hash);
});
