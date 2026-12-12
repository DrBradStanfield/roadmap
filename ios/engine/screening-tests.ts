// The screening test history's edits and rows on the phone (health-core screening-history.ts): record, correct
// and retract one test, each through applyEdit so it saves through the record session (cloudEdit or
// applyEditJson), and the per-screening history screenJson's myData carries. Swift draws the entries and sends
// the edits; it decides nothing clinical.
import { SCREENING_TEST_IDS, type RoadmapFile, type ScreeningTestId } from '../../packages/health-core/src/roadmap-file';
import { screeningHistory, type ScreeningHistoryEntry } from '../../packages/health-core/src/screening-history';

import type { ScreeningTestEdit } from '../../packages/health-core/src/screening-test-edits';
import type { FormEdit } from './contract';

// The edits' checks and refusal words are health-core's, so every client refuses alike.
export { applyScreeningTestEdit } from '../../packages/health-core/src/screening-test-edits';
// The add sheet's result lists and heading are health-core's, the same the web's sheet reads (US-77 AC26).
export { screeningResultQuestions, screeningResults } from '../../packages/health-core/src/screening-test-sheet';

// The pin, types only: the contract's three test edits and health-core's ScreeningTestEdit are assignable both ways,
// so a field one side requires and the other lacks fails `tsc` here. (An optional field added to one side alone
// still passes: assignability allows it.)
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Pinned<T extends true> = T;
export type ScreeningTestEditPin = Pinned<Same<Extract<FormEdit, { kind: ScreeningTestEdit['kind'] }>, ScreeningTestEdit>>;

/** Every screening's tests, newest first, as screenJson's myData.screeningHistory. */
export function screeningHistories(file: RoadmapFile): Record<ScreeningTestId, ScreeningHistoryEntry[]> {
  return Object.fromEntries(SCREENING_TEST_IDS.map((id) => [id, screeningHistory(file, id)])) as Record<ScreeningTestId, ScreeningHistoryEntry[]>;
}
