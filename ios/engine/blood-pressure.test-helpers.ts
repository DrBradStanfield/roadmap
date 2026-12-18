import { applyEdit, newRecord } from './my-data';
import { metricHistory } from './my-data-forms';
import { createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';

export const NOW = '2026-10-21T08:00:00.000Z';
export const LATER = '2026-10-21T09:00:00.000Z';

export function edited(file: RoadmapFile, now: string, ...edits: Parameters<typeof applyEdit>[1][]): RoadmapFile {
  return edits.reduce((current, edit) => {
    const outcome = applyEdit(current, edit, now);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.file;
  }, file);
}

export const nz = () => newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
export const us = () => newRecord(NOW, 'phone', 'en-US', 'America/New_York');
/** A moment `ms` milliseconds after `at`, as the web stamps each half with its own `new Date()`. */
export const plus = (at: string, ms: number) => new Date(Date.parse(at) + ms).toISOString();
/** The ids of the day's active halves: what the screen showed the user. */
export const seen = (file: RoadmapFile, day = '2026-10-20') => file.measurements
  .filter((row) => row.status === 'active' && row.recordedAt.slice(0, 10) === day && row.metricType.endsWith('_bp'))
  .map((row) => row.id);
/** A pair as the web writes it: each half its own row, 1 ms apart. */
export const webPair = (systolic: number, diastolic: number) => halfAlone(halfAlone(nz(), 'systolic_bp', systolic), 'diastolic_bp', diastolic, plus(NOW, 1));
/** A half as a writer saved it alone before US-02 AC16: the add door refuses one now, so it is placed as a row. */
export function halfAlone(file: RoadmapFile, metricType: string, value: number, at = NOW): RoadmapFile {
  return { ...file, measurements: [...file.measurements, createMeasurement({ id: crypto.randomUUID(), metricType, value, recordedAt: '2026-10-20', createdAt: at })] };
}
export const history = (file: RoadmapFile) => metricHistory(file, 'blood_pressure', LATER).rows.map((row) => [row.day, row.value, row.status]);
