import { applyEdit } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

export const NOW = '2026-10-21T08:00:00.000Z';
/** Every value row, any status, read by metric: the vitals, and the blood tests as core lab rows (US-66 AC1). */
export const valueRows = (file: RoadmapFile) => [
  ...file.measurements,
  ...file.labValues.filter((row) => row.core === true).map((row) => ({ ...row, metricType: row.metricName })),
];
export const LATER = '2026-10-21T09:00:00.000Z';

export function edited(file: RoadmapFile, ...edits: Parameters<typeof applyEdit>[1][]): RoadmapFile {
  return edits.reduce((current, edit) => {
    const outcome = applyEdit(current, edit, NOW);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.file;
  }, file);
}
