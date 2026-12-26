// US-07 AC1n: a breast, cervical or lung follow-up marked "Completed" with no month asks for the month on every plan,
// never reads as up to date, and is reminded about 12 months after the test. Cards and dates below are written by hand.
import { describe, expect, it } from 'vitest';
import { applyEdit } from '../../../ios/engine/my-data';
import { phoneReminders } from '../../../ios/engine/reminders';
import { screenCallers } from './record-screen.test-helpers';
import { buildChatContextJson, chatContextOf } from '../src/chat-context';
import { buildErasedFile } from '../src/erase';
import { fileScreeningRows } from '../src/file-inputs';
import { screeningForm, screeningWrites } from '../src/input-form';
import { callTool } from '../src/mcp-tools';
import { mergeFiles } from '../src/merge';
import { computePlan } from '../src/plan';
import { computeRecordPlan } from '../src/record-plan';
import { saveRecordScreening } from '../src/record-writes';
import { computeReminderSchedule } from '../src/reminder-schedule';
import { createEmptyFile, type RoadmapFile } from '../src/roadmap-file';
import { screeningsToInputs } from '../src/screening-inputs';
import { setScreening } from '../src/state-edits';
import { screeningBox, writeScreeningDates } from '../src/upload-screening';
import { buildVisitReport, visitExtras } from '../src/visit-report';

type Id = 'breast' | 'cervical' | 'lung' | 'dexa' | 'colorectal';
type Pairs = ReadonlyArray<readonly [string, string]>;
const at = (n: number) => new Date(Date.UTC(2026, 5, 20, 0, n)).toISOString();
const inputs = (f: RoadmapFile) => screeningsToInputs(fileScreeningRows(f.screenings), new Date(at(59)));
const person = (sex: 'female' | 'male', birthYear: number, packs = '30'): RoadmapFile => {
  const f = createEmptyFile({ deviceId: 'd', now: at(0) });
  const file: RoadmapFile = { ...f, profile: { ...f.profile, sex, birthYear, birthMonth: 1, heightCm: 170 } };
  return ([['lung_smoking_history', 'former_smoker'], ['lung_pack_years', packs]] as Pairs).reduce((g, [k, v]) => saveRecordScreening(g, k, v, at(1)), file);
};

// Each way an answer is saved. The form's rows go through the page's own writes, the phone's through its edit door.
const web = (f: RoadmapFile, n: number, pairs: Pairs) => pairs.reduce((g, [k, v]) => screeningWrites(inputs(g), k, v).reduce((h, [key, value]) => setScreening(h, key, value, at(n)), g), f);
const phone = (f: RoadmapFile, n: number, edits: Array<Parameters<typeof applyEdit>[1]>) => edits.reduce((g, edit) => {
  const done = applyEdit(g, edit, at(n));
  if (!done.ok) throw new Error(`${JSON.stringify(edit)}: ${done.message}`);
  return done.file;
}, f);
const answers = (pairs: Pairs) => pairs.map(([key, value]) => ({ kind: 'screening' as const, key, value }));
const second = (id: Id): Pairs => [[`${id}_last_date`, '2026-06'], [`${id}_result`, 'abnormal']];
const completed = (id: Id): Pairs => [[`${id}_followup_status`, 'completed']];
const WAYS: Record<string, (f: RoadmapFile, id: Id, method: string) => RoadmapFile> = {
  'the web form': (f, id) => web(web(f, 10, second(id)), 11, completed(id)),
  'the phone form': (f, id) => phone(phone(f, 10, answers(second(id))), 11, answers(completed(id))),
  'the phone\'s add-a-test sheet': (f, id, method) => phone(phone(f, 10, [{ kind: 'screeningTest', screening: id, method, date: '2026-06', result: 'abnormal' }]), 11, answers(completed(id))),
  'an uploaded letter': (f, id) => web(writeScreeningDates(f, [{ key: `${id}_last_date`, date: '2026-06-10', ticked: true, scan: id === 'breast' ? 'mammogram' : 'ct', result: 'abnormal' }], at(10)).file, 11, completed(id)),
};

const own = (id: Id, list: ReadonlyArray<{ id: string; priority: string; title: string; description?: string }>) =>
  list.filter((c) => c.id.startsWith(`screening-${id}`)).map((c) => `[${c.priority}] ${c.title}: ${c.description}`);
const full = (id: Id, f: RoadmapFile, day: string) => own(id, computePlan(f, new Date(`${day}T12:00:00Z`)).results.suggestions);
const mine = (id: Id, f: RoadmapFile, day: string) => own(id, computeRecordPlan(f, new Date(`${day}T12:00:00Z`))!.suggestions);
const email = (id: Id, f: RoadmapFile, day = '2026-12-20') => computeReminderSchedule(f, new Date(`${day}T12:00:00Z`)).filter((i) => i.category === `screening_${id}`).map((i) => i.dueAt);
const phoneDue = (id: Id, f: RoadmapFile) => phoneReminders(f, new Date('2026-12-20T12:00:00Z')).upcoming.filter((i) => i.category === `screening_${id}`).map((i) => i.dueAt);

const BREAST = "[attention] Add your breast follow-up date: You've marked your breast follow-up as done. Add the month it was done to see when your next screening is due.";
const CERVICAL = "[attention] Add your colposcopy date: You've marked your colposcopy as done. Add the month it was done to see when your next screening is due.";
const LUNG = "[attention] Add your follow-up scan date: You've marked your follow-up scan as done. Add the month it was done to see when your next screening is due.";
// screening, method key, method, sex, birth year, the card, whether My health has a due card for that method.
const CASES: Array<[Id, string, string, 'female' | 'male', number, string, boolean]> = [
  ['breast', 'breast_frequency', 'annual', 'female', 1970, BREAST, true],
  ['breast', 'breast_frequency', 'biennial', 'female', 1970, BREAST, true],
  ['cervical', 'cervical_method', 'hpv_every_5yr', 'female', 1985, CERVICAL, true],
  ['cervical', 'cervical_method', 'pap_every_3yr', 'female', 1985, CERVICAL, true],
  ['cervical', 'cervical_method', 'other', 'female', 1985, CERVICAL, false],
  ['lung', 'lung_screening', 'annual_ldct', 'male', 1964, LUNG, true],
];
const FIRST = (id: Id, key: string, method: string): Pairs => [[key, method], [`${id}_last_date`, '2025-03'], [`${id}_result`, 'abnormal'], [`${id}_followup_status`, 'completed'], [`${id}_followup_date`, '2025-05']];
const followed = (id: Id, key: string, method: string, sex: 'female' | 'male', born: number) => FIRST(id, key, method).reduce((f, [k, v], i) => saveRecordScreening(f, k, v, at(2 + i)), person(sex, born));

describe.each(CASES)('US-07 AC1n: %s on %s %s, a second abnormal result in June 2026, its follow-up "Completed" with no month', (id, key, method, sex, born, card, onMyHealth) => {
  // US-13 AC6a: no cervical letter is taken over an abnormal result, and after a follow-up in May 2025 a two-yearly mammogram is due in May 2027.
  const ways = Object.keys(WAYS).filter((way) => way !== 'an uploaded letter' || ['annual', 'annual_ldct'].includes(method));
  it.each(ways)('by %s: every reader asks for the month, and the reminder is June 2027', (way) => {
    const file = WAYS[way](followed(id, key, method, sex, born), id, method), here = onMyHealth ? [card] : [];
    expect(inputs(file)).toMatchObject({ [`${id}Result`]: 'abnormal', [`${id}FollowupStatus`]: 'completed' });
    for (const day of ['2026-12-20', '2027-06-15', '2033-01-05']) {
      const now = `${day}T12:00:00.000Z`, extras = visitExtras(file, new Date(now)), said: string[] = [];
      expect([full(id, file, day), mine(id, file, day), email(id, file, day)], day).toEqual([[card], here, ['2027-06-01']]);
      const [plan, record] = (['get_plan', 'read_record'] as const).map((tool) => callTool(tool, {}, { file, now }));
      expect(own(id, JSON.parse(plan.text).suggestions)).toEqual([card]);
      expect(JSON.parse(record.text).screenings[`${id}FollowupDate`] ?? '').toBe('');
      const chat = buildChatContextJson(chatContextOf({ sex, heightCm: 170, birthYear: born, birthMonth: 1 }, 'si', [], fileScreeningRows(file.screenings), []), undefined, { now: new Date(now) })!;
      expect(own(id, JSON.parse(chat).currentSuggestions)).toEqual([card]);
      for (const { draw } of screenCallers(now, 'd')) {
        const screen = draw(JSON.stringify(file)), topics = 'topics' in screen.plan ? screen.plan.topics?.screenings.find((r) => r.group === id)?.suggestions : undefined;
        expect(own(id, topics ?? [])).toEqual(here);
        said.push(JSON.stringify(buildVisitReport(screen, extras)));
      }
      for (const printed of said) expect([printed.includes(card.slice(12).split(':')[0]), /up to date|overdue/i.test(printed)]).toEqual([onMyHealth, false]);
    }
    expect(phoneDue(id, file)).toEqual(['2027-06-01']);
  });

  const asked = WAYS['the web form'](followed(id, key, method, sex, born), id, method);
  const cards = (f: RoadmapFile) => [...full(id, f, '2026-12-20'), ...mine(id, f, '2026-12-20')].map((c) => c.split(':')[0]);
  it('the month, a later normal result, "Not having it" and an erase each end the card, and the reminder moves', () => {
    const dated = web(asked, 12, [[`${id}_followup_date`, '2026-08']]);
    expect(cards(dated).every((c) => c.startsWith('[info]') && c.endsWith('up to date'))).toBe(true);
    // 12 months after the follow-up (24 for a two-yearly mammogram), or the routine date when that comes first.
    expect(email(id, dated)).toEqual([{ annual: '2027-06-01', biennial: '2028-06-01', hpv_every_5yr: '2027-08-01', pap_every_3yr: '2027-08-01', other: '2027-06-01', annual_ldct: '2027-06-01' }[method]]);
    const normal = web(asked, 12, [[`${id}_last_date`, '2026-11'], [`${id}_result`, 'normal']]);
    expect(cards(normal).join()).not.toMatch(/Add your/);
    expect(email(id, normal)).toEqual([{ annual: '2027-11-01', biennial: '2028-11-01', hpv_every_5yr: '2031-11-01', pap_every_3yr: '2029-11-01', other: '2027-11-01', annual_ldct: '2027-11-01' }[method]]);
    // "Not having it" is offered once the answer is no longer "Completed" (US-07 AC1l).
    const declined = web(web(asked, 12, [[`${id}_followup_status`, 'not_organized']]), 13, [[`${id}_followup_status`, 'agreed_not_having']]);
    expect([full(id, declined, '2026-12-20')[0].includes('decided with your doctor'), mine(id, declined, '2026-12-20')]).toEqual([true, []]);
    const erased = buildErasedFile({ stored: asked, own: asked, device: null, ctx: { deviceId: 'd', now: at(14) } });
    expect([cards({ ...erased, profile: asked.profile }).filter((c) => c.includes('Add your')), email(id, erased)]).toEqual([[], []]);
  });

  it('two devices: the month given on one ends the card on both, in either merge order', () => {
    const dated = web(asked, 12, [[`${id}_followup_date`, '2026-08']]), other = saveRecordScreening(asked, 'prostate_discussion', 'not_yet', at(13));
    for (const [a, b] of [[dated, other], [other, dated]]) expect(cards(mergeFiles(a, b, { deviceId: 'm', now: at(20) })).join()).not.toContain('Add your');
    for (const [a, b] of [[asked, other], [other, asked]]) expect(full(id, mergeFiles(a, b, { deviceId: 'm', now: at(20) }), '2026-12-20')).toEqual([card]);
  });

  it('the form keeps the question and the month open, so the person can still answer', () => {
    const fields = screeningForm(2026 - born, sex, inputs(asked)).flatMap((s) => s.groups).find((g) => g.id === id)!.fields;
    expect(fields.flatMap((f) => ('key' in f && f.key.includes('_followup_') ? [[f.key, f.value]] : []))).toEqual([[`${id}_followup_status`, 'completed'], [`${id}_followup_date`, '']]);
  });
});

// US-13 AC6a: with no month there is no due month to compare with, so the letter may be the follow-up's own. After the month it is taken as before.
it.each([['breast', 'breast_frequency', 'annual', 'mammogram', 'female', 1970], ['breast', 'breast_frequency', 'biennial', 'mammogram', 'female', 1970], ['lung', 'lung_screening', 'annual_ldct', 'ct', 'male', 1964]] as const)(
  'US-07 AC1n, US-13 AC6a: %s on %s %s, a letter changes nothing while the month is missing, and the review says why', (id, key, method, scan, sex, born) => {
    const asked = WAYS['the web form'](followed(id, key, method, sex, born), id, method), day = '2029-07-10', now = '2029-07-12T12:00:00.000Z';
    const first = FIRST(id, key, method).slice(0, 4).reduce((f, [k, v], i) => saveRecordScreening(f, k, v, at(2 + i)), person(sex, born));
    const box = (f: RoadmapFile) => screeningBox({ screeningType: id, scanType: scan }, { title: '', day, month: null }, undefined, true, { age: 2029 - born, sex }, f, now, 'normal');
    const save = (f: RoadmapFile, result: string) => writeScreeningDates(f, [{ key: `${id}_last_date`, date: day, ticked: true, scan, result }], now);
    for (const file of [asked, first]) {
      expect(box(file)).toEqual({ line: 'This letter does not change your screening answers. If it is the report from your follow-up, update the follow-up questions. If it is a newer test and the result was abnormal, talk to your doctor.' });
      for (const result of ['normal', 'abnormal']) expect(save(file, result)).toMatchObject({ file, written: 0 });
    }
    const dated = web(asked, 12, [[`${id}_followup_date`, '2026-08']]);
    expect(box(dated)).toMatchObject({ result: 'normal' });
    expect(inputs(save(dated, 'normal').file)).toMatchObject({ [`${id}Result`]: 'normal' });
  });

// US-07 AC1j (viii): one device enters the second abnormal result, then takes it back; the other, which holds that result, answers its follow-up in between.
describe.each([['breast', 'breast_frequency', 'annual', 'female', 1970, '[urgent] Organize diagnostic imaging/biopsy'], ['cervical', 'cervical_method', 'hpv_every_5yr', 'female', 1985, '[urgent] Organize colposcopy'],
  ['lung', 'lung_screening', 'annual_ldct', 'male', 1964, '[urgent] Organize follow-up imaging']] as const)('US-07 AC1j, two devices: %s on %s %s', (id, key, method, sex, born, organize) => {
  const ANSWERS: Array<[string, Pairs]> = [['Completed, dated', [['completed', '2026-06']]], ['Completed, no month', [['completed', '']]], ['Scheduled', [['scheduled', '2026-09']]], ['Not having it', [['agreed_not_having', '']]]];
  it.each(['normal', 'awaiting', ''].flatMap((back) => ANSWERS.map(([name, [[status, month]]]) => [back, name, status, month])))('the result set back to "%s", the other device says %s: abnormal again is asked about afresh, in both merge orders', (back, _, status, month) => {
    const a = web(followed(id, key, method, sex, born), 10, second(id)), b = web(a, 11, [[`${id}_followup_status`, status], ...(month ? [[`${id}_followup_date`, month] as const] : [])]), taken = web(a, 12, [[`${id}_result`, back]]);
    for (const [x, y] of [[taken, b], [b, taken]]) {
      const file = web(mergeFiles(x, y, { deviceId: 'm', now: at(20) }), 21, [[`${id}_result`, 'abnormal']]);
      expect([full(id, file, '2026-12-20').map((c) => c.split(':')[0]), mine(id, file, '2026-12-20'), email(id, file)]).toEqual([[organize], [], ['2026-06-01']]);
      // The other device's month is gone too, so "Completed" asks for a new one.
      expect(full(id, web(file, 22, completed(id)), '2026-12-20')).toEqual([{ breast: BREAST, cervical: CERVICAL, lung: LUNG }[id]]);
    }
  });
});

// Two histories found by comparing with main. Each blank shares its answer's write, so the edit counters stay as they were.
it('US-07 AC1j, AC1l, two devices: "Not having it" does not count beside a result this device never saw, also after a result was taken back', () => {
  const one = FIRST('lung', 'lung_screening', 'annual_ldct').slice(0, 3).reduce((f, [k, v], i) => saveRecordScreening(f, k, v, at(2 + i)), person('male', 1964));
  const b = web(web(web(one, 10, [['lung_followup_status', 'completed'], ['lung_followup_date', '2025-04']]), 11, [['lung_result', 'abnormal']]), 14, [['lung_result', 'abnormal']]);
  const a = web(web(web(one, 12, [['lung_last_date', '2026-03'], ['lung_result', 'normal']]), 13, [['lung_result', 'abnormal']]), 15, [['lung_followup_status', 'agreed_not_having']]);
  for (const [x, y] of [[a, b], [b, a]]) expect(full('lung', mergeFiles(x, y, { deviceId: 'm', now: at(20) }), '2026-12-20').map((c) => c.split(':')[0])).toEqual(['[urgent] Organize follow-up imaging']);
});
it.each([['breast', 'breast_frequency', 'annual', 'female', 1970, BREAST], ['lung', 'lung_screening', 'annual_ldct', 'male', 1964, LUNG]] as const)('US-07 AC1n, two devices: %s on %s %s, "Not yet organized" on one drops a month the other gave before it', (id, key, method, sex, born, card) => {
  const both = web(followed(id, key, method, sex, born), 10, second(id));
  const a = web(web(both, 11, [[`${id}_followup_status`, 'scheduled'], [`${id}_followup_date`, '2026-08']]), 13, completed(id)), b = web(both, 12, [[`${id}_followup_status`, 'not_organized']]);
  for (const [x, y] of [[a, b], [b, a]]) expect(full(id, mergeFiles(x, y, { deviceId: 'm', now: at(20) }), '2026-12-20')).toEqual([card]);
});

it('US-07 AC1n: a first abnormal result\'s follow-up asks for its month in the same way', () => {
  const first = (id: Id, key: string, method: string, f: RoadmapFile) => FIRST(id, key, method).slice(0, 4).reduce((g, [k, v], i) => saveRecordScreening(g, k, v, at(2 + i)), f);
  const breast = first('breast', 'breast_frequency', 'biennial', person('female', 1970)), junk = { ...breast, screenings: { ...breast.screenings, breastFollowupDate: '2026-13' } };
  for (const file of [breast, junk]) expect([full('breast', file, '2026-12-20'), mine('breast', file, '2026-12-20'), email('breast', file)]).toEqual([[BREAST], [BREAST], ['2026-03-01']]);
});

it.each<[string, Id, string, string, 'female' | 'male', number, string, string]>([
  ['past 65', 'cervical', 'cervical_method', 'hpv_every_5yr', 'female', 1956, '30', CERVICAL],
  ['past 80', 'lung', 'lung_screening', 'annual_ldct', 'male', 1944, '30', LUNG],
  ['below 20 pack-years', 'lung', 'lung_screening', 'annual_ldct', 'male', 1964, '15', LUNG],
])('US-07 AC1n, AC1f, AC1g: %s, %s keeps the card on the full plan and the same reminder; My health and the phone show nothing', (_, id, key, method, sex, born, packs, card) => {
  const file = [...FIRST(id, key, method).slice(0, 4), [`${id}_last_date`, '2026-06'] as const].reduce((f, [k, v], i) => saveRecordScreening(f, k, v, at(2 + i)), person(sex, born, packs));
  expect([full(id, file, '2026-12-20'), mine(id, file, '2026-12-20'), email(id, file), phoneDue(id, file)]).toEqual([[card], [], ['2027-06-01'], []]);
});

it('US-07 AC1n: a "Completed" left beside a normal result asks for nothing', () => {
  const file = followed('breast', 'breast_frequency', 'annual', 'female', 1970);
  const left = { ...file, screenings: { ...file.screenings, breastLastDate: '2026-06', breastResult: 'normal', breastFollowupDate: null } } as unknown as RoadmapFile;
  expect([full('breast', left, '2026-12-20'), mine('breast', left, '2026-12-20')].map((l) => l.map((c) => c.split(':')[0]))).toEqual([['[info] Mammogram up to date'], ['[info] Mammogram up to date']]);
});

it('US-07 AC1j (viii), two devices: colorectal blanks only the answers it holds, so a colonoscopy booked elsewhere stays (pin)', () => {
  const one = [['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2026-06'], ['colorectal_result', 'abnormal']].reduce((f, [k, v], i) => saveRecordScreening(f, k, v, at(2 + i)), person('male', 1970));
  const booked = web(one, 11, [['colorectal_followup_status', 'scheduled'], ['colorectal_followup_date', '2026-09']]), taken = web(one, 12, [['colorectal_result', 'normal']]);
  for (const [x, y] of [[booked, taken], [taken, booked]]) {
    const file = web(mergeFiles(x, y, { deviceId: 'm', now: at(20) }), 21, [['colorectal_result', 'abnormal']]);
    expect(full('colorectal', file, '2026-07-20').map((c) => c.split(':')[0])).toEqual(['[info] Colorectal follow-up scheduled']);
  }
});

it('US-07 AC1n: colorectal and bone density keep their own cards and reminders (pin)', () => {
  const save = (f: RoadmapFile, pairs: Pairs) => pairs.reduce((g, [k, v], i) => saveRecordScreening(g, k, v, at(2 + i)), f);
  const bowel = save(person('male', 1970), [['colorectal_method', 'fit_annual'], ['colorectal_last_date', '2026-06'], ['colorectal_result', 'abnormal'], ['colorectal_followup_status', 'completed']]);
  expect([full('colorectal', bowel, '2026-12-20').map((c) => c.split(':')[0]), mine('colorectal', bowel, '2026-12-20'), email('colorectal', bowel)]).toEqual([['[attention] Add your colonoscopy date'], [], []]);
  const bone = save(person('female', 1955), [['dexa_screening', 'dexa_scan'], ['dexa_last_date', '2026-06'], ['dexa_result', 'osteoporosis'], ['dexa_followup_status', 'completed']]);
  expect([full('dexa', bone, '2026-12-20').map((c) => c.split(':')[0]), email('dexa', bone)]).toEqual([['[info] Bone density scan up to date'], ['2028-06-01']]);
});
