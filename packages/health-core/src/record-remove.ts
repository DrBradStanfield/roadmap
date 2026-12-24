import { isActive } from './blood-tests';
import { stampUpdatedAt } from './record-edit-rules';
import { HALVES } from './record-pressure-history';
import type { FileMeasurement, RoadmapFile } from './roadmap-file';

const changed = { ok: false, reason: 'record-changed' } as const;
const pressure = (row: FileMeasurement) => HALVES.some(metric => metric === row.metricType);

export function removeValues(file: RoadmapFile, ids: readonly string[], now: string) {
  const selected = new Set(ids);
  if (!ids.length || selected.size !== ids.length) return changed;
  const rows = [...file.measurements, ...file.labValues].filter(row => selected.has(row.id));
  if (new Set(rows.map(row => row.id)).size !== ids.length || rows.length !== ids.length || !rows.every(isActive)) return changed;

  const half = file.measurements.find(row => selected.has(row.id) && pressure(row));
  if (half) {
    const day = half.recordedAt.slice(0, 10);
    const halves = file.measurements.filter(row => pressure(row) && isActive(row) && row.recordedAt.slice(0, 10) === day);
    if (halves.length !== ids.length || !halves.every(row => selected.has(row.id))) return changed;
  }

  const mark = <T extends { id: string }>(row: T) => selected.has(row.id) ? { ...row, status: 'entered-in-error' as const } : row;
  const measurements = file.measurements.map(mark);
  const labValues = file.labValues.map(mark);
  const { meta } = stampUpdatedAt(file, now);
  return { ok: true, file: { ...file, measurements, labValues, meta } } as const;
}
