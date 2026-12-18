import { buildRecordScreen } from '@roadmap/health-core/record-screen';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { subjectKey } from '../lib/my-data-rows';
import { recordRows } from './MyDataRows';

export function displayedRows(file: RoadmapFile, now: string) {
  const screen = buildRecordScreen(file, now, {}, { idOf: subjectKey, documentShelf: () => null, products: null });
  return recordRows(screen, { whtr: [], egfr: [] }, false);
}
