import { expect, it } from 'vitest';
import { resolve } from './resolve';
import { scenes } from './registry';
import type { LibraryFigure } from '../reading';

function frame(id: LibraryFigure, seconds: number) {
  const scene = scenes.get(id)!;
  return (name: string) => resolve(scene.layers.find(l => l.name === name)!, seconds / 9, scene.phases, 0, 1);
}

it.each([
  ['muscleProtein', ['gut', 'blood', 'muscle', 'stripes', 'new-chain', 'amino-6']],
  ['colonFiber', ['colon', 'bacterium-0', 'fiber-0', 'lining-1', 'fuel-1', 'butyrate-0']],
  ['weeklyCardio', ['walker', 'runner', 'weekly-moderate', 'weekly-vigorous', 'goal']],
  ['chairStand', ['chair', 'seated', 'foot', 'working-muscles', 'torso', 'head']],
] as const)('US-77 AC54 %s has four timed steps and a self-contained last frame', (id, parts) => {
  expect(scenes.get(id)).toMatchObject({ version: 1, duration: 9, segmentEnds: [2 / 9, 4 / 9, 7 / 9, 1] });
  for (const part of parts) {
    const layer = frame(id, 9)(part);
    expect(layer.opacity).toBeGreaterThan(0);
    expect(layer.shapes.length).toBeGreaterThan(0);
  }
});

it('US-77 AC54 protein breaks apart, crosses the wall, then five dots join and two travel on', () => {
  const at = (s: number) => frame('muscleProtein', s);
  expect(at(2)('old-chain').opacity).toBe(0);
  expect(at(2)('intact').opacity).toBe(1);
  expect(at(9)('partial').opacity).toBe(1);
  expect(at(7)('amino-0').matrix![4]).toBeGreaterThan(0.79);
  expect(at(2)('food').opacity).toBe(1);
  expect(at(4)('food').opacity).toBe(0);
  for (let i = 0; i < 7; i++) {
    const xy = (s: number) => at(s)('amino-' + i).matrix!.slice(4);
    expect(xy(4)[0]).toBeLessThan(0.35);
    expect(xy(7)[0]).toBeGreaterThan(0.35);
    expect(xy(7)[0]).toBeLessThan(0.88);
    if (i < 5) expect(at(9)('new-chain').shapes[i]).toMatchObject({ center: xy(9) });
    else expect(xy(9)[1]).toBeGreaterThan(0.75);
  }
});

it('US-77 AC54 fiber reaches bacteria whole, shortens and the products enter the lining', () => {
  const at = (s: number) => frame('colonFiber', s);
  expect(at(2)('fiber-0').matrix![4]).toBeLessThan(0.35);
  expect(at(4)('fiber-0').matrix![4]).toBeGreaterThan(0.5);
  expect(at(4)('fiber-0').matrix![0]).toBe(1);
  expect(at(7)('fiber-0')).toEqual(at(4)('fiber-0'));
  for (const part of ['tip', 'middle', 'bacterium-0']) {
    expect(at(7)(part).matrix).not.toEqual(at(4)(part).matrix);
    if (part !== 'bacterium-0') expect(at(7)(part).matrix![0]).toBeCloseTo(1, 3);
  }
  for (let i = 0; i < 4; i++) {
    const name = 'butyrate-' + i;
    expect(at(4)(name).opacity).toBe(0);
    expect(at(7)(name).matrix![5]).toBeLessThan(0.65);
    const [x, y] = at(9)(name).matrix!.slice(4);
    expect(x).toBeCloseTo(0.565 + i * 0.095);
    expect(y).toBeCloseTo(0.698);
    expect(at(9)('fuel-' + (i + 1)).opacity).toBeGreaterThan(0);
  }
});

it('US-77 AC54 one moderate block to two vigorous, matched at seven seconds, then a full bar', () => {
  const blocks = (s: number, kind: string) => [0, 1].map(i => frame('weeklyCardio', s)(kind + '-' + i))
    .filter(l => l.opacity === 1);
  for (const [s, a, b] of [[2, 1, 0], [4, 1, 2], [7, 2, 2], [9, 1, 2]]) {
    expect(blocks(s, 'moderate')).toHaveLength(a);
    expect(blocks(s, 'vigorous')).toHaveLength(b);
  }
  expect(blocks(7, 'moderate')[1].shapes).toEqual(blocks(7, 'vigorous')[1].shapes);
  const last = frame('weeklyCardio', 9);
  expect(last('weekly-moderate').shapes[0]).toMatchObject({ origin: [0.08, 0.8], size: [expect.closeTo(0.446), expect.any(Number)] });
  expect(last('weekly-vigorous').shapes[0]).toMatchObject({ origin: [0.53, 0.8], size: [expect.closeTo(0.57), expect.any(Number)] });
});

it('US-77 AC54 chair rise keeps the ankle planted and the joints connected at constant lengths', () => {
  for (let i = 0; i <= 540; i++) {
    const at = frame('chairStand', i / 60);
    const bones = ['shin', 'thigh', 'torso', 'arms'].flatMap(n => at(n).shapes);
    let joint = [0.64, 0.885];
    bones.forEach((bone, k) => {
      if (bone.kind !== 'line') throw new Error('Expected a limb');
      expect(bone.from).toEqual(joint);
      expect(Math.hypot(bone.to[0] - joint[0], bone.to[1] - joint[1])).toBeCloseTo([0.21, 0.22, 0.247, 0.131, 0.112][k], 3);
      if (i === 540 && k < 3) expect(bone.to[0]).toBe(0.64);
      joint = bone.to;
    });
  }
  expect([4, 7, 9].map(s => frame('chairStand', s)('weight').opacity)).toEqual([0, 1, 0]);
});

it('US-77 AC54 the seated silhouette appears only after the weeks accumulate', () => {
  const at = (s: number) => frame('chairStand', s);
  expect([0, 2, 4, 7, 9].map(s => at(s)('seated').opacity)).toEqual([0, 0, 0, 0, 1]);
  for (let i = 0; i < 4; i++) {
    expect([0, 1, 2, 3].filter(j => at(4.8 + i * 0.7)('date-' + j).opacity === 1)).toHaveLength(i + 1);
  }
});

const cardio = (seconds: number) => frame('weeklyCardio', seconds);

function segment(seconds: number, name: string, index: number) {
  const shape = cardio(seconds)(name).shapes[index];
  if (shape.kind !== 'line') throw new Error('Expected limb segment');
  return shape;
}

it('US-77 AC54 holds the same mid-stride pose at rest and on reduced motion', () => {
  const last = cardio(9);
  for (const [name, colour] of [['walker', 'moderate'], ['runner', 'vigorous']]) {
    expect(last('weekly-' + colour).fill).toEqual(last(name).stroke!.colour);
    for (const part of ['', '-head', 'near-leg', 'far-leg', 'near-arm', 'far-arm']) {
      expect(last(name + part).shapes).toEqual(cardio(0)(name + part).shapes);
    }
    const front = segment(9, name + 'near-leg', 2);
    const rear = segment(9, name + 'far-leg', 2);
    expect(rear.to[1]).toBeCloseTo(0.564, 5);
    expect(rear.from[1]).toBeLessThan(rear.to[1]);
    expect(segment(9, name + 'near-arm', 1).to[0]).toBeLessThan(segment(9, name + 'far-arm', 1).to[0]);
    if (name === 'walker') {
      expect(front.from[0] - rear.from[0]).toBeGreaterThan(0.2);
      expect(front.from[1]).toBeCloseTo(0.564, 5);
      expect(front.to[1]).toBeLessThan(front.from[1]);
    } else {
      const thigh = segment(9, 'runnernear-leg', 0);
      expect(thigh.to[0] - thigh.from[0]).toBeGreaterThan(0.1);
      expect(front.from[1]).toBeLessThan(0.52);
    }
  }
});

it.each([
  ['walker', 0, 2, 0, 12],
  ['runner', 2, 1, 3, 9],
] as const)('%s alternates legs with constant stance speed and a continuous return', (name, start, duration, landing, stance) => {
  const foot = (step: number, side = 'near') =>
    segment(start + duration * step / 24, name + side + '-leg', 2);
  const first = foot(landing).from[0];
  const speed = (first - foot(landing + stance).from[0]) / stance;
  expect(speed).toBeGreaterThan(0.015);
  let lift = 0;
  for (let i = 0; i <= 120; i++) {
    const step = i / 5;
    const { from, to } = foot(step);
    const opposite = foot((step + 12) % 24, 'far');
    for (const axis of [0, 1]) {
      expect(from[axis]).toBeCloseTo(opposite.from[axis], 5);
      expect(to[axis]).toBeCloseTo(opposite.to[axis], 5);
    }
    expect(Math.max(from[1], to[1])).toBeLessThanOrEqual(0.564001);
    lift = Math.max(lift, 0.564 - from[1]);
    if (step >= landing && step <= landing + stance) {
      expect(Math.max(from[1], to[1])).toBeCloseTo(0.564, 5);
      expect(from[0]).toBeCloseTo(first - speed * (step - landing), 5);
    }
  }
  expect(lift).toBeGreaterThan(name === 'walker' ? 0.02 : 0.08);
  if (name === 'walker') expect(lift).toBeLessThan(0.06);
});
