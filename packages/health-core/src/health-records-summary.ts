// Names, days and a yes/no only. Never show a value.
import type { FileLabValue, RoadmapFile } from './roadmap-file';
import { isActive } from './blood-tests';
import { isCoreRow } from './core-rows';
import { resolveLabCatalogEntry } from './lab-catalog';
import { labValueLabel } from './lab-series';
import { METRIC_LABELS } from './mappings';
import { shortDay } from './chart-days';

export interface HealthRecordsSummary {
  // Whether any active Health Records lab row remains after the save.
  held: boolean;
  // Active Health Records rows added by the save, in record order.
  lines: string[];
}

const activeImport = (row: FileLabValue) => row.source === 'health_records' && isActive(row);

function nameOf(row: FileLabValue): string {
  if (isCoreRow(row)) return METRIC_LABELS[row.metricName] ?? row.metricName;
  return resolveLabCatalogEntry(row.metricName)?.label ?? labValueLabel(row.metricName);
}

// Compare one save's snapshots or rows from another device's sync may be listed.
// Use the record's own day, never shifted by a time zone.
export function healthRecordsSummary(before: RoadmapFile, after: RoadmapFile): HealthRecordsSummary {
  const old = new Set(before.labValues.map((row) => row.id));
  const held = after.labValues.filter(activeImport);
  return {
    held: held.length > 0,
    lines: held.filter((row) => !old.has(row.id)).map((row) => `${nameOf(row)} · ${shortDay(row.recordedAt.slice(0, 10), 'en-GB')}`),
  };
}
