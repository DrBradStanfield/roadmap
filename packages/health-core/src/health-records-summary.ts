/**
 * What one Health Records import added, as the iPhone's import page lists it (US-72 AC20, AC22): the
 * rule the app kept in Swift until the engine owned it. Only rows the import's own save made count,
 * so a row another device's sync brings in at the same time is never listed. Names, days and a yes/no:
 * never a value.
 */
import type { FileLabValue, RoadmapFile } from './roadmap-file';
import { isActive } from './blood-tests';
import { isCoreRow } from './core-rows';
import { resolveLabCatalogEntry } from './lab-catalog';
import { labValueLabel } from './lab-series';
import { METRIC_LABELS } from './mappings';
import { shortDay } from './chart-days';

export interface HealthRecordsSummary {
  /** Whether the record after the save holds any active Health Records lab row: "already in your blood tests". */
  held: boolean;
  /** Every active Health Records row the save added, in record order, as drawn: "HbA1c · 1 Oct 2026". */
  lines: string[];
}

const activeImport = (row: FileLabValue) => row.source === 'health_records' && isActive(row);

/** A row's name as My health lists it: a blood test's own label, else the lab test's catalogue label. */
function nameOf(row: FileLabValue): string {
  if (isCoreRow(row)) return METRIC_LABELS[row.metricName] ?? row.metricName;
  return resolveLabCatalogEntry(row.metricName)?.label ?? labValueLabel(row.metricName);
}

/** `before` and `after` are one save's record, before and after the batch. A correction is a new row,
 *  so it is listed; an entered-in-error row (a withdrawal, a version marker, a replaced row) never is.
 *  The day is the record's own YYYY-MM-DD, never shifted by a time zone, in the words the medicines
 *  list on the same page uses (health-records-medications.ts). */
export function healthRecordsSummary(before: RoadmapFile, after: RoadmapFile): HealthRecordsSummary {
  const old = new Set(before.labValues.map((row) => row.id));
  const held = after.labValues.filter(activeImport);
  return {
    held: held.length > 0,
    lines: held.filter((row) => !old.has(row.id)).map((row) => `${nameOf(row)} · ${shortDay(row.recordedAt.slice(0, 10), 'en-GB')}`),
  };
}
