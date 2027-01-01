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

// Older apps can leave an answer beside a newer test. Its stamp must follow the result, date and method.
// The answer's counter is one above its test's.
export function agreedAnswerCounts(s: FileScreenings, r: ScreeningRule): boolean {
  if (!r.result || !r.dateKey) return false;
  const status = screeningFieldName(followupStatusKey(r));
  const test = testFields(r);
  return s[status] === AGREED_NOT_HAVING && !!s[screeningFieldName(r.dateKey)] && savedAfter(s, status, test);
}

// Only the add-a-test sheet proves a separate test. Its untouched row and result must share a stamp, and an
// abnormal test from before or during the completed follow-up month must remain.
function repeatProven(s: FileScreenings, r: ScreeningRule, history: RoadmapFile['screeningHistory'] = []): boolean {
  const [result, status, date] = chainKeys(r).map(screeningFieldName);
  if (!result || !status || !date || !r.dateKey) throw new Error('Repeat test needs a follow-up chain');
  const last = screeningFieldName(r.dateKey), method = screeningFieldName(r.choice.key);
  const of = (key: keyof ScreeningInputs) => String(s[key] ?? '');
  const rows = history.filter((t) => t.screening === r.id && t.status === 'active' && opensFollowup(r, t.result ?? ''));
  return of(status) === 'completed' && !!screeningDate(of(date)) && fieldWrittenAfter(s, result, [last, method]) && rows.some((t) => t.date <= of(date).slice(0, 7))
    && rows.some((t) => !t.correctsId && t.createdAt === s.fieldStamps?.[result]?.updatedAt && t.date === of(last).slice(0, 7) && t.method === of(method));
}

// Counters catch clock skew. Bookings and opt-outs advance only past their own test, other answers past
// everything the device read.
function savedAfter(s: FileScreenings, field: string, others: readonly string[]): boolean {
  const counter = (f: string) => s.fieldStamps?.[f]?.lamport ?? 0;
  return fieldWrittenAfter(s, field, others) && others.every((f) => counter(f) < counter(field));
}

// Removing a later test restamps the previous date. Check the row's age and whether it was logged alongside
// the removed test. A correction still represents the same test.
function putBack(rows: RoadmapFile['screeningHistory'], month: string, answeredAt: string | undefined): boolean {
  const removed = rows.filter((t) => t.status !== 'active' && t.date > month);
  return rows.some((t) => t.status === 'active' && t.date === month && removed.some((o) => (o.createdAt === t.createdAt && t.correctsId !== o.id) || timeOf(t.createdAt) <= timeOf(answeredAt)));
}

// Without a month, compare stamps. A booking's counter is one above its test's, so an independently saved
// date with an equal or higher counter belongs to another test.
function followupEarlier(s: FileScreenings, r: ScreeningRule, history: RoadmapFile['screeningHistory'] = []): boolean {
  if (!r.result || !r.dateKey) return false;
  const status = screeningFieldName(followupStatusKey(r)), last = screeningFieldName(r.dateKey), rows = history.filter((t) => t.screening === r.id);
  const stamp = (f: string) => s.fieldStamps?.[f];
  const booked = stamp(status)?.lamport ?? 0, dated = stamp(last)?.lamport ?? 0;
  const other = s[status] === 'scheduled' && booked > 0 && (dated > booked || (dated === booked && stamp(last)?.updatedAt !== stamp(status)?.updatedAt));
  return followupIsEarlier(r, (key) => s[screeningFieldName(key)],
    () => (other || savedAfter(s, last, [status])) && !putBack(rows, String(s[last]).slice(0, 7), s.fieldStamps?.[status]?.updatedAt));
}

// Clear even locally absent answers to win on merge. Reuse the answer's stamp to avoid reviving an opt-out.
// Check stored bookings even when the form hides them.
export function endedFollowup({ screenings: s, screeningHistory }: RoadmapFile, key: string, value: string): Partial<FileScreenings> {
  // A new booking is judged as a booking, so it never takes over a month from before the test, whatever answer held it.
  const r = SCREENING_RULES.find((x) => chainKeys(x).includes(key)), given = r && key === followupStatusKey(r) && value === 'scheduled' ? { ...s, [screeningFieldName(key)]: value } : s;
  const earlier = !!r && followupEarlier(given, r, screeningHistory);
  if (!r) return {};
  const [result, status, date] = chainKeys(r);
  if (!result || !status || !date) throw new Error('Follow-up needs a result, status and date');
  const booked = key === result && s[screeningFieldName(status)] === 'scheduled';
  // "Completed" for bowel and bone density is written as stored, month included.
  if (!((earlier && !(key === status && value === 'completed')) || booked || asksEachResult(r))) return {};
  const ends = key === result ? (opensFollowup(r, String(s[screeningFieldName(result)] ?? '')) && !opensFollowup(r, value) ? [status, date] : [])
    : key === status && (followupStarted(value) ? !followupStarted(s[screeningFieldName(status)]) || earlier : true) ? [date] : [];
  return Object.fromEntries(ends.map((k) => [screeningFieldName(k), null]));
}

// Hide obsolete answers without deleting them. Keep an earlier colorectal booking's month so the form asks
// for a result that ends the booking.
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
