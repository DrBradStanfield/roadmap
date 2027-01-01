import { expect, it } from 'vitest';
import { sleepAverage, sleepNights } from './live-sleep';

const today = '2026-03-08';
const start = Date.parse('2026-03-07T23:00:00-05:00') / 1000;
const end = Date.parse('2026-03-08T04:00:00-04:00') / 1000;
const stage = (type: string, from = start, until = end) => ({ type, start: from, end: until });
const session = (source: string, ...stages: ReturnType<typeof stage>[]) =>
  ({ source, start, end, day: '2026-03-07', hour: 23, stages });
const staged = session('b', stage('light'), stage('deep', start, start + 1));
const evening = start - 3 * 3600;
const nap = { ...session('b'), start: end, end: end + 3600, day: today, hour: 4 };
const long = { ...session('b', stage('light', evening)), start: evening, hour: 20 };
const cutoff = start - 5 * 3600;
const early = { ...session('a'), start: cutoff - 1200, end: cutoff + 7 * 3600, hour: 17, stages: [
  { ...stage('light', cutoff - 1200, cutoff), hour: 17 },
  { ...stage('deep', cutoff, cutoff + 7 * 3600), hour: 18 },
] };
const cases = [
  { name: 'same source nap', rows: [long, nap], field: 'asleep', duration: 8 * 3600 },
  { name: 'overlapping nap', rows: [long, { ...nap, start: end - 60, hour: 3 }], field: 'asleep', duration: 8 * 3600 },
  { name: 'other source nap', rows: [long, { ...nap, source: 'a' }], field: 'asleep', duration: 7 * 3600 },
  { name: 'overlap', rows: [staged, staged], field: 'asleep', duration: end - start },
  { name: 'sources', rows: [staged, session('a', stage('rem', start, start + 1))], field: 'asleep', duration: end - start },
  { name: 'clock change', rows: [session('a', stage('sleeping'))], field: 'asleep', duration: 4 * 3600 },
  { name: 'no stages', rows: [session('a'), session('b')], field: 'session', duration: end - start },
  { name: 'omissions', rows: [session('a', stage('outOfBed'), stage('unknown'))], field: null, duration: null },
  { name: 'awake', rows: [session('a', stage('awake'), stage('awakeInBed'), stage('deep', start, start + 1))], field: 'asleep', duration: 1 },
  { name: 'future', rows: [{ ...staged, day: today }], field: null, duration: null },
];

it.each(cases)('US-83 AC22 sleep $name', ({ rows, field, duration }) => {
  const nights = sleepNights(rows, today);
  if (!field) expect(nights).toEqual([]);
  else expect(nights).toMatchObject([{ day: today, field, duration }]);
});

it('US-83 AC22 dates each segment from its own local start', () => {
  expect(sleepNights([early], today)).toMatchObject([
    { day: early.day, duration: 1200 },
    { day: today, duration: 7 * 3600 },
  ]);
  expect(sleepNights([long, nap], today)[0].stages.light).toBe(7 * 3600);
});

const mixed = [staged, { ...session('a', stage('rem', start, start + 1)), day: '2026-03-06' },
    { ...session('a', stage('sleeping')), day: '2026-03-05' }, { ...session('a'), day: '2026-03-04' }];

it('US-83 AC22 uses different denominators for stages and time asleep', () => {
  const nights = sleepNights(mixed, today);
  expect(sleepAverage(nights)).toEqual({
    field: 'asleep', duration: (2 * (end - start) + 1) / 3,
    stages: { awake: 0, rem: .5, light: (end - start) / 2, deep: .5 },
  });
  expect(sleepAverage([])).toBeUndefined();
});

it('US-83 AC22 ranks sources by joined staged time and joins awake intervals', () => {
  const shorter = stage('rem', start, end - 1);
  const rows = [session('a', shorter, shorter), session('b', stage('deep'), stage('awake'), stage('awakeInBed'))];
  expect(sleepNights(rows, today)[0].stages).toEqual({ rem: 0, light: 0, deep: end - start, awake: end - start });
});

it('US-83 AC22 supplies the same cases to the phone', async () => {
  const table = [...cases, { rows: mixed }, { rows: [early] }].map(({ rows }) => {
    const nights = sleepNights(rows, today);
    return { rows, nights, average: sleepAverage(nights) ?? null };
  });
  await expect(JSON.stringify({ today, table }) + '\n').toMatchFileSnapshot('./__fixtures__/sleep-cases.json');
});
