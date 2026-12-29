import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { transition, tiesSteps, markedStep, progress, type FigurePlayback as P, type PlaybackEvent as Event } from './playback';

const ready = { kind: 'ready' } as const;
const playing = (run: number, segment: number): P => ({ kind: 'playing', run, segment });
const resting = { kind: 'resting', run: 1 } as const;
const showing = (step: number): P => ({ kind: 'showing', run: 1, step });

type Row = { state: P; event: Event; segments: number; expected: P; name: string };
const rows: Row[] = JSON.parse(readFileSync(new URL('../../__fixtures__/figure-playback-cases.json', import.meta.url), 'utf8'));
it.each(rows)('US-77 AC36 $name', ({ state, event, segments, expected }) => {
  expect(transition(state, event, segments)).toEqual(expected);
});

it('marks segments, seeks steps and resets progress on replay', () => {
  const ends = [0.3, 0.72, 1];
  expect([playing(1, 1), showing(2), resting, ready].map(markedStep)).toEqual([1, 2, undefined, undefined]);
  expect([ready, playing(1, 1), playing(1, 2), resting, showing(1), playing(2, 0)].map(s => progress(s, ends)))
    .toEqual([0, 0.3, 0.72, 1, 0.72, 0]);
  const still = transition(ready, { kind: 'appeared', reduceMotion: true }, ends.length);
  expect(progress(transition(still, { kind: 'tapped', step: 0, reduceMotion: true }, ends.length), ends)).toBe(0.3);
});

it.each([
  { ends: [], count: 0, tied: false },
  { ends: [1], count: 1, tied: false },
  { ends: [0.5, 1], count: 2, tied: true },
  { ends: [0.5, 1], count: 3, tied: false },
  { ends: [0.3, 0.72, 1], count: 2, tied: false },
  { ends: [0.3, 0.72, 1], count: 3, tied: true },
])('US-77 AC40 ties $count steps to $ends: $tied', ({ ends, count, tied }) => {
  expect(tiesSteps(ends, count)).toBe(tied);
});
