import type { RoadmapFile } from './roadmap-file';
import { whtrSeries } from './whtr-series';
import { egfrSeries } from './plan-series';
import { recentTrend } from './recent-trend';
import type { MetricType } from './units';
import { limitCellText, type CellUnit } from './cell-unit';
import { comparatorOf, formatGradedOrLimit, type Comparator } from './lab-limits';
import { resolveLabCatalogEntry } from './lab-catalog';
import type { MetricHistory } from './record-pressure-history';

// A PSA must print on its side of 4.0.
export function rowText(metric: MetricType, row: { value: number; comparator?: Comparator }, unit: CellUnit): string {
  const { comparator } = comparatorOf(row);
  return metric === 'psa' ? formatGradedOrLimit('psa', row.value, 'si', comparator) : limitCellText(metric, row.value, unit, comparator);
}

export interface EgfrRow { value: string; unit: string; day: string; source: 'lab' | 'calculated'; previous: string | null; trend: number[] }

export function egfrRow(file: RoadmapFile, now: string): EgfrRow | null {
  const points = egfrSeries(file, new Date(now));
  const [latest, before] = points;
  if (!latest) return null;
  return {
    value: String(latest.value), unit: resolveLabCatalogEntry('egfr')?.unit ?? 'mL/min/1.73m²', day: latest.day, source: latest.source,
    previous: before ? String(before.value) : null, trend: recentTrend(points, new Date(now)).map((p) => p.value),
  };
}

// Each day's waist uses the current height. These rows are read-only.
// Correct the waist on its own page.
export function derivedHistory(file: RoadmapFile, now: string, summary: boolean): MetricHistory {
  const points = whtrSeries(file);
  return {
    metric: 'whtr', label: 'Waist-to-height', unit: '', excluded: false, markers: [],
    rows: (summary ? points.slice(0, 2) : points).map((p, i) => ({
      id: `whtr:${p.id}`, value: p.ratio.toFixed(2), day: p.day, status: 'active' as const, current: i === 0, correction: false, number: p.ratio,
    })),
    trend: recentTrend(points, new Date(now)).map((p) => p.ratio),
  };
}
