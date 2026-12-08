// The waist-to-height history a record's rows give, day by day (US-73 AC7). Moved verbatim out of plan-series.ts,
// which re-exports it, so a caller can import it without plan.ts and the calculators.
import { currentValueRows } from './blood-tests';
import { comparatorOf } from './lab-limits';
import { compareReadings } from './measurement-history';
import { dayOf } from './merge';
import type { RoadmapFile } from './roadmap-file';
import { waistToHeightRatio } from './units';
import { sanitizeInputs } from './validation';

/** One day of the waist-to-height history. */
export interface WhtrPoint { id: string; day: string; ratio: number }

/**
 * Every day's waist over the CURRENT height (the record holds one), to two
 * places, newest first (US-73 AC7): past ratios move if the height is edited.
 * The day's newest active waist decides it; one printed as a limit holds its
 * day with no ratio, as a lab eGFR limit does (US-12 AC20). None without a height the plan takes (US-62 AC21a).
 */
export function whtrSeries(file: Pick<RoadmapFile, 'measurements' | 'labValues' | 'profile'>, rows = currentValueRows(file)): WhtrPoint[] {
  const { heightCm: height } = sanitizeInputs({ heightCm: file.profile.heightCm });
  if (height === undefined) return [];
  const days = new Map<string, WhtrPoint | null>();
  const waists = rows.filter((m) => m.metricType === 'waist').sort((a, b) => compareReadings(b, a));
  for (const waist of waists) {
    const day = dayOf(waist.recordedAt);
    if (!days.has(day)) days.set(day, comparatorOf(waist).comparator ? null : { id: waist.id, day, ratio: waistToHeightRatio(waist.value, height) });
  }
  return [...days.values()].filter((p): p is WhtrPoint => p !== null);
}
