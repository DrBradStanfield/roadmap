import type { ApiProfile, ApiScreening } from './mappings';
import type { FileScreenings, RoadmapFile, RoadmapProfile } from './roadmap-file';
import type { ScreeningInputs } from './types';
import { encodeSex, encodeUnitSystem, isSex } from './profile-codes';
import { SCREENING_KEYS } from './upsert-schemas';
import { fieldWrittenAfter } from './merge-fields';
import { timeOf } from './record-time';
import { followupIsEarlier, screeningDate } from './screening-inputs';
import { AGREED_NOT_HAVING, SCREENING_RULES, asksEachResult, chainKeys, followupStarted, followupStatusKey, opensFollowup, type ScreeningRule } from './screening-rules';

export function screeningFieldName(key: string): keyof ScreeningInputs {
  return key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof ScreeningInputs;
}

// Names are never stored in the file.
export function fileProfileToApi(p: RoadmapProfile): ApiProfile {
  return {
    // encodeSex would read anything other than male or female as female.
    sex: isSex(p.sex) ? encodeSex(p.sex) : null,
    birthYear: p.birthYear ?? null,
    birthMonth: p.birthMonth ?? null,
    unitSystem: p.unitSystem ? encodeUnitSystem(p.unitSystem) : null,
    firstName: null,
    lastName: null,
    height: p.heightCm ?? null,
    alcohol: p.alcohol ?? null,
  };
}

const testFields = (r: ScreeningRule) => [r.result!.key, r.dateKey!, r.choice.key].map(screeningFieldName);

// The fields of the test that "Not having it" or "Scheduled" is given for. `stampFields` counts from them.
export function answerAbout(key: string, value: string): string[] | undefined {
  const r = value === AGREED_NOT_HAVING || value === 'scheduled' ? SCREENING_RULES.find((x) => followupStatusKey(x) === key) : undefined;
  return r?.result && r.dateKey ? testFields(r) : undefined;
}

// The answer is about one dated test, so it must be written strictly after that test's result, last date and method.
// An older app keeps the word beside a newer test. Its write outranks the answer.
// The answer's counter is one above its own test's, so an equal or higher one is a test it was not given for.
export function agreedAnswerCounts(s: FileScreenings, r: ScreeningRule): boolean {
  if (!r.result || !r.dateKey) return false;
  const status = screeningFieldName(followupStatusKey(r));
  const test = testFields(r);
  return s[status] === AGREED_NOT_HAVING && !!s[screeningFieldName(r.dateKey)] && savedAfter(s, status, test);
}

// The record proves a separate, later test only when the add-a-test sheet, the one way of saving that says "a new test", saved its row and this result
// at the same moment, nothing was corrected or changed since, and an abnormal test from no later than the completed follow-up still stands (US-07 AC1o).
function repeatProven(s: FileScreenings, r: ScreeningRule, history: RoadmapFile['screeningHistory'] = []): boolean {
  const [result, status, date, last, method] = [...chainKeys(r).slice(0, 3), r.dateKey!, r.choice.key].map(screeningFieldName), of = (key: typeof result) => String(s[key] ?? '');
  const rows = history.filter((t) => t.screening === r.id && t.status === 'active' && opensFollowup(r, t.result ?? ''));
  return of(status) === 'completed' && !!screeningDate(of(date)) && fieldWrittenAfter(s, result, [last, method]) && rows.some((t) => t.date <= of(date).slice(0, 7))
    && rows.some((t) => !t.correctsId && t.createdAt === s.fieldStamps?.[result]?.updatedAt && t.date === of(last).slice(0, 7) && t.method === of(method));
}

// Was `field` saved after every one of `others`, by time and by counter? A counter passes every answer its device had read,
// or for "Not having it" and "Scheduled" its own test's, so it catches a wrong clock.
function savedAfter(s: FileScreenings, field: string, others: readonly string[]): boolean {
  const counter = (f: string) => s.fieldStamps?.[f]?.lamport ?? 0;
  return fieldWrittenAfter(s, field, others) && others.every((f) => counter(f) < counter(field));
}

// Removing a later test saves the date of the one before it again, so that date looks new. The test is an old one when a later test was removed,
// and its own row is older than the answer or was logged as the removed one was added. A row that corrects the removed one is the same test, edited.
function putBack(rows: RoadmapFile['screeningHistory'], month: string, answeredAt: string | undefined): boolean {
  const removed = rows.filter((t) => t.status !== 'active' && t.date > month);
  return rows.some((t) => t.status === 'active' && t.date === month && removed.some((o) => (o.createdAt === t.createdAt && t.correctsId !== o.id) || timeOf(t.createdAt) <= timeOf(answeredAt)));
}

// Is the stored follow-up an earlier test's? By its month, or with no month when this test's date was saved after it.
// A booking's counter is one above its own test's, so a date with an equal or higher one, not saved with it, is another test's.
function followupEarlier(s: FileScreenings, r: ScreeningRule, history: RoadmapFile['screeningHistory'] = []): boolean {
  if (!r.result || !r.dateKey) return false;
  const status = screeningFieldName(followupStatusKey(r)), last = screeningFieldName(r.dateKey), rows = history.filter((t) => t.screening === r.id);
  const stamp = (f: string) => s.fieldStamps?.[f], [booked, dated] = [status, last].map((f) => stamp(f)?.lamport ?? 0);
  const other = s[status] === 'scheduled' && booked > 0 && (dated > booked || (dated === booked && stamp(last)?.updatedAt !== stamp(status)?.updatedAt));
  return followupIsEarlier(r, (key) => s[screeningFieldName(key)],
    () => (other || savedAfter(s, last, [status])) && !putBack(rows, String(s[last]).slice(0, 7), s.fieldStamps?.[status]?.updatedAt));
}

// Taking an abnormal result back, a follow-up answer that needs no month, or a new follow-up blanks what it ends even when this device holds none,
// so the blank beats one another device gave before. It takes the answer's own stamp: one more write could make an older "Not having it" count.
// It decides on the stored answers: a booking that no longer counts reads as blank, and its result still ends it.
export function endedFollowup({ screenings: s, screeningHistory }: RoadmapFile, key: string, value: string): Partial<FileScreenings> {
  // A new booking is judged as a booking, so it never takes over a month from before the test, whatever answer held it.
  const r = SCREENING_RULES.find((x) => chainKeys(x).includes(key)), given = r && key === followupStatusKey(r) && value === 'scheduled' ? { ...s, [screeningFieldName(key)]: value } : s;
  const earlier = !!r && followupEarlier(given, r, screeningHistory);
  if (!r) return {};
  const [result, status, date] = chainKeys(r), booked = key === result && s[screeningFieldName(status)] === 'scheduled';
  // "Completed" for bowel and bone density is written as stored, month included.
  if (!((earlier && !(key === status && value === 'completed')) || booked || asksEachResult(r))) return {};
  const ends = key === result ? (opensFollowup(r, String(s[screeningFieldName(result)] ?? '')) && !opensFollowup(r, value) ? [status, date] : [])
    : key === status && (followupStarted(value) ? !followupStarted(s[screeningFieldName(status)]) || earlier : true) ? [date] : [];
  return Object.fromEntries(ends.map((k) => [screeningFieldName(k), null]));
}

// Every reader of raw answers goes through here. An answer that no longer counts reads as blank; the file keeps it.
// The month of an earlier colorectal booking stays, so the form asks the result again and that save ends the booking.
export function countedScreenings(s: FileScreenings, history?: RoadmapFile['screeningHistory']): FileScreenings {
  const blank = SCREENING_RULES.flatMap((r) => {
    const status = followupStatusKey(r), value = s[screeningFieldName(status)], earlier = followupEarlier(s, r, history);
    // The month left beside no status is what tells the cervical card a proven second test from the rest.
    const proven = earlier && r.newAbnormalRestarts === 'discuss' && repeatProven(s, r, history), stray = asksEachResult(r) && !followupStarted(value) && !!s[screeningFieldName(`${r.id}_followup_date`)];
    return [...(earlier || (value === AGREED_NOT_HAVING && !agreedAnswerCounts(s, r)) ? [status] : []), ...((earlier && !proven && r.id !== 'colorectal') || stray ? [`${r.id}_followup_date`] : [])];
  });
  return blank.length === 0 ? s : { ...s, ...Object.fromEntries(blank.map((key) => [screeningFieldName(key), null])) };
}

export function fileScreeningRows(stored: FileScreenings, history?: RoadmapFile['screeningHistory']): ApiScreening[] {
  const s = countedScreenings(stored, history);
  const rows: ApiScreening[] = [];
  for (const key of SCREENING_KEYS) {
    const v = (s as unknown as Record<string, unknown>)[screeningFieldName(key)];
    if (v !== undefined && v !== null && v !== '') {
      rows.push({ id: key, screeningKey: key, value: String(v), updatedAt: s.updatedAt });
    }
  }
  return rows;
}
