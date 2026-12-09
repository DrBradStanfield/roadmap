// The screening test history's edits and rows on the phone (health-core screening-history.ts): record, correct
// and retract one test, each through applyEdit so it saves through the record session (cloudEdit or
// applyEditJson), and the per-screening history screenJson's myData carries. Swift draws the entries and sends
// the edits; it decides nothing clinical.
import { localDay } from '../../packages/health-core/src/merge';
import { SCREENING_LABELS, screeningMonths } from '../../packages/health-core/src/input-form';
import { SCREENING_TEST_IDS, type RoadmapFile, type ScreeningTestId } from '../../packages/health-core/src/roadmap-file';
import { ruleOf } from '../../packages/health-core/src/screening-rules';
import {
  correctScreeningTest, isScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory,
  type ScreeningHistoryEntry, type ScreeningTest,
} from '../../packages/health-core/src/screening-history';
import type { FormEdit } from './contract';
import type { EditOutcome } from './my-data';

export type ScreeningTestEdit = Extract<FormEdit, { kind: 'screeningTest' | 'screeningTestCorrect' | 'screeningTestRetract' }>;
type Outcome = { ok: true; file: RoadmapFile } | Extract<EditOutcome, { ok: false }>;

const isId = (s: string): s is ScreeningTestId => (SCREENING_TEST_IDS as readonly string[]).includes(s);
const NOT_A_TEST: Outcome = { ok: false, reason: 'invalid-value', message: 'That is not a test this screening offers.' };
const NO_SUCH_TEST: Outcome = { ok: false, reason: 'not-found', message: 'There is no such test to change.' };

/** A test the screening offers, in a month the form offers (this month or up to ten years back), or a refusal. */
function checked(edit: { screening: string; method: string; date: string; result: string | null }, now: string): ScreeningTest | null {
  if (!isId(edit.screening)) return null;
  const test: ScreeningTest = { screening: edit.screening, method: edit.method, date: edit.date, result: edit.result };
  return isScreeningTest(test, now) && screeningMonths('past', localDay(new Date(now))).includes(edit.date) ? test : null;
}

/** An id that names an active row of this screening; null (a derived entry) passes. */
const known = (file: RoadmapFile, screening: string, id: string | null) =>
  id === null || file.screeningHistory.some((r) => r.id === id && r.status === 'active' && r.screening === screening);

export function applyScreeningTestEdit(file: RoadmapFile, edit: ScreeningTestEdit, now: string): Outcome {
  if (edit.kind === 'screeningTestRetract') {
    if (!isId(edit.screening) || !known(file, edit.screening, edit.id)) return NO_SUCH_TEST;
    return { ok: true, file: retractScreeningTest(file, edit.screening, edit.id, now) };
  }
  const test = checked(edit, now);
  if (!test) return NOT_A_TEST;
  if (edit.kind === 'screeningTest') return { ok: true, file: recordScreeningTest(file, test, now) };
  if (!known(file, edit.screening, edit.id)) return NO_SUCH_TEST;
  return { ok: true, file: correctScreeningTest(file, edit.id, test, now) };
}

/** Every screening's tests, newest first, as screenJson's myData.screeningHistory. */
export function screeningHistories(file: RoadmapFile): Record<ScreeningTestId, ScreeningHistoryEntry[]> {
  return Object.fromEntries(SCREENING_TEST_IDS.map((id) => [id, screeningHistory(file, id)])) as Record<ScreeningTestId, ScreeningHistoryEntry[]>;
}

/** Each screening's result answers, as its result question offers them, so the add sheet asks for a result
 *  without writing the method and month first: a new test is written once, on Save (US-77 AC10). */
export function screeningResults(): Record<ScreeningTestId, Array<{ value: string; label: string }>> {
  return Object.fromEntries(SCREENING_TEST_IDS.map((id) => [id, ((ruleOf(id).result?.options ?? []) as ReadonlyArray<{ value: string; label: string }>)
    .filter((o) => o.value !== '').map(({ value, label }) => ({ value, label }))])) as Record<ScreeningTestId, Array<{ value: string; label: string }>>;
}

/** Each result question's words, the form's own, for every screening that has one: the add sheet's result step
 *  heads its list with them before the form asks the question (US-77 AC10). */
export function screeningResultQuestions(): Partial<Record<ScreeningTestId, string>> {
  return Object.fromEntries(SCREENING_TEST_IDS.filter((id) => ruleOf(id).result).map((id) => [id, SCREENING_LABELS.result]));
}
