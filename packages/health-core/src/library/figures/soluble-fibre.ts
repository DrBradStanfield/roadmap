import { curve, ellipse, fine, finePoint, lines, path, smooth } from './author';
import { ease } from './sample';
import type { Gradient, Layer, Point, Scene, Segment } from './scene';

type Route = (u: number) => Point;
const ends = [0.2, 0.42, 0.76, 1];

// The gut's centre line: in from the left, round a bend, out at the left. `s` is the distance along it from x = 0.
const upper = 0.615, lower = 0.86, bendX = 0.93, bend = (lower - upper) / 2, bendLength = Math.PI * bend;
const lumen = 0.078;
const wall = 0.108;
function gut(s: number, off = 0): Point {
  if (s <= bendX) return finePoint([s, upper - off]);
  if (s >= bendX + bendLength) return finePoint([2 * bendX + bendLength - s, lower + off]);
  const a = (s - bendX) / bend - Math.PI / 2;
  return finePoint([bendX + (bend + off) * Math.cos(a), (upper + lower) / 2 + (bend + off) * Math.sin(a)]);
}
const lowerAt = (x: number) => 2 * bendX + bendLength - x;
const gutFrom = -0.14, gutTo = lowerAt(-0.14);

// A tube with a scalloped edge: folds point into the tube, bulges out of it. The inside of the bend is too tight to bulge.
function tube(half: number, count: number, bulge: number) {
  const s = (i: number) => gutFrom + (gutTo - gutFrom) * i / count;
  const side = (sign: number): Segment[] => Array.from({ length: count }, (_, k) => {
    const [i, next] = sign > 0 ? [k, k + 1] : [count - k, count - k - 1];
    const start = gut(s(i), sign * half), to = gut(s(next), sign * half);
    const middle = (s(i) + s(next)) / 2, tight = sign < 0 && middle > bendX && middle < bendX + bendLength;
    const peak = gut(middle, sign * (half + (tight ? 0 : bulge)));
    return { kind: 'quad', control: finePoint([2 * peak[0] - (start[0] + to[0]) / 2, 2 * peak[1] - (start[1] + to[1]) / 2]), to };
  });
  return path(gut(gutFrom, half), [...side(1), ...lines([gut(gutTo, -half)]), ...side(-1)]);
}

/** Even speed along a smooth line through the points. */
function route(...points: Point[]): Route {
  const dots: Point[] = [points[0]], lengths = [0];
  let from = points[0];
  for (const c of curve(points)) {
    if (c.kind !== 'cubic') continue;
    const [a, b, to] = [c.first, c.second, c.to] as Point[];
    for (let k = 1; k <= 12; k++) {
      const t = k / 12, m = 1 - t;
      const at = (i: 0 | 1) => m ** 3 * from[i] + 3 * m * m * t * a[i] + 3 * m * t * t * b[i] + t ** 3 * to[i];
      const dot: Point = [at(0), at(1)], last = dots[dots.length - 1];
      lengths.push(lengths[lengths.length - 1] + Math.hypot(dot[0] - last[0], dot[1] - last[1]));
      dots.push(dot);
    }
    from = to;
  }
  return u => {
    const want = u * lengths[lengths.length - 1], i = Math.max(1, lengths.findIndex(l => l >= want));
    const f = (want - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
    return finePoint([dots[i - 1][0] + (dots[i][0] - dots[i - 1][0]) * f, dots[i - 1][1] + (dots[i][1] - dots[i - 1][1]) * f]);
  };
}

type Leg = { from: number; to: number; at: Route; frames?: number };
/** Moves along each leg in turn and rests between them. */
function travel(...legs: Leg[]) {
  const frames = legs.flatMap(({ from, to, at, frames: n = 16 }) => Array.from({ length: n + 1 }, (_, k) =>
    ({ at: fine(from + (to - from) * k / n), value: at(ease(k / n, 0, 1)) })));
  return { easing: 'linear' as const, frames: frames.filter((f, i) => !i || f.at > frames[i - 1].at) };
}

const liver = path([0.085, 0.2], [
  { kind: 'cubic', first: [0.085, 0.09], second: [0.18, 0.045], to: [0.31, 0.05] },
  { kind: 'cubic', first: [0.45, 0.055], second: [0.61, 0.07], to: [0.695, 0.115] },
  { kind: 'cubic', first: [0.735, 0.137], second: [0.72, 0.185], to: [0.675, 0.2] },
  { kind: 'cubic', first: [0.58, 0.23], second: [0.5, 0.245], to: [0.42, 0.29] },
  { kind: 'cubic', first: [0.34, 0.335], second: [0.24, 0.415], to: [0.16, 0.4] },
  { kind: 'cubic', first: [0.095, 0.385], second: [0.085, 0.29], to: [0.085, 0.2] },
]);

const ductLine: Point[] = [[0.33, 0.29], [0.295, 0.36], [0.27, 0.43], [0.27, 0.538]];
const returnLine: Point[] = [[0.8, 0.54], [0.8, 0.46], [0.775, 0.385], [0.7, 0.335], [0.6, 0.3], [0.5, 0.235]];
const tubeLine = (points: Point[]) => path(points[0], curve(points), false);
const gallbladder = path([0.385, 0.28], [
  { kind: 'cubic', first: [0.36, 0.31], second: [0.35, 0.375], to: [0.392, 0.38] },
  { kind: 'cubic', first: [0.44, 0.385], second: [0.44, 0.32], to: [0.425, 0.27] },
]);
const vessel = { top: 0.08, bottom: 0.22, from: 0.62, to: 1.3 };
// The vessel narrows as it meets the liver.
const vesselSide = (y: number, tip: number): Segment[] => [
  ...lines([[0.9, y]]), { kind: 'cubic', first: [0.8, y], second: [0.76, tip], to: [vessel.from, tip] }];
const vesselTop = path([vessel.to, vessel.top], vesselSide(vessel.top, 0.12), false);
const vesselBottom = path([vessel.to, vessel.bottom], vesselSide(vessel.bottom, 0.185), false);

const beadRadius = 0.0165;
// Bile acids: where each rests in the liver, then in the gut, and what becomes of it once there is gel.
export const beads = [
  { home: [0.2, 0.19], rest: 0.72, caught: { blob: 4, off: [0.006, -0.012] } },
  { home: [0.29, 0.135], rest: 0.65 },
  { home: [0.36, 0.2], rest: 0.58 },
  { home: [0.26, 0.25], rest: 0.51, caught: { blob: 2, off: [0.004, 0.026] } },
  { home: [0.16, 0.28], rest: 0.44 },
  { home: [0.135, 0.18], rest: 0.37, caught: { blob: 0, off: [0.014, -0.014] } },
  { home: [0.21, 0.335], rest: 0.31 },
  { home: [0.38, 0.115], rest: 0.79, passes: true },
] as { home: Point; rest: number; caught?: { blob: number; off: Point }; passes?: true }[];

// The gel: rounds that swell and merge, each a set distance behind the first.
const blobs = [{ s: 0, r: 0.05 }, { s: 0.055, r: 0.06 }, { s: 0.115, r: 0.066 }, { s: 0.175, r: 0.062 }, { s: 0.23, r: 0.05 }];
const flakes = [{ s: 0.005, y: 0.02, turn: -24 }, { s: 0.112, y: -0.02, turn: 16 }, { s: 0.22, y: 0.016, turn: -10 }];
const enters = { from: 0.42, to: 0.53 }, swells = { from: 0.52, to: 0.61 }, carries = { from: 0.62, to: 0.97 };
const gelStart = 0.22, gelEnd = lowerAt(0.62);
const gelAt = (t: number) => gelStart + (gelEnd - gelStart) * ease(t, carries.from, carries.to);
/** A place in the gel at a moment: `s` along the gut, `off` to its side. */
const inGel = (s: number, off = 0) => (t: number) => gut(gelAt(t) + s, off);
const carried = (at: (t: number) => Point): Leg =>
  ({ ...carries, frames: 36, at: u => at(carries.from + (carries.to - carries.from) * inverse(u)) });
// travel eases each leg; the gel already has its own easing.
function inverse(u: number) {
  let low = 0, high = 1;
  for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (ease(mid, 0, 1) < u) low = mid; else high = mid; }
  return (low + high) / 2;
}

const beadPaint: Gradient = { kind: 'radial', center: [-0.005, -0.006], radius: 0.024, stops: [{ at: 0, colour: 'tapeLight' }, { at: 1, colour: 'tape' }] };
function bead({ home, rest, caught, passes }: typeof beads[number], i: number): Layer {
  const sway = fine((i % 3 - 1) * 0.026), settled = gut(rest, sway), out = 0.02 + i * 0.013;
  const down = (to: Point) => route(home, ductLine[0], ...ductLine.slice(1), [0.29, 0.59], to);
  const back = route(settled, gut(0.77, fine(sway / 2)), ...returnLine, home);
  const legs: Leg[] = [{ from: out, to: out + 0.11, at: down(settled) }];
  if (passes) {
    legs.push({ from: 0.225, to: 0.41, at: u => gut(rest + (gutTo - rest) * u, fine(sway * (1 - u))), frames: 40 });
  } else {
    legs.push({ from: 0.21 + i * 0.031, to: 0.34 + i * 0.031, at: back, frames: 28 });
    if (caught) {
      const { s } = blobs[caught.blob], [along, off] = caught.off, at = inGel(s + along, off);
      const start = fine(0.522 + (4 - caught.blob) * 0.007);
      legs.push({ from: start, to: fine(start + 0.07), at: route(home, ...ductLine, at(0)) }, carried(at));
    } else {
      // Some still go round: the gel never holds them all.
      const n = beads.filter((b, k) => k < i && !b.caught).length, past = gut(0.57 - n * 0.075, 0.05);
      const last = [home, returnLine[3], returnLine[1], gut(0.7, 0.04)][n];
      legs.push({ from: fine(0.64 + n * 0.025), to: fine(0.76 + n * 0.025), at: route(home, ...ductLine, gut(0.31, 0.035), past) },
        { from: fine(0.77 + n * 0.03), to: fine(0.95 + n * 0.015), frames: 24,
          at: n === 3 ? route(past, last) : route(past, gut(0.75, 0.05), ...returnLine.slice(0, [6, 3, 1][n]), last) });
    }
  }
  return { name: 'bile-' + i, shapes: [ellipse([0, 0], beadRadius, beadRadius)], fill: beadPaint, transform: { translate: travel(...legs), rotate: 0 } };
}

// LDL in the blood. Three go into the liver in the last step; the first of them becomes bile acids there.
const ldlRadius = 0.034;
export const ldl: { at: Point; to?: Point; turns?: true }[] = [
  { at: [0.79, 0.125], to: [0.5, 0.13], turns: true }, { at: [0.885, 0.178], to: [0.6, 0.15] },
  { at: [0.965, 0.118], to: [0.775, 0.152] }, { at: [1.035, 0.18] }, { at: [1.12, 0.122] },
];
const ldlPaint: Gradient = { kind: 'radial', center: [-0.01, -0.01], radius: 0.048, stops: [{ at: 0, colour: 'body' }, { at: 1, colour: 'bodySide' }] };
function particle({ at, to, turns }: typeof ldl[number], i: number): Layer {
  const start = 0.77 + i * 0.03;
  return { name: 'ldl-' + i, shapes: [ellipse([0, 0], ldlRadius, ldlRadius)], fill: ldlPaint, stroke: { colour: 'landmark', width: 0.006, round: true },
    transform: { rotate: 0, translate: to ? smooth<Point>([start, at], [start + 0.12, to]) : at,
      ...(turns ? { scale: smooth<Point>([0.89, [1, 1]], [0.945, [0, 0]]) } : {}) } };
}
const made: Point[] = [[0.465, 0.115], [0.505, 0.155], [0.53, 0.1]];

const arrow = (name: string, at: Point, rotate: number, from: number, length = 0.07): Layer => ({
  name, stroke: { colour: 'rule', width: 0.008, round: true }, opacity: smooth([from, 0], [from + 0.05, 1]), transform: { translate: at, rotate },
  shapes: [{ kind: 'line', from: [-length / 2, 0], to: [length / 2, 0] },
    path([length / 2 - 0.02, -0.018], lines([[length / 2, 0], [length / 2 - 0.02, 0.018]]), false)],
});

const rounds = (extra: number): Layer['shapes'] => blobs.map(({ s, r }) => {
  const grown = fine(r + extra);
  const corner = (sign: number) => {
    const swell = Array.from({ length: 9 }, (_, k) => {
      const at = fine(swells.from + (swells.to - swells.from) * k / 8), [x, y] = inGel(s)(0);
      return { at, value: finePoint([x + sign * grown * ease(k / 8, 0, 1), y + sign * grown * ease(k / 8, 0, 1)]) };
    });
    const move = Array.from({ length: 31 }, (_, k) => {
      const at = fine(carries.from + (carries.to - carries.from) * k / 30), [x, y] = inGel(s)(at);
      return { at, value: finePoint([x + sign * grown, y + sign * grown]) };
    });
    return { easing: 'linear' as const, frames: [...swell, ...move] };
  };
  return { kind: 'rect' as const, from: corner(-1), to: corner(1), radius: grown };
});
const flakePath = path([-0.046, 0.003], [
  { kind: 'cubic', first: [-0.05, -0.022], second: [-0.02, -0.036], to: [0.006, -0.031] },
  { kind: 'cubic', first: [0.03, -0.034], second: [0.05, -0.016], to: [0.045, 0.002] },
  { kind: 'cubic', first: [0.048, 0.022], second: [0.016, 0.034], to: [-0.008, 0.029] },
  { kind: 'cubic', first: [-0.028, 0.033], second: [-0.044, 0.02], to: [-0.046, 0.003] },
]);
const flakeMarks = [path([-0.034, 0.002], [{ kind: 'quad', control: [-0.004, -0.006], to: [0.02, 0] }], false),
  path([-0.014, -0.016], [{ kind: 'quad', control: [0, -0.02], to: [0.014, -0.016] }], false),
  path([-0.006, 0.014], [{ kind: 'quad', control: [0.008, 0.016], to: [0.02, 0.011] }], false)];
const strand = (r: number, flip: number) => path(finePoint([-0.72 * r, flip * 0.3 * r]), [
  { kind: 'cubic', first: finePoint([-0.35 * r, -flip * 0.5 * r]), second: finePoint([-0.1 * r, flip * 0.9 * r]), to: finePoint([0.22 * r, flip * 0.1 * r]) },
  { kind: 'quad', control: finePoint([0.5 * r, -flip * 0.55 * r]), to: finePoint([0.78 * r, -flip * 0.1 * r]) }], false);

const edge = { colour: 'edge', width: 0.005, round: true } as const;

function flakeMove(i: number): NonNullable<Layer['transform']> {
  const { s, y, turn } = flakes[i], to = finePoint([gelStart + s, upper - y]);
  return { rotate: smooth([enters.from, turn - 90], [enters.to, turn]), translate: smooth<Point>([enters.from, finePoint([to[0] - 0.55, to[1]])], [enters.to, to]) };
}
function strands({ s, r }: typeof blobs[number], i: number): Layer {
  const move = carried(inGel(s)), half = (carries.to - carries.from) / 24;
  const turns = Array.from({ length: 25 }, (_, k) => {
    const at = fine(carries.from + half * k), place = gelAt(at) + s;
    return { at, value: fine(180 * Math.min(1, Math.max(0, (place - bendX) / bendLength))) };
  });
  return { name: 'strand-' + i, shapes: [strand(r, i % 2 ? 1 : -1)], stroke: { colour: 'tapeLight', width: 0.005, round: true },
    opacity: smooth([0.57, 0], [0.63, 0.7]), transform: { translate: travel(move), rotate: { easing: 'linear', frames: turns } } };
}

export const solubleFibre: Scene = {
  version: 1, aspect: 1.2, duration: 9, segmentEnds: ends,
  layers: [
    { name: 'vessel-walls', shapes: [path([vessel.to, fine(vessel.top - 0.016)], vesselSide(fine(vessel.top - 0.016), 0.104), false),
      path([vessel.to, fine(vessel.bottom + 0.016)], vesselSide(fine(vessel.bottom + 0.016), 0.201), false)],
      stroke: { colour: 'bodySide', width: 0.032, round: false } },
    { name: 'blood', fill: 'body', opacity: 0.5, shapes: [path([vessel.to, vessel.top], [...vesselSide(vessel.top, 0.12), ...lines([[vessel.from, 0.185]]),
      { kind: 'cubic', first: [0.76, 0.185], second: [0.8, vessel.bottom], to: [0.9, vessel.bottom] }, ...lines([[vessel.to, vessel.bottom]])])] },
    { name: 'vessel-lines', stroke: edge, shapes: [vesselTop, vesselBottom] },
    { name: 'return-edge', stroke: { colour: 'edge', width: 0.062, round: false }, shapes: [tubeLine(returnLine)] },
    { name: 'return', stroke: { colour: 'body', width: 0.052, round: false }, shapes: [tubeLine(returnLine)] },
    { name: 'gut-wall', shapes: [tube(wall, 21, 0.013)], fill: 'bodySide', stroke: edge },
    { name: 'lumen', shapes: [tube(lumen, 58, 0.012)], fill: 'body' },
    { name: 'duct-edge', stroke: { colour: 'edge', width: 0.062, round: false }, shapes: [tubeLine(ductLine)] },
    { name: 'duct', stroke: { colour: 'body', width: 0.052, round: false }, shapes: [tubeLine(ductLine)] },
    { name: 'gallbladder', shapes: [gallbladder], fill: 'tapeLight', stroke: { ...edge, colour: 'tape' }, opacity: 0.55 },
    { name: 'liver', shapes: [liver], stroke: { ...edge, colour: 'landmark' }, fill: { kind: 'linear', from: [0.2, 0.04], to: [0.4, 0.4], stops: [
      { at: 0, colour: 'edge' }, { at: 1, colour: 'landmark' }] } },
    { name: 'liver-fold', stroke: { colour: 'body', width: 0.005, round: true }, opacity: 0.5,
      shapes: [path([0.44, 0.06], [{ kind: 'quad', control: [0.475, 0.15], to: [0.43, 0.28] }], false)] },
    { name: 'gel-edge', shapes: rounds(0.005), fill: 'tapeLight', opacity: smooth([0.5, 0], [0.53, 0.6]) },
    { name: 'gel-ground', shapes: rounds(0), fill: 'groundBottom' },
    { name: 'gel', shapes: rounds(0), fill: 'tapeLight', opacity: 0.3 },
    ...blobs.map(strands),
    ...flakes.map((_, i): Layer => ({
      name: 'flake-' + i, shapes: [flakePath],
      fill: { kind: 'linear', from: [0, -0.03], to: [0, 0.03], stops: [{ at: 0, colour: 'body' }, { at: 1, colour: 'edge' }] },
      stroke: { colour: 'landmark', width: 0.007, round: true }, opacity: smooth([0.55, 1], [0.62, 0]),
      transform: flakeMove(i),
    })),
    ...flakes.map((_, i): Layer => ({
      name: 'flake-marks-' + i, shapes: flakeMarks, stroke: { colour: 'landmark', width: 0.005, round: true }, opacity: smooth([0.55, 0.7], [0.62, 0]),
      transform: flakeMove(i),
    })),
    ...beads.map(bead),
    ...ldl.map(particle),
    ...made.map((at, i): Layer => ({ name: 'made-' + i, shapes: [ellipse([0, 0], beadRadius, beadRadius)], fill: beadPaint,
      transform: { translate: at, rotate: 0, scale: smooth<Point>([0.91 + i * 0.01, [0, 0]], [0.96 + i * 0.01, [1, 1]]) } })),
    arrow('arrow-down', [0.188, 0.455], 90, 0.03),
    arrow('arrow-back', [0.718, 0.445], -90, 0.24),
    arrow('arrow-out', [0.12, lower], 180, 0.64, 0.12),
    arrow('arrow-in', [0.9, 0.15], 180, 0.9, 0.1),
  ],
};
