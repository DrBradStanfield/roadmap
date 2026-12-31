import { localDay } from './merge';
import { screeningMonths } from './input-form';
import { SCREENING_TEST_IDS, type RoadmapFile, type ScreeningTestId } from './roadmap-file';
import { correctScreeningTest, isScreeningTest, recordScreeningTest, retractScreeningTest, screeningHistory, type ScreeningTest } from './screening-history';

type TestFields = { screening: string; method: string; date: string; result: string | null };
/** `date` is YYYY-MM. An absent result is null.
 *  A null id names the entry derived from answers with no history row. */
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

/** `kept` is the month a corrected test already has, which may be older than the months a person can pick. */
function checked(edit: TestFields, now: string, kept?: string): ScreeningTest | null {
  if (!isId(edit.screening)) return null;
  const test: ScreeningTest = { screening: edit.screening, method: edit.method, date: edit.date, result: edit.result };
  return isScreeningTest(test, now) && (edit.date === kept || screeningMonths('past', localDay(new Date(now))).includes(edit.date)) ? test : null;
}

/** Accept a null id only if the reader shows a derived test the write can adopt. */
function known(file: RoadmapFile, screening: ScreeningTestId, id: string | null, now: string): boolean {
  if (id !== null) return file.screeningHistory.some((r) => r.id === id && r.status === 'active' && r.screening === screening);
  const shown = screeningHistory(file, screening).find((e) => e.derived);
  return !!shown && isScreeningTest({ screening, method: shown.method, date: shown.date, result: shown.result }, now);
}

export function applyScreeningTestEdit(file: RoadmapFile, edit: ScreeningTestEdit, now: string): ScreeningTestEditOutcome {
  if (edit.kind === 'screeningTestRetract') {
    if (!isId(edit.screening) || !known(file, edit.screening, edit.id, now)) return NO_SUCH_TEST;
    return { ok: true, file: retractScreeningTest(file, edit.screening, edit.id, now) };
  }
  const corrected = edit.kind === 'screeningTestCorrect' && isId(edit.screening)
    ? screeningHistory(file, edit.screening).find((e) => (edit.id === null ? e.derived : e.id === edit.id)) : undefined;
  const test = checked(edit, now, corrected?.date);
  if (!test) return NOT_A_TEST;
  if (edit.kind === 'screeningTest') return { ok: true, file: recordScreeningTest(file, test, now) };
  if (!known(file, test.screening, edit.id, now)) return NO_SUCH_TEST;
  return { ok: true, file: correctScreeningTest(file, edit.id, test, now) };
}
