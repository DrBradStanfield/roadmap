import { SCREENING_TEST_IDS, type RoadmapFile, type ScreeningTestId } from './roadmap-file';
import { screeningHistory, type ScreeningHistoryEntry } from './screening-history';

/** Every screening's tests, newest first, as screenJson's myData.screeningHistory. */
export function screeningHistories(file: RoadmapFile): Record<ScreeningTestId, ScreeningHistoryEntry[]> {
  return Object.fromEntries(SCREENING_TEST_IDS.map((id) => [id, screeningHistory(file, id)])) as Record<ScreeningTestId, ScreeningHistoryEntry[]>;
}
