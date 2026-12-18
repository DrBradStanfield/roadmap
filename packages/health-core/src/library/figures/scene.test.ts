import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { validateScene } from './scene';
import { sample } from './sample';
import { scenes } from './registry';
import { waistHeight } from './waist-height';
import { bloodPressure, cuffFrom, cuffTo, elbow, shoulder } from './blood-pressure';
import { contrastWeight, minimumStroke, palette } from './palette';

it('US-77 AC36, AC38 registers serializable waist-height and blood pressure scenes', () => {
  expect([...scenes.keys()]).toEqual(['waistHeight', 'bloodPressureCuff']);
  for (const scene of scenes.values()) expect(validateScene(JSON.parse(JSON.stringify(scene)))).toBe(true);
  expect(waistHeight).toMatchObject({ duration: 3.5, segmentEnds: [1], aspect: 1.6 });
  expect(bloodPressure).toMatchObject({ duration: 4.5, segmentEnds: [1], aspect: 1.6 });
});

// Each case is one scene: a one-layer scene with the layer or the header changed. `shared` marks the cases the
// iPhone's reader also decides (US-77 AC37): structure (version, keys, kinds, easings, colour names) and the value
// guards that keep its own code safe. The others are values validateScene alone owns.
const ground = waistHeight.layers[0];
const line = ground.shapes[0];
const header = { version: 1, aspect: 1.6, duration: 3.5, segmentEnds: [1] };
type Case = { name: string; layer?: object; header?: object; shared: boolean };
const frames = (n: number) => Array.from({ length: n }, (_, i) => ({ at: i / (n - 1), value: 0.5 }));
const cases: Case[] = [
  { name: 'a one-layer scene', layer: {}, shared: true },
  { name: 'a free-form layer name', layer: { name: 'Ground line' }, shared: true },
  { name: 'a trimmed stroke on one shape', layer: { stroke: { ...ground.stroke!, trim: 0.5 } }, shared: true },
  { name: 'a rounded rect', layer: { shapes: [{ kind: 'rect', from: [0.1, 0.1], to: { easing: 'smooth', frames: [
    { at: 0, value: [0.1, 0.2] }, { at: 1, value: [0.4, 0.2] }] }, radius: 0.02 }] }, shared: true },
  { name: 'a layer transform', layer: { transform: { translate: [0.5, 0.2],
    rotate: { easing: 'smooth', frames: [{ at: 0, value: 0 }, { at: 1, value: 360 }] } } }, shared: true },
  { name: 'a rect of no radius', layer: { shapes: [{ kind: 'rect', from: [0, 0], to: [1, 1], radius: 0 }] }, shared: true },
  { name: 'a rect by its size', layer: { shapes: [{ kind: 'rect', from: [0, 0], size: [1, 1], radius: 0.1 }] }, shared: true },
  { name: 'a transform that scales', layer: { transform: { translate: [0, 0], rotate: 0, scale: 2 } }, shared: true },
  { name: 'a transform without its turn', layer: { transform: { translate: [0, 0] } }, shared: true },
  { name: 'a turn as text', layer: { transform: { translate: [0, 0], rotate: '90deg' } }, shared: true },
  { name: 'a linear gradient fill', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'linear', from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape' }, { at: 1, colour: 'tapeDark' }] } }, shared: true },
  { name: 'a gradient without its kind', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape' }, { at: 1, colour: 'tape' }] } }, shared: true },
  { name: 'a radial gradient', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'radial', from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape' }, { at: 1, colour: 'tape' }] } }, shared: true },
  { name: 'a colour that is not a name', layer: { fill: '#fff' }, shared: true },
  { name: 'an inherited key as a colour', layer: { fill: 'constructor' }, shared: true },
  { name: 'a field no reader knows', layer: { html: '<p>' }, shared: true },
  { name: 'a shape kind no reader knows', layer: { shapes: [{ kind: 'svg' }] }, shared: true },
  { name: 'a segment as text', layer: { shapes: [{ kind: 'path', start: [0, 0], closed: false, segments: ['L1 1'] }] }, shared: true },
  { name: 'a point that is not a number', layer: { shapes: [{ kind: 'line', from: [0, Infinity], to: [0, 0] }] }, shared: true },
  { name: 'two keyframes at one time', layer: { opacity: { easing: 'linear', frames: [{ at: 1, value: 0 }, { at: 1, value: 1 }] } }, shared: true },
  { name: 'a keyframe past the end', layer: { opacity: { easing: 'linear', frames: [{ at: 0, value: 0 }, { at: 1.5, value: 1 }] } }, shared: true },
  { name: 'one keyframe', layer: { opacity: { easing: 'linear', frames: [{ at: 0, value: 0 }] } }, shared: true },
  { name: 'an easing no reader knows', layer: { opacity: { easing: 'custom', frames: [{ at: 0, value: 0 }, { at: 1, value: 1 }] } }, shared: true },
  { name: 'a trimmed stroke on two shapes', layer: { shapes: [line, line], stroke: { ...ground.stroke!, trim: 0.5 } }, shared: true },
  { name: 'a stroke of no width', layer: { stroke: { ...ground.stroke!, width: 0 } }, shared: true },
  { name: 'an ellipse of no width', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0, ry: 0.1 }] }, shared: true },
  { name: 'shapes past the cap', layer: { shapes: Array(257).fill(line) }, shared: true },
  { name: 'segments past the cap', layer: { shapes: [{ kind: 'path', start: [0, 0], closed: false, segments: Array(513).fill({ kind: 'line', to: [1, 1] }) }] }, shared: true },
  { name: 'keyframes past the cap', layer: { opacity: { easing: 'linear', frames: frames(129) } }, shared: true },
  { name: 'gradient stops past the cap', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'linear', from: [0, 0], to: [1, 0], stops: Array.from({ length: 129 }, (_, i) => ({ at: i / 128, colour: 'tape' })) } }, shared: true },
  { name: 'a later version', header: { version: 2 }, shared: true },
  { name: 'no width', header: { aspect: 0 }, shared: true },
  { name: 'too long a play', header: { duration: 31 }, shared: true },
  { name: 'segment ends past the cap', header: { segmentEnds: Array.from({ length: 33 }, (_, i) => (i + 1) / 33) }, shared: true },
  { name: 'a play that does not end at 1', header: { segmentEnds: [0.5] }, shared: true },
  { name: 'segment ends out of order', header: { segmentEnds: [0.6, 0.4, 1] }, shared: true },
  { name: 'layers past the cap', header: { layers: Array.from({ length: 257 }, (_, i) => ({ ...ground, name: 'l' + i })) }, shared: true },
  { name: 'a long layer name', layer: { name: 'x'.repeat(81) }, shared: false },
  { name: 'an opacity that is not a number', layer: { opacity: NaN }, shared: false },
  { name: 'an opacity over 1', layer: { opacity: 2 }, shared: false },
  { name: 'a repeated layer name', header: { layers: [ground, ground] }, shared: false },
  { name: 'a turn past a whole one', layer: { transform: { translate: [0, 0], rotate: 400 } }, shared: false },
  { name: 'a radius that moves', layer: { shapes: [{ kind: 'ellipse', center: [0, 0], rx: { easing: 'linear', frames: frames(2) }, ry: 1 }] }, shared: false },
];
// As JSON carries it: a number JSON cannot hold arrives as null.
const sceneOf = (c: Case) => JSON.parse(JSON.stringify({ ...header, layers: [{ ...ground, ...c.layer }], ...c.header }));

it.each(cases)('validateScene: $name', c => {
  const valid = c.name.startsWith('a one-layer') || ['a free-form layer name', 'a trimmed stroke on one shape', 'a linear gradient fill',
    'a rounded rect', 'a layer transform'].includes(c.name);
  expect(validateScene(sceneOf(c))).toBe(valid);
});

// The table the iPhone replays (LibraryFigureTests): each shared case as the door would answer it, and whether it reads.
// Two more cases are the iPhone's own guards on the answer's weights, which the engine sends as fixed positive numbers.
// Rewrite it only for a deliberate change: FIGURE_SCENE_WRITE=1 npx vitest run <this file>.
const file = new URL('../../__fixtures__/figure-scene-cases.json', import.meta.url);
const table = {
  palette, contrastWeight, minimumStroke,
  cases: [
    ...cases.filter(c => c.shared).map(c => ({ name: c.name, scene: sceneOf(c), reads: validateScene(sceneOf(c)) })),
    { name: 'no contrast weight', scene: sceneOf(cases[0]), contrastWeight: 0, reads: false },
    { name: 'a negative thinnest line', scene: sceneOf(cases[0]), minimumStroke: -1, reads: false },
  ],
};

it('US-77 AC37 the shared scene table is what validateScene decides, for structure and the iPhone guards', () => {
  if (process.env.FIGURE_SCENE_WRITE) writeFileSync(file, JSON.stringify(table) + '\n');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(table);
  expect(table.cases.filter(c => c.reads).length).toBe(6);
  expect(contrastWeight).toBeGreaterThan(0);
  expect(minimumStroke).toBeGreaterThanOrEqual(0);
});

const layer = (name: string) => waistHeight.layers.find(l => l.name === name)!;
it.each([
  [0, 0, 0, 0, 0.94], [0.5, 1, 1, 25 / 27, 0.94],
  [0.725, 0.75, 1, 1, 0.72], [0.9, 0.5, 1, 1, 0.5], [1, 0.5, 1, 1, 0.5],
])('band, bracket, split and tape at %f', (t, band, bracket, split, y) => {
  expect(sample(layer('band').opacity!, t)).toBeCloseTo(band, 10);
  expect(sample(layer('bracket').stroke!.trim!, t)).toBe(bracket);
  expect(sample(layer('half').stroke!.trim!, t)).toBeCloseTo(split, 10);
  const tick = layer('half').shapes[0], tape = layer('tape').shapes[0];
  if (tick.kind !== 'line' || tape.kind !== 'path') throw new Error('missing tick or tape');
  expect(sample(tape.start, t)[1]).toBeCloseTo(y, 10);
  for (let i = 90; i <= 100; i++) {
    expect(sample(tape.start, i / 100)).toEqual([1.04, 0.5]);
    expect(sample(tape.segments[0].to, i / 100)[1]).toBe(sample(tick.to, i / 100)[1]);
  }
});

it('US-77 AC37 every line has length, so no renderer needs a rule for a line of none', () => {
  for (const { shapes } of [...waistHeight.layers, ...bloodPressure.layers]) {
    for (const shape of shapes) {
      if (shape.kind !== 'line') continue;
      for (let i = 0; i <= 100; i++) expect(sample(shape.from, i / 100)).not.toEqual(sample(shape.to, i / 100));
    }
  }
  expect(waistHeight.layers.filter(l => l.stroke?.trim).map(l => [l.name, l.shapes.length])).toEqual([['bracket', 1], ['half', 1]]);
  expect(bloodPressure.layers.filter(l => l.stroke?.trim).map(l => [l.name, l.shapes.length])).toEqual([['tube', 1]]);
});

// US-77 AC33, AC38: the cuff goes on the upper arm, clear of the elbow, once the person has sat down; the dial's hand
// goes round once; the screen shows bars only, and every phase has ended by the finished frame.
const bp = (name: string) => bloodPressure.layers.find(l => l.name === name)!;
it.each([
  [0, -0.03, 0, 0, 0, 0, 0], [0.12, -0.03 * (1 - 0.648), 0, 0, 0, 0, 0], [0.2, 0, 0.14781423 * 360, 0, 0, 0, 0], [0.45, 0, 360, 0, 0, 0, 0],
  [0.66, 0, 360, 1, 0.1, 0, 0], [1, 0, 360, 1, 1, 0.11, 0.05],
])('blood pressure at %f: settle, hand, cuff, tube, first and last bar', (t, drop, turn, cuff, tube, first, last) => {
  const settle = bp('body').transform!, hand = bp('hand').transform!;
  expect(bp('body-edge').transform).toBe(settle);
  expect(sample(settle.translate, t)[1]).toBeCloseTo(drop, 12);
  expect(sample(hand.rotate, t)).toBeCloseTo(turn, 5);
  expect(sample(bp('cuff').opacity!, t)).toBe(cuff);
  expect(sample(bp('tube').stroke!.trim!, t)).toBeCloseTo(tube, 1);
  const width = (i: number) => {
    const bar = bp('bars').shapes[i];
    return bar.kind === 'rect' ? sample(bar.to, t)[0] - sample(bar.from, t)[0] : NaN;
  };
  expect(width(0)).toBeCloseTo(first, 12);
  expect(width(2)).toBeCloseTo(last, 12);
});

it('US-77 AC33 the cuff wraps the upper arm between shoulder and elbow, clear of the elbow, after the sitting', () => {
  expect(cuffFrom).toBeGreaterThan(0);
  expect(cuffTo).toBeLessThan(0.8);
  expect(shoulder[1]).toBeLessThan(elbow[1]);
  const cuff = bp('cuff'), shape = cuff.shapes[0];
  if (shape.kind !== 'rect') throw new Error('the cuff is a rect');
  const at = (f: number) => [0, 1].map(i => shoulder[i] + (elbow[i] - shoulder[i]) * f);
  expect(cuff.transform!.translate).toEqual(at(cuffFrom));
  const turn = sample(cuff.transform!.rotate, 1) * Math.PI / 180, end = sample(shape.to, 1), width = end[1] * 2;
  const far = end[0] - width / 2;
  // The cuff's far end, back in the frame, is cuffTo of the way along the upper arm.
  expect(at(cuffFrom)[0] + far * Math.cos(turn)).toBeCloseTo(at(cuffTo)[0], 12);
  expect(at(cuffFrom)[1] + far * Math.sin(turn)).toBeCloseTo(at(cuffTo)[1], 12);
  expect(sample(bp('body').transform!.translate, 0.45)).toEqual([0, 0]);
  expect(sample(cuff.opacity!, 0.45)).toBe(0);
});
