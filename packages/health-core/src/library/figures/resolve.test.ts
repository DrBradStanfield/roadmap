// US-77 AC38: what each layer paints at a moment, resolved once by the format's rules. The case table
// (__fixtures__/figure-command-cases.json) is this file's output: every scene at eight moments, plus Increase Contrast
// at two, drawn 343 points wide. LibraryFigureTests compares the iPhone's resolver with it and FigureStage.test.tsx
// what the web draws, so both clients' painters are given the same inputs: matrix, gradient ends, clip and shape
// geometry, stroke width, trim and opacity (US-77 AC39 added radial gradients, stop opacity and scale). How each painter applies them (about 35 lines per client) is not run by
// a test here. Rewrite it only for a deliberate change:
// FIGURE_COMMAND_WRITE=1 npx vitest run <this file>.
import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { contrastWeight, minimumStroke } from './palette';
import { scenes } from './registry';
import { resolve } from './resolve';
import { arcCubics } from './arc';

const file = new URL('../../__fixtures__/figure-command-cases.json', import.meta.url);
const width = 343, scale = width / 1.6;
const times = [0, 0.12, 0.2, 0.3, 0.45, 0.6, 0.8, 1];
const table = {
  width, floor: minimumStroke / scale,
  cases: [...scenes].flatMap(([figure, scene]) => [...times.map(t => [t, 1]), [0.5, contrastWeight], [1, contrastWeight]]
    .map(([t, weight]) => ({ figure, t, weight, commands: scene.layers.map(l => resolve(l, t, scene.phases, minimumStroke / scale, weight)) }))),
};

it('US-77 AC38, AC39 the shared command table is what resolve.ts gives for every scene', () => {
  if (process.env.FIGURE_COMMAND_WRITE) writeFileSync(file, JSON.stringify(table) + '\n');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(JSON.parse(JSON.stringify(table)));
  const all = table.cases.flatMap(c => c.commands);
  // The table holds each thing a renderer must agree on.
  expect(all.some(c => c.matrix && typeof c.fill === 'object')).toBe(true);
  expect(all.some(c => c.clip)).toBe(true);
  expect(all.some(c => c.trim > 0 && c.trim < 1)).toBe(true);
  expect(all.some(c => c.opacity > 0 && c.opacity < 1)).toBe(true);
  expect(all.some(c => c.name === 'bars' && c.shapes.length === 0)).toBe(true);
  expect(all.some(c => typeof c.fill === 'object' && c.fill.kind === 'radial' && c.fill.stops.some(s => s.opacity !== undefined))).toBe(true);
  expect(all.some(c => c.matrix && c.matrix[0] !== c.matrix[3])).toBe(true); // scaled across only
  expect(all.some(c => c.matrix && c.matrix[0] === 0 && c.matrix[3] === 0)).toBe(true); // flattened: draws nothing
  expect(all.some(c => c.shapes.some(s => s.kind === 'path' && s.elements.length > 4 && s.elements[1][0] === 'L'))).toBe(true);
});

it('US-77 AC38 a rect with no width is left out, a radius is clamped, and a stroke with no trim is not drawn', () => {
  const bp = scenes.get('bloodPressureCuff')!;
  const at = (name: string, t: number) => resolve(bp.layers.find(l => l.name === name)!, t, bp.phases, 0, 1);
  expect(at('bars', 0.5).shapes).toEqual([]);
  expect(at('cuff', 1).shapes[0]).toMatchObject({ kind: 'rect', radius: 0.0375 });
  expect(at('tube', 0.5).stroke).toBeUndefined();
  expect(at('tube', 0.7).stroke).toEqual({ colour: 'objectEdge', width: 0.007, round: true });
  // Turned by the angle first, then moved: the hand's tip points up from the dial's centre once it has gone round.
  at('hand', 1).matrix!.forEach((v, i) => expect(v).toBeCloseTo([1, 0, 0, 1, 1.38, 0.2][i], 12));
  at('hand', 0.285).matrix!.slice(0, 4).forEach((v, i) => expect(v).toBeCloseTo([-1, 0, 0, -1][i], 9)); // halfway: half a turn
});

// US-77 AC38: the piece count reads the sweep to a billionth of a degree, so subtraction that leaves a quarter, half or
// whole turn a hair long does not add a piece; LibraryFigureTests checks the same angles on the iPhone.
it.each([[40.0355, 130.0355, 1], [76.01169999999999, 256.0117, 2], [152.0193, 512.0193, 4], [0, 90, 1], [0, 90.001, 2], [0, 1e300, 16]])(
  'an arc from %f to %f is %i pieces', (from, to, pieces) => {
    expect(arcCubics([0, 0], 1, 1, from, to).cubics).toHaveLength(pieces);
  });
