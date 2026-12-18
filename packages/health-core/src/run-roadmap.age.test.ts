import { afterEach, expect, it, vi } from 'vitest';
import { buildChatContextJson } from './chat-context';
import { runRoadmap } from './run-roadmap';

afterEach(() => { vi.useRealTimers(); });

const instants = [
  '2026-12-31T09:30Z', '2026-12-31T10:30Z', '2026-12-31T23:30Z',
  '2027-01-01T00:30Z', '2027-01-01T11:30Z', '2027-01-01T12:30Z', '2027-06-15T12:00Z',
];
const ages = [
  ...[0, 17, 17.9, 18, 18.2, 54, '16'].map(age => ({ age, expectedAge: Math.floor(Number(age)) })),
  ...[-1, -0.1, 130, 'sixteen', NaN, Infinity].map(age => ({ age, expectedAge: undefined })),
];
const cases = instants.flatMap(instant => [false, true].flatMap(saved =>
  ages.map(row => ({ instant, saved, ...row }))));

it.each(cases)('$instant, saved=$saved, stated age=$age', ({ instant, saved, age, expectedAge }) => {
  vi.useFakeTimers({ now: new Date('2020-07-01T12:00Z'), toFake: ['Date'] });
  const base = { heightCm: 178, sex: 'male', ...(saved && { birthYear: 1972, birthMonth: 8 }) };
  const run = runRoadmap(base, { age }, new Date(instant));
  const accepted = expectedAge !== undefined;
  const expected = expectedAge ?? (saved ? 54 : undefined);
  expect(run.applied).toEqual(accepted ? ['age'] : []);
  expect(run.rejected).toEqual(accepted ? [] : [{ field: 'age', reason: 'out of range for this field' }]);
  const plan = JSON.parse(run.contextJson!);
  const minor = expected !== undefined && expected < 18;
  expect(plan.profile.age).toBe(expected);
  expect(plan.profile.knownMinor).toBe(minor ? true : undefined);
  expect(plan.currentSuggestions[0].id === 'adults-only').toBe(minor);
});

it('keeps the saved minor until January reaches UTC-12', () => {
  vi.useFakeTimers({ now: new Date('2035-06-01T12:00Z'), toFake: ['Date'] });
  const base = { heightCm: 178, birthYear: 2009, birthMonth: 1 };
  const run = runRoadmap(base, { age: 54 }, new Date('2027-01-01T11:30Z'));
  expect(run.applied).toEqual([]);
  expect(run.rejected[0].reason).toContain('saved profile is under 18');
  expect(JSON.parse(run.contextJson!).profile.knownMinor).toBe(true);
});

it.each([34, 35])('screens at the stated age of %i while UTC is a year ahead of the gate', age => {
  vi.useFakeTimers({ now: new Date('2020-07-01T12:00Z'), toFake: ['Date'] });
  const run = runRoadmap({ heightCm: 178, sex: 'male' }, { age }, new Date('2027-01-01T00:30Z'));
  const cards = JSON.parse(run.contextJson!).currentSuggestions;
  expect(cards.some((card: { id: string }) => card.id === 'screening-colorectal')).toBe(age === 35);
});

it.each([
  ['2027-01-01T11:30Z', 126],
  ['2027-01-01T12:30Z', 127],
] as const)('uses the earliest allowed birth year at %s', (instant, oldest) => {
  vi.useFakeTimers({ now: new Date('2020-07-01T12:00Z'), toFake: ['Date'] });
  const run = (age: number) => runRoadmap({ heightCm: 178 }, { age }, new Date(instant));
  expect(run(oldest).applied).toEqual(['age']);
  expect(run(oldest + 1).rejected).toEqual([{ field: 'age', reason: 'out of range for this field' }]);
});

it('an age sent as null was not stated: nothing is applied or refused', () => {
  vi.useFakeTimers({ now: new Date('2020-07-01T12:00Z'), toFake: ['Date'] });
  const run = runRoadmap({ heightCm: 178, sex: 'male', birthYear: 1972, birthMonth: 8 }, { age: null }, new Date('2027-01-01T00:30Z'));
  expect(run.applied).toEqual([]);
  expect(run.rejected).toEqual([]);
});

it('a saved birth with no stated age keeps the age the page shows', () => {
  // 06:00 UTC on 1 March: the month has turned in UTC and east of it, the gate's day (UTC-12) has not.
  const now = new Date('2027-03-01T06:00Z');
  vi.useFakeTimers({ now, toFake: ['Date'] });
  const base = { heightCm: 178, sex: 'male', birthYear: 1962, birthMonth: 3 };
  const page = JSON.parse(buildChatContextJson(base)!).profile.age;
  expect(JSON.parse(runRoadmap(base, {}, now).contextJson!).profile.age).toBe(page);
});
