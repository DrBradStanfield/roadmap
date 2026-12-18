// US-77 AC31, AC33, AC39: the waist-measuring and ApoB drawings as shared scenes. What each must show, read from the
// scene itself: the tape level at the midpoint, just above the belly button, all the way round and settled; each ApoB
// particle carrying exactly one mark and HDL none, two entering the wall, and the count passing over each mark once.
import { expect, it } from 'vitest';
import { apob, count, lowerWall, particles, upperWall } from './apob';
import { minimumStroke } from './palette';
import { resolve } from './resolve';
import { sample } from './sample';
import { validateScene, type Layer, type Scene } from './scene';
import { centre, hipTop, midpoint, navel, ribBottom, tapeBow, tapeHalfHeight, waistMeasure } from './waist-measure';

const layer = (scene: Scene, name: string) => {
  const found = scene.layers.find(l => l.name === name);
  if (!found) throw new Error('no layer ' + name);
  return found;
};
const steps = (n: number) => Array.from({ length: n + 1 }, (_, i) => i / n);

it.each([['waistMeasure', waistMeasure], ['apob', apob]] as const)('US-77 AC39 %s validates, keeps its layer names and draws at every moment', (_, scene) => {
  expect(validateScene(JSON.parse(JSON.stringify(scene)))).toBe(true);
  expect(new Set(scene.layers.map(l => l.name)).size).toBe(scene.layers.length);
  for (const t of [0, 0.2, 0.45, 0.6, 0.8, 1]) {
    const drawn = scene.layers.map(l => resolve(l, t, scene.phases, minimumStroke / 214, 1))
      .filter(c => c.opacity > 0 && c.shapes.length && (c.fill || c.stroke) && (!c.matrix || c.matrix[0] * c.matrix[3] - c.matrix[1] * c.matrix[2] !== 0));
    expect(drawn.length, 'at ' + t).toBeGreaterThan(5);
  }
});

it('US-77 AC39 the layer names are the ids each client and the case tables key on', () => {
  expect(waistMeasure.layers.map(l => l.name)).toEqual([
    'tape-back', 'arm-left', 'arm-right', 'torso', 'rib-shade', 'rib-margin', 'hip-left', 'hip-right', 'thighs', 'torso-edge',
    'navel', 'guides', 'halfway', 'marker-halos', 'markers', 'tape-front', 'tape-ticks', 'tape-ticks-left', 'tab',
  ]);
  expect(apob.layers.map(l => l.name).slice(0, 6)).toEqual(['blood', 'walls', 'linings', 'particle-0', 'count-0', 'mark-0']);
  expect(apob.layers.filter(l => l.name.startsWith('particle-')).map(l => l.name)).toEqual([
    'particle-0', 'particle-1', 'particle-2', 'particle-3', 'particle-4', 'particle-5-drift', 'particle-5-lodge',
    'particle-6', 'particle-7', 'particle-8-drift', 'particle-8-lodge',
  ]);
});

// The approved step: "Wrap the tape midway between them, just above the belly button."
it('US-77 AC31 the tape is level at the midpoint, just above the belly button, and settles there all the way round', () => {
  expect(midpoint).toBeCloseTo((ribBottom + hipTop) / 2, 12);
  expect(ribBottom).toBeLessThan(midpoint);
  expect(midpoint).toBeLessThan(navel.center[1]);
  const ring = layer(waistMeasure, 'tape-front').transform!;
  for (const t of steps(100)) {
    const [x, y] = sample(ring.translate, t, waistMeasure.phases);
    // Level: the ring has no turn, and is centred on the body's centre line.
    expect(sample(ring.rotate, t)).toBe(0);
    expect(x).toBe(centre);
    expect(y).toBeGreaterThan(ribBottom);
    // Its front's lowest edge stays above the belly button in every frame.
    expect(y + tapeBow + tapeHalfHeight, 'at ' + t).toBeLessThan(navel.center[1] - navel.ry);
  }
  expect(sample(ring.translate, 1)).toEqual([centre, midpoint]);
  // All the way round: the front runs from the front centre to the right side and from the left side back to it.
  const [right, left] = layer(waistMeasure, 'tape-front').shapes;
  const end = (shape: typeof right, t: number) => {
    if (shape.kind !== 'path' || shape.segments[0].kind !== 'arc') throw new Error('a run is an arc band');
    return [sample(shape.segments[0].from, t, waistMeasure.phases), sample(shape.segments[0].to, t, waistMeasure.phases)];
  };
  expect(end(right, 0)).toEqual([90, 90]);
  expect(end(right, 1)).toEqual([90, 0]);
  expect(end(left, 1)).toEqual([-180, -270]);
  // Each step's moment: the landmarks found and marked, the tape not yet on; the tape round at the halfway guide.
  const [found, wrapped] = waistMeasure.segmentEnds;
  expect(sample(layer(waistMeasure, 'markers').opacity!, found)).toBe(1);
  expect(sample(layer(waistMeasure, 'hip-right').stroke!.trim!, found, waistMeasure.phases)).toBe(1);
  expect(end(right, found)).toEqual([90, 90]);
  expect(end(left, wrapped)).toEqual([-180, -270]);
  expect(sample(layer(waistMeasure, 'halfway').opacity!, wrapped)).toBe(1);
  expect(sample(layer(waistMeasure, 'markers').opacity!, 1)).toBe(0);
});

const carriers = particles.filter(p => p.carriesApoB);
const marks = (l: Layer) => l.name.startsWith('mark-');
it('US-77 AC33 each ApoB particle carries exactly one mark and HDL none; two enter the wall', () => {
  expect(carriers).toHaveLength(7);
  expect(particles.length - carriers.length).toBe(2);
  expect(particles.every(p => !p.lodges || p.carriesApoB)).toBe(true);
  // One mark shows per carrier at every moment once they are out: the drifting and lodging copies hand over.
  for (const t of steps(50).filter(t => t >= 0.6)) {
    const shown = apob.layers.filter(l => marks(l) && sample(l.opacity ?? 1, t) > 0).map(l => l.name.split('-')[1]);
    expect(shown.sort(), 'at ' + t).toEqual(carriers.map((_, n) => String(n)).sort());
  }
  for (const [i, p] of particles.entries()) {
    const last = apob.layers.filter(l => l.name === 'particle-' + i || l.name === 'particle-' + i + '-lodge').at(-1)!;
    const [x, y] = sample(last.transform!.translate, 1, apob.phases);
    if (p.lodges) {
      expect([x, y]).toEqual(p.lodges);
      expect(y).toBeGreaterThan(lowerWall[0]);
      expect(y).toBeLessThan(lowerWall[1]);
    } else {
      expect([x, y]).toEqual(p.centre);
      expect(y - p.radius).toBeGreaterThanOrEqual(upperWall[1] - 1e-9);
      expect(y + p.radius).toBeLessThanOrEqual(lowerWall[0] + 1e-9);
    }
  }
});

it('US-77 AC39 a lodging particle hands over from its drifting copy to its lodging copy at one moment, never both, never neither', () => {
  for (const t of [0.549999, 0.55, 0.550001]) {
    const shown = (prefix: string) => apob.layers.filter(l => l.name.startsWith(prefix) && sample(l.opacity ?? 1, t) > 0).map(l => l.name);
    expect(shown('particle-'), 'at ' + t).toHaveLength(9);
    expect(shown('mark-'), 'at ' + t).toHaveLength(7);
    for (const name of ['particle-5', 'particle-8', 'mark-4', 'mark-6']) {
      expect(shown(name + '-').length, name + ' at ' + t).toBe(1);
    }
  }
});

it('US-77 AC33 the count passes over each mark once, one at a time, and is over in the finished frame', () => {
  const rings = carriers.map((_, n) => layer(apob, 'count-' + n).opacity!);
  const peaks = rings.map(() => 0);
  for (const t of steps(1000)) {
    const lit = rings.map(r => sample(r, t));
    expect(lit.filter(v => v > 0).length, 'at ' + t).toBeLessThanOrEqual(1);
    lit.forEach((v, n) => { peaks[n] = Math.max(peaks[n], v); });
    if (t < count.from || t >= count.to) expect(lit.every(v => v === 0)).toBe(true);
  }
  expect(peaks.every(p => p > 0.99)).toBe(true);
});
