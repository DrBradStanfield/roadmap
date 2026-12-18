import { expect, it } from 'vitest';
import { transition, markedStep, progress, type FigurePlayback as P, type PlaybackEvent as Event } from './playback';

const ready = { kind: 'ready' } as const;
const playing = (run: number, segment: number): P => ({ kind: 'playing', run, segment });
const settled = { kind: 'settled', run: 1 } as const;
const showing = (step: number): P => ({ kind: 'showing', run: 1, step });
const appeared = { kind: 'appeared', reduceMotion: false } as const;
const finished = (run: number, segment: number, segments = 3): Event => ({ kind: 'finished', run, segment, segments });
const replay = { kind: 'replay' } as const;
const tapped = (step: number): Event => ({ kind: 'tapped', step });

// LibraryFigureTests.testThePlaybackTable, in the same order.
const rows: [P, Event, P][] = [
  [ready, appeared, playing(1, 0)],
  [ready, { ...appeared, reduceMotion: true }, settled],
  [playing(1, 1), appeared, playing(1, 1)],
  [settled, appeared, settled],
  [playing(1, 0), finished(1, 0), playing(1, 1)],
  [playing(1, 1), finished(1, 1), playing(1, 2)],
  [playing(1, 2), finished(1, 2), settled],
  [playing(2, 0), finished(1, 2), playing(2, 0)],
  [playing(1, 1), finished(1, 0), playing(1, 1)],
  [ready, finished(1, 0), ready],
  [settled, finished(1, 2), settled],
  [settled, replay, playing(2, 0)],
  [showing(1), replay, playing(2, 0)],
  [playing(1, 0), replay, playing(1, 0)],
  [ready, replay, ready],
  [settled, tapped(0), showing(0)],
  [showing(0), tapped(2), showing(2)],
  [showing(2), tapped(2), settled],
  [playing(1, 1), tapped(0), playing(1, 1)],
  [ready, tapped(1), ready],
  [showing(1), appeared, showing(1)],
  [playing(1, 0), finished(1, 0, 1), settled],
];
it.each(rows)('US-77 AC36 %j + %j → %j', (state, event, expected) => {
  expect(transition(state, event)).toEqual(expected);
});

it('marks segments, seeks steps and resets progress on replay', () => {
  const ends = [0.3, 0.72, 1];
  expect([playing(1, 1), showing(2), settled, ready].map(markedStep)).toEqual([1, 2, undefined, undefined]);
  expect([ready, playing(1, 1), playing(1, 2), settled, showing(1), playing(2, 0)].map(s => progress(s, ends)))
    .toEqual([0, 0.3, 0.72, 1, 0.72, 0]);
  const late = transition(playing(1, 0), { kind: 'frame', run: 1, delta: 0.8, ends });
  expect(late).toEqual({ ...playing(1, 2), progress: 0.8 });
  expect(transition(late, { kind: 'reduceMotion' })).toEqual(settled);
});
