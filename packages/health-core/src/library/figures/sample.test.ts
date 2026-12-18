// US-77 AC37: the iPhone's scene renderer samples a keyframed value exactly as sample.ts does. The case table
// (__fixtures__/figure-sample-cases.json) is this file's output: synthetic tracks for each easing and edge, then every
// moving value in the waist-height and blood pressure scenes across their plays (US-77 AC38). LibraryFigureTests replays it in Swift.
// Rewrite it only for a deliberate change: FIGURE_SAMPLE_WRITE=1 npx vitest run <this file>.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { sample } from './sample';
import type { Fraction, Location } from './scene';
import { waistHeight } from './waist-height';
import { bloodPressure } from './blood-pressure';

const file = new URL('../../__fixtures__/figure-sample-cases.json', import.meta.url);
type Track = Fraction | Location;
const keyed = (value: unknown): value is Extract<Track, { frames: unknown }> => !!value && typeof value === 'object' && 'frames' in value;

function tracks(value: unknown): Track[] {
  if (keyed(value)) return [value];
  if (!value || typeof value !== 'object') return [];
  return Object.values(value).flatMap(tracks);
}

const synthetic: Track[] = [
  0.25, [0.5, 0.75],
  { easing: 'linear', frames: [{ at: 0.2, value: 0 }, { at: 0.6, value: 1 }, { at: 0.8, value: 0.3 }] },
  { easing: 'smooth', frames: [{ at: 0.1, value: 2 }, { at: 0.7, value: -1 }] },
  { easing: 'hold', frames: [{ at: 0, value: 0 }, { at: 0.33, value: 0.8 }, { at: 0.9, value: 0.1 }] },
  { easing: 'smooth', frames: [{ at: 0.4, value: [0.95, 0.47] }, { at: 0.52, value: [1.108, 0.5] }] },
  { easing: 'linear', frames: [{ at: 0, value: [0, 1] }, { at: 1, value: [1, 0] }] },
  { easing: 'linear', phase: 'middle', frames: [{ at: 0, value: 0 }, { at: 1, value: 1 }] },
  { easing: 'smooth', phase: 'middle', frames: [{ at: 0.25, value: [0, 2] }, { at: 0.75, value: [1, -2] }] },
  { easing: 'hold', phase: 'middle', frames: [{ at: 0, value: 0 }, { at: 0.5, value: 0.8 }] },
];
// Each scene's phases, and one for the synthetic tracks; no two share a name.
const phases = { middle: { from: 0.3, to: 0.7 }, ...waistHeight.phases, ...bloodPressure.phases };
const progress = [-0.5, 0, 0.1, 0.2, 0.33, 0.4, 0.46, 0.52, 0.55, 0.6, 0.7, 0.725, 0.8, 0.9, 1, 1.5];
const scene = tracks([...waistHeight.layers, ...bloodPressure.layers]).filter((track, i, all) => all.findIndex(t => JSON.stringify(t) === JSON.stringify(track)) === i);
const times = [...progress, ...Array.from({ length: 21 }, (_, i) => i / 20)];
const table = { times, phases, cases: [...synthetic, ...scene].map(track => ({ track, values: times.map(t => sample(track as Fraction, t, phases) as number | number[]) })) };

it('US-77 AC37, AC38 the shared sample table is what sample.ts gives, for every easing and every track of both scenes', () => {
  if (process.env.FIGURE_SAMPLE_WRITE) writeFileSync(file, JSON.stringify(table) + '\n');
  const read: typeof table = JSON.parse(readFileSync(file, 'utf8'));
  expect(read).toEqual(table);
  for (const { track, values } of read.cases) expect(read.times.map(t => sample(track as Fraction, t, read.phases))).toEqual(values);
  expect(Object.keys(phases).length).toBe(1 + Object.keys(waistHeight.phases!).length + Object.keys(bloodPressure.phases!).length);
  expect(read.cases.filter(({ track }) => keyed(track) && track.phase).length).toBeGreaterThan(8);
  expect(new Set(read.cases.map(({ track }) => keyed(track) ? track.easing : 'fixed'))).toEqual(new Set(['fixed', 'linear', 'smooth', 'hold']));
  expect(scene.length).toBeGreaterThan(20);
});
