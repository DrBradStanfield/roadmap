import { localDay } from './merge';

/** Oldest first in and out. `dayOf` must return `YYYY-MM-DD`. */
export function trendWindow(now: Date): <T>(oldestFirst: T[], dayOf: (reading: T) => string) => T[] {
  const today = localDay(now);
  const from = new Date(Date.parse(today) - 29 * 86_400_000).toISOString().slice(0, 10);
  return (oldestFirst, dayOf) => {
    const past = oldestFirst.filter(r => dayOf(r) <= today);
    const recent = past.filter(r => dayOf(r) >= from);
    return recent.length >= 2 ? recent : past.slice(-7);
  };
}

/** `readings` must be newest first; returns oldest first. */
export function recentTrend<T extends { day: string }>(readings: T[], now = new Date()): T[] {
  return trendWindow(now)([...readings].reverse(), r => r.day);
}

/** `points` must be oldest first; the last point sets the minimum span. */
export function trendRange(points: number[]): { low: number; high: number } {
  const low = Math.min(...points), high = Math.max(...points);
  const span = Math.max(high - low, 0.1 * Math.abs(points[points.length - 1])) || 1;
  const middle = (low + high) / 2;
  return { low: middle - span / 2, high: middle + span / 2 };
}
