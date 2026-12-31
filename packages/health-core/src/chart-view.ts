/**
 * What part of a value's chart the phones show. Days are counted from 1970, and a place on the chart can fall
 * part way through one. The range picker's own rules are in chart-days.ts.
 */

/** Room after the newest day, so its point is whole. */
const margin = (window: number): number => Math.max(1, window / 30);

/** The days in view, for a range `window` days long. */
export const chartLength = (window: number): number => window + margin(window);

/** The day under a finger at `at`: the nearest in view with a value, whose point stands at midday. The first of two as near. Null for none in view. */
export function chartDayAt(at: number, days: readonly number[], start: number, window: number): number | null {
  const inView = days.filter(day => day >= start && day <= start + chartLength(window));
  return inView.reduce<number | null>((best, day) => best === null || Math.abs(day + 0.5 - at) < Math.abs(best + 0.5 - at) ? day : best, null);
}

/** False near either edge, where a day's label would be cut. Its grid line still shows. */
export function chartLabels(day: number, start: number, length: number): boolean {
  const edge = length * 0.06;
  return day >= start + edge && day <= start + length - edge;
}

/** The least a chart spans, so a change under a tenth of the value never fills it. Null when the values already span more. */
export function chartRoom(values: readonly number[]): [low: number, high: number] | null {
  const [low, high] = [Math.min(...values), Math.max(...values)];
  if (!(low < high)) return null;
  const [middle, half] = [(low + high) / 2, Math.abs(low + high) / 2 * 0.05];
  return high - low < 2 * half ? [middle - half, middle + half] : null;
}
