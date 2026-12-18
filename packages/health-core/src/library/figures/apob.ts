import { across, appears, ellipse, fine, finePoint, lines, path, polygon } from './author';
import type { Fraction, Gradient, Layer, Location, Phases, Point, Scene } from './scene';

// "What it is" on the cholesterol page, drawn: particles of different sizes drift along an artery; each one that
// carries ApoB (LDL, VLDL, remnants, Lp(a)) shows a single ApoB mark, and HDL shows none; two particles enter the
// artery wall and a little plaque begins; then each mark is counted once, in turn, so the count of marks is the count
// of particles. Calm, no number, no zone.

// The artery's channel: its wall above (0.1 to 0.24) and below (0.76 to 0.9), the blood between.
export const upperWall = [0.1, 0.24], lowerWall = [0.76, 0.9];
const left = -0.1, right = 1.7;

export type Particle = { centre: Point; radius: number; carriesApoB: boolean; lodges?: Point };
// LDL, VLDL, remnant and Lp(a) particles of different sizes, and two HDL; two of the ApoB particles enter the wall.
export const particles: Particle[] = [
  { centre: [0.3, 0.42], radius: 0.075, carriesApoB: true },
  { centre: [0.52, 0.34], radius: 0.048, carriesApoB: true },
  { centre: [0.6, 0.6], radius: 0.045, carriesApoB: true },
  { centre: [0.76, 0.68], radius: 0.028, carriesApoB: false },
  { centre: [0.84, 0.4], radius: 0.045, carriesApoB: true },
  { centre: [0.96, 0.6], radius: 0.045, carriesApoB: true, lodges: [0.99, 0.805] },
  { centre: [1.1, 0.42], radius: 0.058, carriesApoB: true },
  { centre: [1.2, 0.32], radius: 0.028, carriesApoB: false },
  { centre: [1.33, 0.6], radius: 0.045, carriesApoB: true, lodges: [1.31, 0.81] },
];

// The play: the particles drift in, the marks appear, two particles enter the wall, then the count passes over each
// mark in turn, linearly from 0.76 to 0.98 of the play.
export const phases = { drift: { from: 0, to: 0.4 }, marks: { from: 0.38, to: 0.58 }, lodge: { from: 0.55, to: 0.78 } } satisfies Phases;
export const count = { from: 0.76, to: 0.98 };

// The plaque begins under the lodged particles, the lower wall's lining rising softly between 0.86 and 1.44.
const plaque = [0.86, 1.44], plaqueRise = 0.045;
function lining(): Location[][] {
  const y = lowerWall[0], [a, b] = plaque;
  const rise = (x: number, up: number): Location => up ? across<Point>('lodge', [x, y], finePoint([x, y - up])) : [x, y];
  return [
    [[a, y]],
    [rise(a + 0.12, 0), rise(a + 0.14, plaqueRise), rise((a + b) / 2, plaqueRise)],
    [rise(b - 0.14, plaqueRise), rise(b - 0.12, 0), [b, y]],
    [[right, y]],
  ];
}
const [level, up, down, out] = lining();
const lowerLining = path([left, lowerWall[0]], [
  ...lines(level), { kind: 'cubic', first: up[0], second: up[1], to: up[2] },
  { kind: 'cubic', first: down[0], second: down[1], to: down[2] }, ...lines(out),
], false);

// The ApoB mark: a small tab standing on the particle's upper right, turned to face out from its centre.
const markAngle = -0.9;
const markTurn = fine((markAngle + Math.PI / 2) * 180 / Math.PI);

const edge = (colour: 'edge' | 'objectEdge') => ({ colour, width: 0.004, round: true });
// Lit from the upper left: a radial gradient from a little above and left of the centre.
function shading({ radius, carriesApoB }: Particle): Gradient {
  return {
    kind: 'radial', center: finePoint([-0.3 * radius, -0.3 * radius]), radius: fine(1.4 * radius),
    stops: carriesApoB ? [{ at: 0, colour: 'body' }, { at: 1, colour: 'bodySide' }]
      : [{ at: 0, colour: 'object' }, { at: 1, colour: 'objectEdge', opacity: 0.6 }],
  };
}

// Mark n's count: a soft ring rises and fades while the count passes over it.
function counting(n: number, marks: number): Fraction {
  const from = count.from + (count.to - count.from) * n / marks, to = count.from + (count.to - count.from) * (n + 1) / marks;
  return { easing: 'linear', frames: Array.from({ length: 25 }, (_, k) => ({ at: fine(from + (to - from) * k / 24), value: fine(Math.sin(Math.PI * k / 24)) })) };
}

// Particle i drifts in from the left, staggered within the drift; one that lodges moves on into the wall in the lodge
// phase. It is drawn at the origin and moved there, with its ring and its mark, so all three move as one. A lodging
// particle is drawn twice: drifting until the lodge phase begins, then lodging, the two the same at the hand-over.
function particleLayers(p: Particle, i: number, n: number, marks: number): Layer[] {
  const { centre: [x, y], radius: r } = p;
  const foot: Point = finePoint([r * Math.cos(markAngle), r * Math.sin(markAngle)]);
  const at = (offset: Point, moved: 'drift' | 'lodge'): Location => {
    const [dx, dy] = offset, rest = finePoint([x + dx, y + dy]);
    if (moved === 'lodge') return across<Point>('lodge', rest, finePoint([p.lodges![0] + dx, p.lodges![1] + dy]));
    return { easing: 'smooth', phase: 'drift', frames: [
      { at: fine(i * 0.05), value: finePoint([x + dx - 0.7, y + dy]) }, { at: fine(0.6 + i * 0.05), value: rest },
    ] };
  };
  const set = (moved: 'drift' | 'lodge', opacity?: Fraction, ring = true): Layer[] => {
    const suffix = p.lodges ? '-' + moved : '', shown = opacity ? { opacity } : {};
    const layers: Layer[] = [{
      name: 'particle-' + i + suffix, shapes: [ellipse([0, 0], r, r)], fill: shading(p),
      stroke: edge(p.carriesApoB ? 'edge' : 'objectEdge'), transform: { translate: at([0, 0], moved), rotate: 0 }, ...shown,
    }];
    if (!p.carriesApoB) return layers;
    if (ring) {
      layers.push({ name: 'count-' + n, shapes: [ellipse([0, 0], fine(r + 0.028), fine(r + 0.028))], opacity: counting(n, marks),
        stroke: { colour: 'marker', width: 0.006, round: false }, transform: { translate: at([0, 0], moved), rotate: 0 } });
    }
    // The mark pops out from its foot within the marks phase, each a little after the one before.
    const pop = { easing: 'smooth' as const, phase: 'marks', frames: [
      { at: fine(n * 0.07), value: [0, 0] as Point }, { at: fine(n * 0.07 + 0.4), value: [1, 1] as Point },
    ] };
    layers.push({ name: 'mark-' + n + suffix, shapes: [{ kind: 'rect', from: [-0.012, -0.034], to: [0.012, 0.006], radius: 0.009 }],
      fill: 'tape', ...shown, transform: { translate: at(foot, moved), rotate: markTurn, ...(moved === 'drift' ? { scale: pop } : {}) } });
    return layers;
  };
  if (!p.lodges) return set('drift');
  const handOver = phases.lodge.from;
  return [
    ...set('drift', { easing: 'hold', frames: [{ at: 0, value: 1 }, { at: handOver, value: 0 }] }, false),
    ...set('lodge', appears(handOver)),
  ];
}

const marks = particles.filter(p => p.carriesApoB).length;
const particleLayersAll = particles.flatMap((p, i) =>
  particleLayers(p, i, particles.slice(0, i).filter(q => q.carriesApoB).length, marks));

export const apob: Scene = {
  version: 1, aspect: 1.6, duration: 5, segmentEnds: [1], phases,
  layers: [
    // The artery: the blood a faint warm wash, the wall soft bands above and below, the lower one rising a little
    // where plaque begins.
    { name: 'blood', fill: 'body', opacity: 0.35,
      shapes: [polygon([left, upperWall[1]], [right, upperWall[1]], [right, lowerWall[0]], [left, lowerWall[0]])] },
    { name: 'walls', fill: 'bodySide', shapes: [
      polygon([left, upperWall[0]], [right, upperWall[0]], [right, upperWall[1]], [left, upperWall[1]]),
      { ...lowerLining, closed: true, segments: [...lowerLining.segments, ...lines([[right, lowerWall[1]], [left, lowerWall[1]]])] },
    ] },
    { name: 'linings', stroke: edge('edge'), shapes: [{ kind: 'line', from: [left, upperWall[1]], to: [right, upperWall[1]] }, lowerLining] },
    // The particles: ApoB carriers in the warm fill, HDL in grey; each carrier with its one ApoB mark.
    ...particleLayersAll,
  ],
};
