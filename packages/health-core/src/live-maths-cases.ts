import { covered, liveSummary, liveTrend, nightDay } from './live-maths';
import { localDay } from './merge';

export function liveCases() {
  const nights = ([
    ['2026-03-08T21:59:59Z', 'America/New_York', '2026-03-08'],
    ['2026-03-08T22:00:00Z', 'America/New_York', '2026-03-09'],
    ['2026-03-08T22:00:00Z', 'America/Los_Angeles', '2026-03-08'],
    ['2026-11-01T23:00:00Z', 'America/New_York', '2026-11-02'],
    ['2026-12-31T18:00:00Z', 'UTC', '2027-01-01'],
    ['2027-01-01T00:00:00Z', 'UTC', '2027-01-01'],
  ] as const).map(([instant, zone, expected]) => {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(instant));
    const { year, month, day, hour } = Object.fromEntries(parts.map(p => [p.type, p.value]));
    return { instant, zone, expected, result: nightDay([year, month, day].join('-'), Number(hour)) };
  });
  const spans = [[], [[4, 7], [1, 5], [2, 3], [7, 8], [9, 10], [4, 4], [6, 2]], [[1, 3], [1, 3]]] as const;
  const points = [[], [null], [0], [0, null, 2, 4], [1, null, 2]];
  const ages = [[], [0], [31, 30, 29, 0], [50, 49, 48, 47, 46, 45, 44, 30, 0]];
  const today = new Date(2026, 2, 15, 12);
  return {
    nights,
    overlaps: spans.map(intervals => ({ intervals, seconds: covered(intervals) })),
    summaries: points.map(values => ({
      values, total: liveSummary(values, 'total'), average: liveSummary(values, 'average'), asleep: liveSummary(values, 'asleep'),
    })),
    trends: ages.map(days => {
      const held = days.map(age => ({ age, day: localDay(new Date(2026, 2, 15 - age, 12)) }));
      return { days, selected: liveTrend(held, today).map(point => point.age) };
    }),
  };
}
