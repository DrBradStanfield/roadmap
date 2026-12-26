import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { validateScene } from './scene';
import { sample } from './sample';
import { scenes } from './registry';
import { waistHeight } from './waist-height';
import { bloodPressure, cuffFrom, cuffTo, elbow, shoulder } from './blood-pressure';
import { contrastWeight, minimumStroke, palette } from './palette';

it('US-77 AC36, AC38, AC39 registers a serializable scene for each drawing', () => {
  expect([...scenes.keys()]).toEqual(['waistMeasuring', 'waistHeight', 'bloodPressureCuff', 'apobParticles', 'solubleFibre', 'muscleProtein', 'colonFiber', 'weeklyCardio', 'chairStand']);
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
  { name: 'a scale as one number', layer: { transform: { translate: [0, 0], rotate: 0, scale: 2 } }, shared: true },
  { name: 'a transform that scales', layer: { transform: { translate: [0.5, 0.2], rotate: 0,
    scale: { easing: 'smooth', frames: [{ at: 0, value: [0, 0] }, { at: 1, value: [1.2, 1] }] } } }, shared: true },
  { name: 'a scale of three numbers', layer: { transform: { translate: [0, 0], rotate: 0, scale: [1, 1, 1] } }, shared: true },
  { name: 'a negative scale', layer: { transform: { translate: [0, 0], rotate: 0, scale: [-1, 1] } }, shared: false },
  { name: 'a scale over 4', layer: { transform: { translate: [0, 0], rotate: 0, scale: [5, 1] } }, shared: false },
  { name: 'a transform without its turn', layer: { transform: { translate: [0, 0] } }, shared: true },
  { name: 'a turn as text', layer: { transform: { translate: [0, 0], rotate: '90deg' } }, shared: true },
  { name: 'a square rect rounded to a circle', layer: { shapes: [{ kind: 'rect', from: [0.2, 0.2], to: [0.4, 0.4], radius: 0.1 }] }, shared: true },
  { name: 'an arc', layer: { shapes: [{ kind: 'path', start: [1, 0.5], closed: true, segments: [{ kind: 'arc', center: [1, 0.5], rx: 0.1, ry: 0.05,
    from: -90, to: { easing: 'smooth', frames: [{ at: 0, value: -90 }, { at: 1, value: 270 }] } }] }] }, shared: true },
  { name: 'an arc of no height', layer: { shapes: [{ kind: 'path', start: [1, 0.5], closed: false, segments: [{ kind: 'arc', center: [1, 0.5],
    rx: 0.1, ry: 0, from: 0, to: 90 }] }] }, shared: true },
  { name: 'an arc without its end', layer: { shapes: [{ kind: 'path', start: [1, 0.5], closed: false, segments: [{ kind: 'arc', center: [1, 0.5],
    rx: 0.1, ry: 0.1, from: 0 }] }] }, shared: true },
  { name: 'a track on a named phase', header: { phases: { rise: { from: 0.2, to: 0.6 } } },
    layer: { opacity: { easing: 'linear', phase: 'rise', frames: [{ at: 0, value: 0 }, { at: 1, value: 1 }] } }, shared: true },
  { name: 'a phase the scene does not name', header: { phases: { rise: { from: 0.2, to: 0.6 } } },
    layer: { opacity: { easing: 'linear', phase: 'fall', frames: [{ at: 0, value: 0 }, { at: 1, value: 1 }] } }, shared: true },
  { name: 'a phase that ends before it starts', header: { phases: { rise: { from: 0.6, to: 0.2 } } }, shared: true },
  { name: 'a phase past the play', header: { phases: { rise: { from: 0.6, to: 1.2 } } }, shared: true },
  { name: 'an ellipse of no height', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0 }] }, shared: true },
  { name: 'a frame too wide', header: { aspect: 4.01 }, shared: true },
  { name: 'too short a play', header: { duration: 0.09 }, shared: true },
  { name: 'a keyframe before the play', layer: { opacity: { easing: 'linear', frames: [{ at: -0.1, value: 0 }, { at: 1, value: 1 }] } }, shared: true },
  { name: 'a linear gradient fill', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'linear', from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape' }, { at: 1, colour: 'tapeDark' }] } }, shared: true },
  { name: 'a gradient without its kind', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape' }, { at: 1, colour: 'tape' }] } }, shared: true },
  { name: 'a radial gradient by its ends', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'radial', from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape' }, { at: 1, colour: 'tape' }] } }, shared: true },
  { name: 'a radial gradient', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'radial', center: [0.97, 0.47], radius: 0.14, stops: [{ at: 0, colour: 'object' }, { at: 1, colour: 'objectEdge', opacity: 0.6 }] } }, shared: true },
  { name: 'a radial gradient of no radius', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'radial', center: [1, 0.5], radius: 0, stops: [{ at: 0, colour: 'tape' }, { at: 1, colour: 'tape' }] } }, shared: true },
  { name: 'a stop opacity as text', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'linear', from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape', opacity: 'half' }, { at: 1, colour: 'tape' }] } }, shared: true },
  { name: 'a negative stop opacity', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'linear', from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape', opacity: -0.1 }, { at: 1, colour: 'tape' }] } }, shared: false },
  { name: 'a stop opacity over 1', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }],
    fill: { kind: 'linear', from: [0, 0], to: [1, 0], stops: [{ at: 0, colour: 'tape', opacity: 2 }, { at: 1, colour: 'tape' }] } }, shared: false },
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
  { name: 'a trimmed path', layer: { shapes: [{ kind: 'path', start: [0, 0], closed: false, segments: [{ kind: 'line', to: [1, 1] }] }],
    stroke: { ...ground.stroke!, trim: 0.5 } }, shared: true },
  { name: 'a trimmed rect', layer: { shapes: [{ kind: 'rect', from: [0, 0], to: [1, 1], radius: 0.1 }], stroke: { ...ground.stroke!, trim: 0.5 } }, shared: true },
  { name: 'a rect trimmed to nothing', layer: { shapes: [{ kind: 'rect', from: [0, 0], to: [1, 1], radius: 0.1 }], stroke: { ...ground.stroke!, trim: 0 } }, shared: true },
  { name: 'a trimmed ellipse', layer: { shapes: [{ kind: 'ellipse', center: [1, 0.5], rx: 0.1, ry: 0.1 }], stroke: { ...ground.stroke!, trim: 0.5 } }, shared: true },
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
  { name: 'a turn past two whole ones', layer: { transform: { translate: [0, 0], rotate: 800 } }, shared: false },
  { name: 'a long phase name', header: { phases: { ['x'.repeat(41)]: { from: 0, to: 1 } } }, shared: false },
  { name: 'a radius that moves', layer: { shapes: [{ kind: 'ellipse', center: [0, 0], rx: { easing: 'linear', frames: frames(2) }, ry: 1 }] }, shared: false },
];
// As JSON carries it: a number JSON cannot hold arrives as null.
const sceneOf = (c: Case) => JSON.parse(JSON.stringify({ ...header, layers: [{ ...ground, ...c.layer }], ...c.header }));

it.each(cases)('validateScene: $name', c => {
  const valid = c.name.startsWith('a one-layer') || ['a free-form layer name', 'a trimmed stroke on one shape', 'a linear gradient fill',
    'a rounded rect', 'a layer transform', 'a square rect rounded to a circle', 'an arc', 'a track on a named phase', 'a trimmed path',
    'a transform that scales', 'a radial gradient'].includes(c.name);
  expect(validateScene(sceneOf(c))).toBe(valid);
});

// The table the iPhone replays (LibraryFigureTests): each shared case as the door would answer it, and whether it reads.
// Three more cases are the iPhone's own guards on the answer's weights and colours, which the engine sends fixed.
// Rewrite it only for a deliberate change: FIGURE_SCENE_WRITE=1 npx vitest run <this file>.
const file = new URL('../../__fixtures__/figure-scene-cases.json', import.meta.url);
const table = {
  palette, contrastWeight, minimumStroke,
  cases: [
    ...cases.filter(c => c.shared).map(c => ({ name: c.name, scene: sceneOf(c), reads: validateScene(sceneOf(c)) })),
    { name: 'no contrast weight', scene: sceneOf(cases[0]), contrastWeight: 0, reads: false },
    { name: 'a negative thinnest line', scene: sceneOf(cases[0]), minimumStroke: -1, reads: false },
    { name: 'a colour that is not a hex value', scene: sceneOf(cases[0]), palette: { ...palette, rule: { ...palette.rule, dark: 'grey' } }, reads: false },
  ],
};

it('US-77 AC37 the shared scene table is what validateScene decides, for structure and the iPhone guards', () => {
  if (process.env.FIGURE_SCENE_WRITE) writeFileSync(file, JSON.stringify(table) + '\n');
  expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(table);
  expect(table.cases.filter(c => c.reads).length).toBe(12);
  expect(contrastWeight).toBeGreaterThan(0);
  expect(minimumStroke).toBeGreaterThanOrEqual(0);
});

const layer = (name: string) => waistHeight.layers.find(l => l.name === name)!;
it.each([
  [0, 0, 0, 0, 0.94], [0.5, 1, 1, 25 / 27, 0.94],
  [0.725, 0.75, 1, 1, 0.72], [0.9, 0.5, 1, 1, 0.5], [1, 0.5, 1, 1, 0.5],
])('band, bracket, split and tape at %f', (t, band, bracket, split, y) => {
  expect(sample(layer('band').opacity!, t, waistHeight.phases)).toBeCloseTo(band, 10);
  expect(sample(layer('bracket').stroke!.trim!, t)).toBe(bracket);
  expect(sample(layer('half').stroke!.trim!, t)).toBeCloseTo(split, 10);
  const tick = layer('half').shapes[0], tape = layer('tape').shapes[0];
  if (tick.kind !== 'line' || tape.kind !== 'path' || tape.segments[0].kind !== 'line') throw new Error('missing tick or tape');
  const corner = tape.segments[0].to;
  expect(sample(tape.start, t, waistHeight.phases)[1]).toBeCloseTo(y, 10);
  for (let i = 90; i <= 100; i++) {
    expect(sample(tape.start, i / 100, waistHeight.phases)).toEqual([1.04, 0.5]);
    expect(sample(corner, i / 100, waistHeight.phases)[1]).toBe(sample(tick.to, i / 100)[1]);
  }
});

it('US-77 AC37 every line has length, so no renderer needs a rule for a line of none', () => {
  for (const { phases, layers } of scenes.values()) {
    for (const shape of layers.flatMap(l => l.shapes)) {
      if (shape.kind !== 'line') continue;
      for (let i = 0; i <= 100; i++) expect(sample(shape.from, i / 100, phases)).not.toEqual(sample(shape.to, i / 100, phases));
    }
  }
  expect(waistHeight.layers.filter(l => l.stroke?.trim).map(l => [l.name, l.shapes.length])).toEqual([['bracket', 1], ['half', 1]]);
  expect(bloodPressure.layers.filter(l => l.stroke?.trim).map(l => [l.name, l.shapes.length])).toEqual([['tube', 1]]);
});

// US-77 AC33, AC38: the cuff goes on the upper arm, clear of the elbow, once the person has sat down; the dial's hand
// goes round once; the screen shows bars only, and every phase has ended by the finished frame.
const bp = (name: string) => bloodPressure.layers.find(l => l.name === name)!;
const { phases } = bloodPressure;
it.each([
  [0, -0.03, 0, 0, 0, 0, 0], [0.12, -0.03 * (1 - 0.648), 0, 0, 0, 0, 0], [0.2, 0, 0.14781423 * 360, 0, 0, 0, 0], [0.449, 0, 359.99010268, 0, 0, 0, 0],
  [0.45, 0, 360, 1, 0, 0, 0], [0.66, 0, 360, 1, 0.1, 0, 0], [1, 0, 360, 1, 1, 0.11, 0.05],
])('blood pressure at %f: settle, hand, cuff, tube, first and last bar', (t, drop, turn, cuff, tube, first, last) => {
  const settle = bp('body').transform!, hand = bp('hand').transform!;
  expect(bp('body-edge').transform).toBe(settle);
  expect(sample(settle.translate, t, phases)[1]).toBeCloseTo(drop, 12);
  expect(sample(hand.rotate, t, phases)).toBeCloseTo(turn, 5);
  expect(sample(bp('cuff').opacity!, t, phases)).toBe(cuff);
  expect(sample(bp('tube').stroke!.trim!, t, phases)).toBeCloseTo(tube, 1);
  const width = (i: number) => {
    const bar = bp('bars').shapes[i];
    return bar.kind === 'rect' ? sample(bar.to, t, phases)[0] - sample(bar.from, t, phases)[0] : NaN;
  };
  expect(width(0)).toBeCloseTo(first, 12);
  expect(width(2)).toBeCloseTo(last, 12);
});

it('US-77 AC38 the wedge follows the hand: its arc ends where the hand points, on the same phase', () => {
  const wedge = bp('sweep').shapes[0], hand = bp('hand').transform!;
  if (wedge.kind !== 'path' || wedge.segments[0].kind !== 'arc') throw new Error('the wedge is an arc');
  const arc = wedge.segments[0];
  for (let i = 0; i <= 20; i++) {
    expect(sample(arc.to, i / 20, phases) - sample(arc.from, i / 20, phases)).toBeCloseTo(sample(hand.rotate, i / 20, phases), 9);
  }
});

it('US-77 AC33 the cuff wraps the upper arm between shoulder and elbow, clear of the elbow, after the sitting', () => {
  expect(cuffFrom).toBeGreaterThan(0);
  expect(cuffTo).toBeLessThan(0.8);
  expect(shoulder[1]).toBeLessThan(elbow[1]);
  const cuff = bp('cuff'), shape = cuff.shapes[0];
  if (shape.kind !== 'rect') throw new Error('the cuff is a rect');
  const at = (f: number) => [0, 1].map(i => shoulder[i] + (elbow[i] - shoulder[i]) * f);
  expect(cuff.transform!.translate).toEqual(at(cuffFrom).map(v => Math.round(v * 1e6) / 1e6));
  const turn = sample(cuff.transform!.rotate, 1) * Math.PI / 180, end = sample(shape.to, 1, phases), width = end[1] * 2;
  const far = end[0] - width / 2;
  // The cuff's far end, back in the frame, is cuffTo of the way along the upper arm.
  expect(at(cuffFrom)[0] + far * Math.cos(turn)).toBeCloseTo(at(cuffTo)[0], 5);
  expect(at(cuffFrom)[1] + far * Math.sin(turn)).toBeCloseTo(at(cuffTo)[1], 5);
  expect(sample(bp('body').transform!.translate, 0.45, phases)).toEqual([0, 0]);
  expect(sample(cuff.opacity!, 0.449, phases)).toBe(0);
});
