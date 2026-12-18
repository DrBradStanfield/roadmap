// Build the eGFR row and waist-to-height history with their recent trends
// for the iPhone engine today and the web next (US-62 AC43).
import type { RoadmapFile } from './roadmap-file';
import { whtrSeries } from './whtr-series';
import { egfrSeries } from './plan-series';
import { recentTrend } from './recent-trend';
import type { MetricType } from './units';
import { limitCellText, type CellUnit } from './cell-unit';
import { comparatorOf, formatGradedOrLimit, type Comparator } from './lab-limits';
import { resolveLabCatalogEntry } from './lab-catalog';
import type { MetricHistory } from './record-pressure-history';

/** A stored value as its cell shows it: a limit with its symbol, at places that keep it true (US-12 AC20).
 *  A PSA prints on its side of 4.0, as the web's PSA line does (US-06 AC18). */
export function rowText(metric: MetricType, row: { value: number; comparator?: Comparator }, unit: CellUnit): string {
  const { comparator } = comparatorOf(row);
  return metric === 'psa' ? formatGradedOrLimit('psa', row.value, 'si', comparator) : limitCellText(metric, row.value, unit, comparator);
}

/** The eGFR row's data: value, unit, day, source ("lab" or "calculated"), the previous point's value and the trend. */
export interface EgfrRow { value: string; unit: string; day: string; source: 'lab' | 'calculated'; previous: string | null; trend: number[] }

/** The eGFR row from health-core egfrSeries: one point a day, the lab's where it printed one, else ours. */
export function egfrRow(file: RoadmapFile, now: string): EgfrRow | null {
  const points = egfrSeries(file, new Date(now));
  const [latest, before] = points;
  if (!latest) return null;
  return {
    value: String(latest.value), unit: resolveLabCatalogEntry('egfr')?.unit ?? 'mL/min/1.73m²', day: latest.day, source: latest.source,
    previous: before ? String(before.value) : null, trend: recentTrend(points, new Date(now)).map((p) => p.value),
  };
}

/**
 * The waist-to-height series (US-73 AC7), one row a day, newest first, in a history's shape:
 * each day's waist over the current height (health-core whtrSeries), as a plain number. Read
 * only: a row's id is the series' own (`whtr:<row id>`), so no correction can reach the waist
 * behind it; that is corrected on its own page.
 */
/** `summary`: only the newest two rows, with the same trend (US-25 AC61). */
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
