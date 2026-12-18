import { expect, it } from 'vitest';
import { validateScene } from './scene';
import { sample } from './sample';
import { scenes } from './registry';
import { waistHeight } from './waist-height';

it('US-77 AC36 registers a serializable waist-height scene alone', () => {
  expect([...scenes.keys()]).toEqual(['waistHeight']);
  expect(validateScene(JSON.parse(JSON.stringify(scenes.get('waistHeight'))))).toBe(true);
  expect(waistHeight).toMatchObject({ duration: 3.5, segmentEnds: [1], aspect: 1.6 });
});

const ground = waistHeight.layers[0];
it.each([
  { name: 'x'.repeat(81) }, { shapes: Array(257).fill(ground.shapes[0]) },
  { fill: '#fff' }, { fill: 'constructor' }, { html: '<p>' }, { opacity: NaN }, { opacity: 2 },
  { shapes: [{ kind: 'svg' }] }, { shapes: [{ kind: 'path', start: [0, 0], closed: false, segments: ['L1 1'] }] },
  { shapes: [{ kind: 'line', from: [0, Infinity], to: [0, 0] }] },
  { opacity: { easing: 'linear', frames: [{ at: 1, value: 0 }, { at: 1, value: 1 }] } },
  { opacity: { easing: 'custom', frames: [{ at: 0, value: 0 }, { at: 1, value: 1 }] } },
  { shapes: [ground.shapes[0], ground.shapes[0]], stroke: { ...ground.stroke!, trim: 0.5 } },
])('rejects unsupported layer data %j', change => {
  expect(validateScene({ ...waistHeight, layers: [{ ...ground, ...change }] })).toBe(false);
});

const layer = (name: string) => waistHeight.layers.find(l => l.name === name)!;
it.each([
  [0, 0, 0, 0.95, 0.94], [0.5, 1, 1, 0.95 + 0.158 * 25 / 27, 0.94],
  [0.725, 0.75, 1, 1.108, 0.72], [0.9, 0.5, 1, 1.108, 0.5], [1, 0.5, 1, 1.108, 0.5],
])('band, bracket, split and tape at %f', (t, band, bracket, end, y) => {
  expect(sample(layer('band').opacity!, t)).toBeCloseTo(band, 10);
  expect(sample(layer('bracket').stroke!.trim!, t)).toBe(bracket);
  const tick = layer('half').shapes[0], tape = layer('tape').shapes[0];
  if (tick.kind !== 'line' || tape.kind !== 'path') throw new Error('missing tick or tape');
  expect(sample(tick.to, t)[0]).toBeCloseTo(end, 10);
  expect(sample(tape.start, t)[1]).toBeCloseTo(y, 10);
  for (let i = 90; i <= 100; i++) {
    expect(sample(tape.start, i / 100)).toEqual([1.04, 0.5]);
    expect(sample(tape.segments[0].to, i / 100)[1]).toBe(sample(tick.to, i / 100)[1]);
  }
});

it('bounds scene size and timing and accepts unique free-form layer names', () => {
  for (const change of [{ duration: 31 }, { aspect: 0 }, { segmentEnds: Array.from({ length: 33 }, (_, i) => (i + 1) / 33) }]) {
    expect(validateScene({ ...waistHeight, ...change })).toBe(false);
  }
  const renamed = { ...ground, name: 'Ground line' };
  expect(validateScene({ ...waistHeight, layers: [renamed] })).toBe(true);
  expect(validateScene({ ...waistHeight, layers: [renamed, renamed] })).toBe(false);
  const ellipse = { kind: 'ellipse', center: [0, 0], rx: layer('band').opacity, ry: 1 };
  expect(validateScene({ ...waistHeight, layers: [{ ...ground, shapes: [ellipse] }] })).toBe(false);
});

it('US-77 AC37 a trimmed stroke draws one shape, and the waist-height scene trims only such layers', () => {
  const trimmed = { ...ground, stroke: { ...ground.stroke!, trim: 0.5 } };
  expect(validateScene({ ...waistHeight, layers: [trimmed] })).toBe(true);
  expect(waistHeight.layers.filter(l => l.stroke?.trim).map(l => [l.name, l.shapes.length])).toEqual([['bracket', 1]]);
});
