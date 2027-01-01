import { across, appears, degrees, ellipse, fine, finePoint, lines, path, polygon } from './author';
import type { Fraction, Gradient, Layer, Location, Phases, Point, Scene } from './scene';

export const upperWall: Point = [0.1, 0.24], lowerWall: Point = [0.76, 0.9];
const left = -0.1, right = 1.7;

export type Particle = { centre: Point; radius: number; carriesApoB: boolean; lodges?: Point };
// ApoB carriers represent LDL, VLDL, remnants and Lp(a). The others are HDL.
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

export const phases = { drift: { from: 0, to: 0.4 }, marks: { from: 0.38, to: 0.58 }, lodge: { from: 0.55, to: 0.78 } } satisfies Phases;
export const count = { from: 0.76, to: 0.98 };

const plaque: Point = [0.86, 1.44], plaqueRise = 0.045;
type Cubic = [Location, Location, Location];
function lining(): [Location[], Cubic, Cubic, Location[]] {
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

const markAngle = -0.9;
const markTurn = degrees(markAngle + Math.PI / 2);

const edge = (colour: 'edge' | 'objectEdge') => ({ colour, width: 0.004, round: true });
function shading({ radius, carriesApoB }: Particle): Gradient {
  return {
    kind: 'radial', center: finePoint([-0.3 * radius, -0.3 * radius]), radius: fine(1.4 * radius),
    stops: carriesApoB ? [{ at: 0, colour: 'body' }, { at: 1, colour: 'bodySide' }]
      : [{ at: 0, colour: 'object' }, { at: 1, colour: 'objectEdge', opacity: 0.6 }],
  };
}

function counting(n: number, marks: number): Fraction {
  const from = count.from + (count.to - count.from) * n / marks, to = count.from + (count.to - count.from) * (n + 1) / marks;
  return { easing: 'linear', frames: Array.from({ length: 25 }, (_, k) => ({ at: fine(from + (to - from) * k / 24), value: fine(Math.sin(Math.PI * k / 24)) })) };
}

// The two drawings of a lodging particle must match at the handover.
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
    { name: 'blood', fill: 'body', opacity: 0.35,
      shapes: [polygon([left, upperWall[1]], [right, upperWall[1]], [right, lowerWall[0]], [left, lowerWall[0]])] },
    { name: 'walls', fill: 'bodySide', shapes: [
      polygon([left, upperWall[0]], [right, upperWall[0]], [right, upperWall[1]], [left, upperWall[1]]),
      { ...lowerLining, closed: true, segments: [...lowerLining.segments, ...lines([[right, lowerWall[1]], [left, lowerWall[1]]])] },
    ] },
    { name: 'linings', stroke: edge('edge'), shapes: [{ kind: 'line', from: [left, upperWall[1]], to: [right, upperWall[1]] }, lowerLining] },
    ...particleLayersAll,
  ],
};
