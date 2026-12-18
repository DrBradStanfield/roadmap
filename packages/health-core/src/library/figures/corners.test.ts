// US-77 AC38: the web draws a rect's continuous corners as the iPhone's Path(roundedRect:cornerRadius:) does. The case
// table (__fixtures__/figure-corner-cases.json) is this file's output: rects long, short, square, thin both ways, with
// a radius past half a side, and every rect the blood pressure drawing holds. LibraryFigureTests draws each with
// Apple's path and compares every point. Rewrite it only for a deliberate change:
// FIGURE_CORNER_WRITE=1 npx vitest run <this file>.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { roundedRect } from './corners';
import { bloodPressure } from './blood-pressure';
import { sample } from './sample';
import type { Point } from './scene';

const file = new URL('../../__fixtures__/figure-corner-cases.json', import.meta.url);
// Each rect the drawing holds, the moving ones as they are a little way in, halfway and at rest.
const drawn = [...new Map(bloodPressure.layers.flatMap(l => l.shapes).flatMap(s => s.kind !== 'rect' ? [] : [0.5, 0.8, 0.9, 1]
  .map(t => ({ from: sample(s.from, t), to: sample(s.to, t), radius: s.radius })))
  .filter(r => r.from[0] !== r.to[0]).map(r => [JSON.stringify(r), r])).values()];
const rects: { from: Point; to: Point; radius: number }[] = [
  { from: [0, 0], to: [0.22, 0.145], radius: 0.022 },
  { from: [0, 0], to: [0.31, 0.035], radius: 0.017 },
  { from: [0, 0], to: [0.035, 0.31], radius: 0.017 },
  { from: [0, 0], to: [0.01, 0.014], radius: 0.007 },
  { from: [0, 0], to: [0.014, 0.01], radius: 0.007 },
  { from: [1, 1], to: [3, 3], radius: 0.6 },
  { from: [0, 0], to: [10, 2.6], radius: 1 },
  { from: [0, 0], to: [10, 1.8], radius: 1 },
  { from: [0.3, 0.2], to: [0.1, 0.1], radius: 5 },
  ...drawn,
];
const table = { cases: rects.map(rect => ({ ...rect, outline: roundedRect(rect.from, rect.to, rect.radius) })) };

it('US-77 AC38 the shared corner table is what corners.ts draws', () => {
  if (process.env.FIGURE_CORNER_WRITE) writeFileSync(file, JSON.stringify(table) + '\n');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(JSON.stringify(table)));
  expect(drawn.length).toBeGreaterThan(8);
});

it('US-77 AC38 a corner reaches 1.528665 radii along a long side and stops at the middle of a short one', () => {
  const long = roundedRect([0, 0], [10, 4], 1)!, short = roundedRect([0, 0], [10, 1.8], 1)!;
  expect(long.start).toEqual([10, 2]);
  expect(long.segments[0]).toEqual({ kind: 'line', to: [10, 4 - 1.52866483] });
  expect(short.segments[0].to[1]).toBeCloseTo(0.9, 12);
  expect(short.segments).toHaveLength(16);
  expect(roundedRect([0, 0], [0, 1], 0.1)).toBeUndefined();
  expect(roundedRect([0.3, 0.2], [0.1, 0.1], 5)).toEqual(roundedRect([0.1, 0.1], [0.3, 0.2], 0.05));
});
