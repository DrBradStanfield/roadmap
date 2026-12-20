import { describe, expect, it } from 'vitest';
import { buildRecordScreen } from '../src/record-screen';
import { createEmptyFile, type RoadmapFile } from '../src/roadmap-file';
import { phonePlanRows } from '../src/record-plan-rows';

/** No PSA saved and no screening question: the rows below do not turn on them. */
const none = { psa: { latest: null }, screenings: [], screeningNote: null };

it('uses caller ids for tile pages and both eGFR links', () => {
  const rows = phonePlanRows({ ...none, labTests: [{ series: 'lab', metric: 'egfr' }], egfr: { source: 'lab' } }, [],
    subject => subject.kind === 'core' ? 'page-' + subject.metric : 'test-' + subject.kind);
  expect(rows.tilePages).toHaveProperty('page-waist', ['whtr']);
  expect(rows.tilePages).not.toHaveProperty('waist');
  expect(rows.egfrOpens).toBe('test-lab');
  expect(rows.egfrHides).toBe('test-lab');
});

// US-77 AC46: a calculated eGFR opens creatinine's page, which shows it; a lab eGFR opens its own history, so no page
// shows it as an extra.
it('names the page that shows the eGFR value when the row opens creatinine', () => {
  const idOf = (subject: { kind: string; metric?: string }) => subject.kind === 'core' ? 'page-' + subject.metric : 'test-' + subject.kind;
  const calculated = phonePlanRows({ ...none, labTests: [], egfr: { source: 'calculated' } }, [], idOf);
  expect(calculated.egfrOpens).toBe('page-creatinine');
  expect(calculated.egfrOnPage).toBe('page-creatinine');
  const lab = phonePlanRows({ ...none, labTests: [{ series: 'lab', metric: 'egfr' }], egfr: { source: 'lab' } }, [], idOf);
  expect(lab.egfrOnPage).toBeNull();
  // A lab eGFR the record holds no lab row for opens creatinine, which then shows it.
  expect(phonePlanRows({ ...none, labTests: [], egfr: { source: 'lab' } }, [], idOf).egfrOnPage).toBe('page-creatinine');
  expect(phonePlanRows({ ...none, labTests: [], egfr: null }, [], idOf).egfrOnPage).toBeNull();
});

// US-77 AC48: where a saved PSA shows is decided once, here, for both clients: under Blood tests (listsPsa) unless a
// screening question shown holds its field. The pure rule first, then a table through the record screen both read.
const NOW = '2026-12-15T00:00:00.000Z';
const field = { kind: 'measurement', metric: 'psa' };
const asked = [{ groups: [{ id: 'colorectal', fields: [{ kind: 'choice' }] }, { id: 'prostate', fields: [{ kind: 'choice' }, field] }] }];
const noField = [{ groups: [{ id: 'colorectal', fields: [{ kind: 'choice' }] }] }];
const prostateGroup = [{ groups: [{ id: 'prostate', fields: [{ kind: 'choice' }] }] }];
const latest = { id: 'psa-1', value: '1.2', day: '2026-11-01' };

describe('phonePlanRows listsPsa (US-77 AC48)', () => {
  it.each([
    ['a saved PSA, no screening question holds its field', latest, noField, null, true],
    ['a saved PSA, no screening question at all', latest, [], null, true],
    ['a saved PSA, a screening question shown holds its field', latest, asked, null, false],
    ['a saved PSA, the screening note stands in for every question', latest, asked, 'No screening applies.', true],
    ['no PSA saved, no screening question holds its field', null, noField, null, false],
    ['no PSA saved, a screening question shown holds its field', null, asked, null, false],
  ])('%s', (_name, psa, screenings, screeningNote, lists) => {
    const rows = phonePlanRows({ labTests: [], egfr: null, psa: { latest: psa }, screenings, screeningNote }, [], () => 'id');
    expect(rows.listsPsa).toBe(lists);
  });
});

describe('phonePlanRows offersPsa: a PSA saved, or the prostate group on screen (US-77 AC48)', () => {
  it.each([
    ['a PSA saved, no prostate group', latest, noField, null, true],
    ['a PSA saved, the prostate group asking for it', latest, asked, null, true],
    ['none saved, the prostate group unanswered', null, prostateGroup, null, true],
    ['none saved, the prostate group asking for it', null, asked, null, true],
    ['none saved, no prostate group', null, noField, null, false],
    ['none saved, the screening note in place of the questions', null, prostateGroup, 'No screening applies.', false],
  ])('%s', (_name, psa, screenings, screeningNote, offers) => {
    expect(phonePlanRows({ labTests: [], egfr: null, psa: { latest: psa }, screenings, screeningNote }, [], () => 'id').offersPsa).toBe(offers);
  });
});

type Psa = 'active' | 'entered-in-error' | 'none';
function record(sex: 'male' | 'female', age: number, answer: string | null, psa: Psa): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'test', now: NOW });
  file.profile = { ...file.profile, sex, birthYear: 2026 - age, birthMonth: 1, heightCm: 175 };
  if (answer) file.screenings = { ...file.screenings, prostateDiscussion: answer } as RoadmapFile['screenings'];
  if (psa !== 'none') {
    file.measurements = [{
      id: 'psa-1', recordedAt: '2026-11-01', metricType: 'psa', value: 1.2, createdAt: NOW,
      source: 'manual', status: psa, correctsId: null, externalId: null,
    } as RoadmapFile['measurements'][number]];
  }
  return file;
}

const screen = (file: RoadmapFile) => buildRecordScreen(file, NOW, {}, {
  idOf: (s) => JSON.stringify(s), documentShelf: () => null, products: null,
}).myData;

/** Each case: sex, age, the prostate answer (null: unanswered), the PSA, then where it shows and whether the add sheet
 *  offers PSA, written out. A man of 56 has the prostate group on screen; a man of 40 and every woman do not. Only "will
 *  screen" puts the PSA field in that group. */
type Case = readonly [string, 'male' | 'female', number, string | null, Psa, 'bloodTests' | 'screening' | 'nowhere', boolean];
const row = (sex: 'male' | 'female', age: number, answer: string | null, psa: Psa, shows: Case[5], offers: boolean): Case =>
  [`${sex} ${age}, ${answer ?? 'unanswered'}, PSA ${psa}`, sex, age, answer, psa, shows, offers];
const CASES: Case[] = [
  row('male', 40, null, 'active', 'bloodTests', true),
  row('male', 40, null, 'entered-in-error', 'nowhere', false),
  row('male', 40, null, 'none', 'nowhere', false),
  row('male', 40, 'not_yet', 'active', 'bloodTests', true),
  row('male', 40, 'not_yet', 'entered-in-error', 'nowhere', false),
  row('male', 40, 'not_yet', 'none', 'nowhere', false),
  row('male', 40, 'elected_not_to', 'active', 'bloodTests', true),
  row('male', 40, 'elected_not_to', 'entered-in-error', 'nowhere', false),
  row('male', 40, 'elected_not_to', 'none', 'nowhere', false),
  row('male', 40, 'will_screen', 'active', 'bloodTests', true),
  row('male', 40, 'will_screen', 'entered-in-error', 'nowhere', false),
  row('male', 40, 'will_screen', 'none', 'nowhere', false),
  row('male', 56, null, 'active', 'bloodTests', true),
  row('male', 56, null, 'entered-in-error', 'nowhere', true),
  row('male', 56, null, 'none', 'nowhere', true),
  row('male', 56, 'not_yet', 'active', 'bloodTests', true),
  row('male', 56, 'not_yet', 'entered-in-error', 'nowhere', true),
  row('male', 56, 'not_yet', 'none', 'nowhere', true),
  row('male', 56, 'elected_not_to', 'active', 'bloodTests', true),
  row('male', 56, 'elected_not_to', 'entered-in-error', 'nowhere', true),
  row('male', 56, 'elected_not_to', 'none', 'nowhere', true),
  row('male', 56, 'will_screen', 'active', 'screening', true),
  row('male', 56, 'will_screen', 'entered-in-error', 'nowhere', true),
  row('male', 56, 'will_screen', 'none', 'nowhere', true),
  row('female', 40, null, 'active', 'bloodTests', true),
  row('female', 40, null, 'entered-in-error', 'nowhere', false),
  row('female', 40, null, 'none', 'nowhere', false),
  row('female', 40, 'not_yet', 'active', 'bloodTests', true),
  row('female', 40, 'not_yet', 'entered-in-error', 'nowhere', false),
  row('female', 40, 'not_yet', 'none', 'nowhere', false),
  row('female', 40, 'elected_not_to', 'active', 'bloodTests', true),
  row('female', 40, 'elected_not_to', 'entered-in-error', 'nowhere', false),
  row('female', 40, 'elected_not_to', 'none', 'nowhere', false),
  row('female', 40, 'will_screen', 'active', 'bloodTests', true),
  row('female', 40, 'will_screen', 'entered-in-error', 'nowhere', false),
  row('female', 40, 'will_screen', 'none', 'nowhere', false),
  row('female', 56, null, 'active', 'bloodTests', true),
  row('female', 56, null, 'entered-in-error', 'nowhere', false),
  row('female', 56, null, 'none', 'nowhere', false),
  row('female', 56, 'not_yet', 'active', 'bloodTests', true),
  row('female', 56, 'not_yet', 'entered-in-error', 'nowhere', false),
  row('female', 56, 'not_yet', 'none', 'nowhere', false),
  row('female', 56, 'elected_not_to', 'active', 'bloodTests', true),
  row('female', 56, 'elected_not_to', 'entered-in-error', 'nowhere', false),
  row('female', 56, 'elected_not_to', 'none', 'nowhere', false),
  row('female', 56, 'will_screen', 'active', 'bloodTests', true),
  row('female', 56, 'will_screen', 'entered-in-error', 'nowhere', false),
  row('female', 56, 'will_screen', 'none', 'nowhere', false),
];

describe('the record screen both clients read (US-77 AC48)', () => {
  it.each(CASES)('%s', (_name, sex, age, answer, psa, shows, offers) => {
    const data = screen(record(sex, age, answer, psa));
    const inScreening = data.screeningNote === null && data.screenings.some((s) => s.groups.some((g) =>
      g.fields.some((f) => f.kind === 'measurement' && f.metric === 'psa')));
    const where = data.planRows.listsPsa ? 'bloodTests' : inScreening && psa === 'active' ? 'screening' : 'nowhere';
    expect(where).toBe(shows);
    expect(data.planRows.listsPsa && inScreening, 'never both').toBe(false);
    expect(data.planRows.offersPsa).toBe(offers);
  });

  it('the table reaches both places: the field for a man of 56 who will screen, Blood tests otherwise', () => {
    expect(screen(record('male', 56, 'will_screen', 'active')).planRows.listsPsa).toBe(false);
    expect(screen(record('male', 56, 'not_yet', 'active')).planRows.listsPsa).toBe(true);
    expect(screen(record('male', 56, null, 'active')).planRows.listsPsa).toBe(true);
    expect(screen(record('female', 56, null, 'active')).planRows.listsPsa).toBe(true);
  });
});
