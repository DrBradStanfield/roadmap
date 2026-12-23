// Values render as reported, with no unit conversion.
import { type LabValueGroup, type LabSeriesPoint } from '@roadmap/health-core/lab-series';

/** Points must be ascending by recordedAt so the later same-day point wins. */
export function labGroupMatrix(group: LabValueGroup): {
  dates: string[];
  points: Record<string, Record<string, LabSeriesPoint>>;
} {
  const dates = new Set<string>();
  const points: Record<string, Record<string, LabSeriesPoint>> = {};
  for (const s of group.series) {
    const byDate: Record<string, LabSeriesPoint> = {};
    for (const p of s.points) {
      const day = p.recordedAt.slice(0, 10);
      dates.add(day);
      byDate[day] = p;
    }
    points[s.seriesKey] = byDate;
  }
  return { dates: Array.from(dates).sort(), points };
}

export function countLabValuePoints(groups: LabValueGroup[]): number {
  return groups.reduce((sum, g) => sum + g.series.reduce((s2, ser) => s2 + ser.points.length, 0), 0);
}
