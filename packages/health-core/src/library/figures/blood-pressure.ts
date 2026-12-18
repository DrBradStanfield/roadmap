import { across, appears, between, ellipse, fine, finePoint, smooth } from './author';
import type { Layer, Phases, Point, Scene, Shape } from './scene';

// "Measuring at home", drawn: a person sits quietly in a chair, a small dial's hand sweeps once for the few minutes,
// a cuff wraps the upper arm snugly, its tube runs to the monitor on the table, and the screen lights three bars.
// Bars, never a number; nothing marked good or bad. A plain seated pose, side on.
const floor = 0.92, tableTop = 0.48;
// The shoulder and the elbow, resting on the table: the cuff goes on the upper arm between them, from 0.22 to 0.72
// of the way, clear of the elbow.
export const shoulder: Point = [0.455, 0.33], elbow: Point = [0.61, 0.455];
const hand: Point = [0.85, 0.455];
export const cuffFrom = 0.22, cuffTo = 0.72;
const monitor = { x: 0.98, y: 0.335, width: 0.22, height: 0.145 };
// The small dial for "a few minutes": no numbers on it.
const dial: Point = [1.38, 0.2];

// The play, in order: the person settles, the few minutes pass on the dial, the cuff wraps and snugs, the tube runs
// to the monitor, the screen lights.
export const phases = {
  settle: { from: 0, to: 0.2 }, minutes: { from: 0.12, to: 0.45 }, cuff: { from: 0.45, to: 0.66 },
  tube: { from: 0.64, to: 0.76 }, screen: { from: 0.76, to: 1 },
} satisfies Phases;

const rect = (x: number, y: number, width: number, height: number, radius: number): Shape =>
  ({ kind: 'rect', from: finePoint([x, y]), to: finePoint([x + width, y + height]), radius });
const degrees = (radians: number) => fine(radians * 180 / Math.PI);
// A limb: a capsule `width` wide from a to b, its far end's half circle, then its near end's.
function limb(a: Point, b: Point, width: number): Shape {
  const r = width / 2, turn = degrees(Math.atan2(b[1] - a[1], b[0] - a[0]));
  const start = finePoint([b[0] + r * Math.cos((turn - 90) * Math.PI / 180), b[1] + r * Math.sin((turn - 90) * Math.PI / 180)]);
  const arc = (center: Point, from: number) => ({ kind: 'arc' as const, center, rx: r, ry: r, from, to: from + 180 });
  return { kind: 'path', start, closed: true, segments: [arc(b, turn - 90), arc(a, turn + 90)] };
}

const thin = { colour: 'objectEdge', width: 0.004, round: true } as const;
const edge = { colour: 'edge', width: 0.008, round: false } as const;
// Sitting down: the body lowers into the chair at the start.
const settle = { translate: across<Point>('settle', [0, -0.03], [0, 0]), rotate: 0 };

// The seated body, side on, facing the table: head, neck, torso, thigh on the seat, shin, foot flat.
const body: Shape[] = [
  ellipse([0.445, 0.19], 0.065, 0.07),
  limb([0.445, 0.25], [0.445, 0.3], 0.05),
  limb([0.44, 0.34], [0.43, 0.55], 0.14),
  limb([0.43, 0.565], [0.66, 0.565], 0.085),
  limb([0.665, 0.575], [0.665, 0.87], 0.062),
  rect(0.64, 0.87, 0.12, 0.045, 0.022),
];
// The near arm: upper arm down from the shoulder, forearm resting along the table, the hand.
const arm: Shape[] = [limb(shoulder, elbow, 0.06), limb(elbow, hand, 0.05), ellipse([hand[0] + 0.01, hand[1] - 0.003], 0.03, 0.025)];

// The cuff wraps the upper arm from the shoulder end, then snugs: a capsule along the arm, in the arm's own frame.
const cuffStart = between(shoulder, elbow, cuffFrom);
const cuffLength = Math.hypot(elbow[0] - shoulder[0], elbow[1] - shoulder[1]) * (cuffTo - cuffFrom);
const armTurn = Math.atan2(elbow[1] - shoulder[1], elbow[0] - shoulder[0]);
const loose = 0.085 / 2, snug = 0.075 / 2;
// Its shading runs left to right across the frame, whatever the arm's angle.
const level = (dx: number): Point => finePoint([dx * Math.cos(armTurn), -dx * Math.sin(armTurn)]);

// The screen's three bars light in turn, each easing within the screen's own easing.
const screen = { x: monitor.x + 0.022, y: monitor.y + 0.022, width: monitor.width - 0.044, height: monitor.height - 0.044 };
function bar(i: number, width: number): Shape {
  const from = finePoint([screen.x + 0.018, screen.y + 0.016 + i * 0.028]), bottom = fine(from[1] + 0.014);
  return { kind: 'rect', from, radius: 0.007, to: { ...smooth<Point>([i * 0.25, [from[0], bottom]], [i * 0.25 + 0.5, [fine(from[0] + width), bottom]]), phase: 'screen' } };
}

const layers: Layer[] = [
  { name: 'floor', shapes: [{ kind: 'line', from: [0.18, floor], to: [1.42, floor] }],
    stroke: { colour: 'rule', width: 0.005, round: true }, opacity: 0.4 },
  // The chair, then the person on it, then the table over the knees, then the arm resting on the table.
  { name: 'chair', fill: 'object', stroke: thin, shapes: [
    rect(0.335, 0.26, 0.035, 0.39, 0.017), rect(0.335, 0.605, 0.31, 0.035, 0.017),
    rect(0.35, 0.63, 0.025, floor - 0.63, 0.012), rect(0.6, 0.63, 0.025, floor - 0.63, 0.012),
  ] },
  // Every edge first, then every fill, so the parts read as one body with no inner lines.
  { name: 'body-edge', shapes: body, stroke: edge, transform: settle },
  { name: 'body', shapes: body, fill: 'body', transform: settle },
  { name: 'table', fill: 'object', stroke: thin, shapes: [
    rect(0.58, tableTop, 0.72, 0.032, 0.016), rect(1.2, tableTop + 0.03, 0.03, floor - tableTop - 0.03, 0.015),
  ] },
  { name: 'arm-edge', shapes: arm, stroke: edge },
  { name: 'arm', shapes: arm, fill: 'body' },
  { name: 'cuff', opacity: appears(phases.cuff.from), transform: { translate: cuffStart, rotate: degrees(armTurn) },
    shapes: [{ kind: 'rect', radius: loose,
      from: across<Point>('cuff', [-loose, -loose], [-snug, -snug]),
      to: across<Point>('cuff', [loose, loose], [fine(cuffLength + snug), snug]) }],
    fill: { kind: 'linear', from: level(-0.04), to: level(0.04), stops: [
      { at: 0, colour: 'tapeDark' }, { at: 0.5, colour: 'tape' }, { at: 1, colour: 'tapeLight' },
    ] } },
  // The tube from the cuff to the monitor, drawn along.
  { name: 'tube', shapes: [{ kind: 'path', start: between(shoulder, elbow, (cuffFrom + cuffTo) / 2), closed: false,
    segments: [{ kind: 'quad', control: [0.78, 0.33], to: [monitor.x, fine(monitor.y + monitor.height / 2 + 0.02)] }] }],
    stroke: { colour: 'objectEdge', width: 0.007, round: true, trim: across('tube', 0, 1) } },
  { name: 'monitor', fill: 'object', stroke: thin, shapes: [rect(monitor.x, monitor.y, monitor.width, monitor.height, 0.022)] },
  { name: 'screen', fill: 'screen', shapes: [rect(screen.x, screen.y, screen.width, screen.height, 0.01)] },
  { name: 'bars', fill: 'tape', shapes: [bar(0, 0.11), bar(1, 0.08), bar(2, 0.05)] },
  // A few minutes, quietly: the dial, a wedge from twelve o'clock that follows the hand, and the hand going round once.
  { name: 'dial', shapes: [ellipse(dial, 0.065, 0.065)], stroke: { ...thin, colour: 'rule' }, opacity: 0.6 },
  { name: 'sweep', fill: 'marker', opacity: 0.22, shapes: [{ kind: 'path', start: dial, closed: true,
    segments: [{ kind: 'arc', center: dial, rx: 0.052, ry: 0.052, from: -90, to: across('minutes', -90, 270) }] }] },
  { name: 'hand', shapes: [{ kind: 'line', from: [0, 0], to: [0, -0.05] }], opacity: appears(phases.minutes.from),
    stroke: { colour: 'marker', width: 0.006, round: true },
    transform: { translate: dial, rotate: across('minutes', 0, 360) } },
];

export const bloodPressure: Scene = { version: 1, aspect: 1.6, duration: 4.5, segmentEnds: [1], phases, layers };
