// The checks one screening test edit passes before it writes (screening-history.ts): record, correct and retract,
// each a test the screening offers, in a month the form offers, against a row the file holds. Any client sends these
// three edits (the iPhone through its engine, ios/engine/screening-tests.ts) and gets the same refusals.
import { readableView } from './readable-rows';
import { localDay } from './merge';
import { screeningMonths } from './input-form';
import { SCREENING_TEST_IDS, type RoadmapFile, type ScreeningTestId } from './roadmap-file';
import { correctScreeningTest, isScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory, type ScreeningTest } from './screening-history';

type TestFields = { screening: string; method: string; date: string; result: string | null };
/** The three edits: `date` YYYY-MM; `result` null when none; a null id names the derived entry (the answers no row holds). */
export type ScreeningTestEdit =
  | ({ kind: 'screeningTest' } & TestFields)
  | ({ kind: 'screeningTestCorrect'; id: string | null } & TestFields)
  | { kind: 'screeningTestRetract'; screening: string; id: string | null };
export type ScreeningTestEditOutcome =
  | { ok: true; file: RoadmapFile }
  | { ok: false; reason: 'invalid-value' | 'not-found'; message: string };

const isId = (s: string): s is ScreeningTestId => (SCREENING_TEST_IDS as readonly string[]).includes(s);
const NOT_A_TEST: ScreeningTestEditOutcome = { ok: false, reason: 'invalid-value', message: 'That is not a test this screening offers.' };
const NO_SUCH_TEST: ScreeningTestEditOutcome = { ok: false, reason: 'not-found', message: 'There is no such test to change.' };

/** A test the screening offers, in a month the form offers (this month or up to ten years back), or a refusal. */
function checked(edit: TestFields, now: string): ScreeningTest | null {
  if (!isId(edit.screening)) return null;
  const test: ScreeningTest = { screening: edit.screening, method: edit.method, date: edit.date, result: edit.result };
  return isScreeningTest(test, now) && screeningMonths('past', localDay(new Date(now))).includes(edit.date) ? test : null;
}

/** An id that names an active row of this screening. A null id names the derived entry (the scalars' test no row
 *  holds): it passes only when the reader shows one that the write can take into the history (a test the screening
 *  offers, as the write adopts it), so no record without one answers a null id as saved. */
function known(file: RoadmapFile, screening: ScreeningTestId, id: string | null, now: string): boolean {
  const visible = readableView(file).file;
  if (id !== null) return visible.screeningHistory.some((r) => r.id === id && r.status === 'active' && r.screening === screening);
  const shown = screeningHistory(visible, screening).find((e) => e.derived);
  return !!shown && isScreeningTest({ screening, method: shown.method, date: shown.date, result: shown.result }, now);
}

export function applyScreeningTestEdit(file: RoadmapFile, edit: ScreeningTestEdit, now: string): ScreeningTestEditOutcome {
  if (edit.kind === 'screeningTestRetract') {
    if (!isId(edit.screening) || !known(file, edit.screening, edit.id, now)) return NO_SUCH_TEST;
    return { ok: true, file: retractScreeningTest(file, edit.screening, edit.id, now) };
  }
  const test = checked(edit, now);
  if (!test) return NOT_A_TEST;
  if (edit.kind === 'screeningTest') return { ok: true, file: recordScreeningTest(file, test, now) };
  if (!known(file, test.screening, edit.id, now)) return NO_SUCH_TEST;
  return { ok: true, file: correctScreeningTest(file, edit.id, test, now) };
}
