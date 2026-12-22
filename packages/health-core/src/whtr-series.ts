import { currentValueRows } from './blood-tests';
import { comparatorOf } from './lab-limits';
import { compareReadings } from './measurement-history';
import { dayOf } from './merge';
import type { RoadmapFile } from './roadmap-file';
import { waistToHeightRatio } from './units';
import { sanitizeInputs } from './validation';

export interface WhtrPoint { id: string; day: string; ratio: number }

// Editing height changes all past ratios. If the latest waist for a day is a limit,
// omit that day even if it has an earlier exact reading.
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
