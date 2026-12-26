// The soluble fibre drawing, read from the scene itself: bile acids leave the liver, most go back up, the gel carries
// some of them out and never all, and LDL goes from the blood into the liver.
import { expect, it } from 'vitest';
import { minimumStroke } from './palette';
import { resolve } from './resolve';
import { sample } from './sample';
import { validateScene } from './scene';
import { beads, ldl, solubleFibre as scene } from './soluble-fibre';

const layer = (name: string) => {
  const found = scene.layers.find(l => l.name === name);
  if (!found) throw new Error('no layer ' + name);
  return found;
};
const place = (name: string, t: number) => sample(layer(name).transform!.translate, t, scene.phases);
const [sent, returned, caught] = scene.segmentEnds;
const inLiver = ([x, y]: readonly number[]) => x > 0.08 && x < 0.73 && y < 0.41;
const inGut = ([, y]: readonly number[]) => y > 0.52;
const ids = beads.map((_, i) => 'bile-' + i);
const held = ids.filter((_, i) => beads[i].caught), free = ids.filter((_, i) => !beads[i].caught && !beads[i].passes);

/** The box round the gel at a moment. */
function gel(t: number) {
  const corners = layer('gel').shapes.flatMap(s => s.kind === 'rect' ? [sample(s.from, t), sample(s.to, t)] : []);
  const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}
const within = ([x, y]: readonly number[], t: number) => {
  const g = gel(t);
  return x > g.left && x < g.right && y > g.top && y < g.bottom;
};

it('validates, has one segment for each of four steps, and draws at every moment', () => {
  expect(validateScene(JSON.parse(JSON.stringify(scene)))).toBe(true);
  expect(scene).toMatchObject({ version: 1, duration: 9 });
  expect(scene.segmentEnds).toHaveLength(4);
  for (const t of [0, 0.1, ...scene.segmentEnds]) {
    const drawn = scene.layers.map(l => resolve(l, t, scene.phases, minimumStroke / 260, 1))
      .filter(c => c.opacity > 0 && c.shapes.length && (!c.matrix || c.matrix[0] * c.matrix[3] - c.matrix[1] * c.matrix[2] !== 0));
    expect(drawn.length, 'at ' + t).toBeGreaterThan(20);
  }
});

it('step 1: every bile acid starts in the liver and reaches the gut', () => {
  for (const id of ids) {
    expect(inLiver(place(id, 0)), id).toBe(true);
    expect(inGut(place(id, sent)), id).toBe(true);
  }
});

it('step 2: without fibre most go back up to the liver, before any gel is drawn', () => {
  const back = ids.filter(id => inLiver(place(id, 0.53)));
  expect(back).toEqual([...held, ...free].sort());
  expect(back.length).toBeGreaterThan(ids.length / 2);
  const g = gel(returned);
  expect(g.right - g.left).toBeLessThan(0.25);
  expect(sample(layer('gel-edge').opacity!, returned)).toBe(0);
});

it('step 3: the gel holds some bile acids, never all, and keeps them as it moves on', () => {
  expect(held.length).toBeGreaterThan(1);
  expect(free.length).toBeGreaterThanOrEqual(held.length);
  for (const t of [caught, 0.8, 0.86, 0.92, 1]) {
    for (const id of held) expect(within(place(id, t), t), id + ' at ' + t).toBe(true);
    for (const id of free) expect(within(place(id, t), t), id + ' at ' + t).toBe(false);
  }
  expect(gel(1).top).toBeGreaterThan(gel(caught).bottom - 0.05);
});

it('step 4: some LDL goes from the blood into the liver, some stays, and new bile acids appear only then', () => {
  const taken = ldl.flatMap((p, i) => p.to && inLiver(place('ldl-' + i, 1)) ? [i] : []);
  expect(taken.length).toBeGreaterThan(0);
  expect(ldl.length - taken.length).toBeGreaterThan(taken.length);
  ldl.forEach((p, i) => expect(place('ldl-' + i, caught)).toEqual(p.at));
  const made = scene.layers.filter(l => l.name.startsWith('made-'));
  for (const l of made) {
    expect(sample(l.transform!.scale!, 0.9)).toEqual([0, 0]);
    expect(sample(l.transform!.scale!, 1)).toEqual([1, 1]);
  }
});
