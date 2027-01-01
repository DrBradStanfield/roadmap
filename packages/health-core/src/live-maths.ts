import { measures, sleepWords } from './apple-health-display';
import { CHART_RANGES } from './chart-days';
import { TREND_DAYS, TREND_FALLBACK, TREND_MINIMUM, trendWindow } from './recent-trend';

export const fitnessRules = {
  periods: { D: 'P1D', W: 'P1W', M: 'P1M' },
  hourly: 'D', dailySummary: 'average',
  fitness: {
    vo2Max: { opening: 'M', bucket: 'average', rounding: 'HALF_EVEN' },
    restingHeartRate: { opening: 'W', bucket: 'average', rounding: 'HALF_UP' },
    steps: { opening: 'D', bucket: 'total', rounding: 'HALF_UP' },
  },
} as const;

export const liveDisplay = {
  measures, hour: sleepWords.hour, minute: sleepWords.minute,
  ranges: [{ range: 'D', spoken: 'Day' }, ...CHART_RANGES.filter(r => r.range === 'W' || r.range === 'M')],
  nightHour: 18, trendDays: TREND_DAYS, trendMinimum: TREND_MINIMUM, trendFallback: TREND_FALLBACK,
  summaries: {
    total: { operation: 'sum', include: 'present' },
    average: { operation: 'mean', include: 'present' },
    asleep: { operation: 'mean', include: 'positive' },
  },
  stages: { light: 'asleep', deep: 'asleep', rem: 'asleep', sleeping: 'asleep', awake: 'awake', awakeInBed: 'awake' },
  words: {
    connect: 'Connect Health Connect',
    sleep: 'See your nightly sleep here, from Health Connect.',
    fitness: 'See your resting heart rate, VO2 max and steps here, from Health Connect.',
    permission: 'Choose which readings this app can see.',
    disclosure: 'From Health Connect. Shown on this phone only. We don’t save these readings or send them anywhere.',
    install: 'Install Health Connect', update: 'Update Health Connect',
    unavailable: 'Health Connect isn’t available on this phone.',
    reading: 'Reading Health Connect…', empty: 'No readings found in Health Connect.',
    emptyRange: 'No {metric} data in Health Connect for this time.',
    denied: 'Access is off. You can change it in Health Connect.',
    failure: 'Couldn’t read Health Connect. Try again.',
    history: 'This app can read back to 30 days before you first gave it access.',
    erase: 'Deleting your record won’t delete readings in Health Connect.',
    light: 'Light', session: 'Sleep session', unknown: 'Unknown', awake: 'Awake', rem: 'REM', deep: 'Deep',
    asleep: 'Asleep', total: 'Total', average: 'Average', timeAsleep: 'Time Asleep', averageAsleep: 'Avg. Time Asleep',
    before: 'Night before', after: 'Night after', stages: 'Sleep stages',
  },
} as const;

// Advance the local calendar date, independent of the length of that night.
export function nightDay(localDay: string, hour: number) {
  if (hour < liveDisplay.nightHour) return localDay;
  const day = new Date(localDay);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

export function covered(intervals: readonly (readonly [number, number])[]) {
  let total = 0, through = -Infinity;
  for (const [start, end] of [...intervals].sort(([a], [b]) => a - b)) {
    if (end <= start) continue;
    total += Math.max(0, end - Math.max(through, start));
    through = Math.max(through, end);
  }
  return total;
}

export function liveSummary(points: readonly (number | null)[], kind: keyof typeof liveDisplay.summaries) {
  const rule = liveDisplay.summaries[kind];
  const held = points.filter((n): n is number => n !== null && (rule.include === 'present' || n > 0));
  if (!held.length) return null;
  const sum = held.reduce((a, b) => a + b);
  return rule.operation === 'sum' ? sum : sum / held.length;
}

export function liveTrend<T extends { day: string }>(oldestFirst: T[], today: Date) {
  return trendWindow(today)(oldestFirst, point => point.day);
}
