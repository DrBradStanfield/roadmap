import { roundedRect } from './corners';
import type { Layer, Point, Scene, Shape } from './scene';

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

const between = (a: Point, b: Point, f: number): Point => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
const rect = (x: number, y: number, width: number, height: number, radius: number): Shape =>
  ({ kind: 'rect', from: [x, y], to: [x + width, y + height], radius });
const ellipse = (center: Point, rx: number, ry: number): Shape => ({ kind: 'ellipse', center, rx, ry });
// A limb: a capsule `width` wide from a to b.
function limb(a: Point, b: Point, width: number): Shape {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]), turn = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const place = ([x, y]: Point): Point => [a[0] + x * Math.cos(turn) - y * Math.sin(turn), a[1] + x * Math.sin(turn) + y * Math.cos(turn)];
  const { start, segments } = roundedRect([-width / 2, -width / 2], [length + width / 2, width / 2], width / 2)!;
  return { kind: 'path', start: place(start), closed: true, segments: segments.map(s => s.kind === 'line'
    ? { kind: 'line', to: place(s.to) } : { kind: 'cubic', first: place(s.first), second: place(s.second), to: place(s.to) }) };
}
// FrameSpace.ease: smoothstep across start...end.
const ease = (t: number, start: number, end: number) => {
  const x = Math.min(Math.max((t - start) / (end - start), 0), 1);
  return x * x * (3 - 2 * x);
};
const smooth = <T extends number | Point>(start: [number, T], end: [number, T]) =>
  ({ easing: 'smooth' as const, frames: [{ at: start[0], value: start[1] }, { at: end[0], value: end[1] }] });
// Drawn only once its phase has begun, as the Swift drawing's `if phase > 0`.
const after = (at: number, value = 1) => ({ easing: 'hold' as const, frames: [{ at, value: 0 }, { at: at + 1e-6, value }] });
// A value that eases by a curve no single easing gives, as linear keyframes at the given progress points, to a
// millionth of the frame's height.
const fine = (n: number) => Math.round(n * 1e6) / 1e6;
const traced = (times: number[], value: (t: number) => Point) =>
  ({ easing: 'linear' as const, frames: times.map(at => ({ at: fine(at), value: value(at).map(fine) as Point })) });
const spread = (n: number, from: number, to: number) => Array.from({ length: n + 1 }, (_, i) => from + (to - from) * i / n);

const thin = { colour: 'objectEdge', width: 0.004, round: true } as const;
const edge = { colour: 'edge', width: 0.008, round: false } as const;
// Sitting down: the body lowers into the chair at the start.
const settle = { translate: smooth<Point>([0, [0, -0.03]], [0.2, [0, 0]]), rotate: 0 };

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
const cuffWidth = (cuff: number) => 0.085 - 0.01 * cuff;
// Its shading runs left to right across the frame, whatever the arm's angle.
const across = (dx: number): Point => [dx * Math.cos(armTurn), -dx * Math.sin(armTurn)];

// The screen's three bars light in turn, each easing within the screen's own easing.
const screen = { x: monitor.x + 0.022, y: monitor.y + 0.022, width: monitor.width - 0.044, height: monitor.height - 0.044 };
function bar(i: number, width: number): Shape {
  const x = screen.x + 0.018, y = screen.y + 0.016 + i * 0.028;
  // The play's progress at which the screen's easing reaches s.
  const at = (s: number) => 0.76 + 0.24 * (0.5 - Math.sin(Math.asin(1 - 2 * s) / 3));
  const lit = (t: number) => ease(ease(t, 0.76, 1), i * 0.25, i * 0.25 + 0.5);
  return { kind: 'rect', from: [x, y], radius: 0.007,
    to: traced(spread(32, at(i * 0.25), at(i * 0.25 + 0.5)), t => [x + width * lit(t), y + 0.014]) };
}

// The dial's sweep: a wedge from twelve o'clock, as four arcs of a quarter of its turn each, traced at 33 points of
// its turn (spaced evenly in angle; each point's time inverts the dial's easing).
const sweepRadius = 0.052;
const turns = spread(32, 0, 1).map(f => 0.12 + 0.33 * (0.5 - Math.sin(Math.asin(1 - 2 * f) / 3)));
const onDial = (angle: number, radius = sweepRadius): Point => [dial[0] + radius * Math.cos(angle), dial[1] + radius * Math.sin(angle)];
function sweep(): Shape {
  const angle = (t: number, k: number) => (-90 + 360 * ease(t, 0.12, 0.45) * k / 4) * Math.PI / 180;
  const arc = (k: number) => {
    const handle = (t: number) => 4 / 3 * Math.tan((angle(t, 1) - angle(t, 0)) / 4) * sweepRadius;
    const off = (t: number, a: number, sign: number): Point =>
      [onDial(a)[0] - sign * handle(t) * Math.sin(a), onDial(a)[1] + sign * handle(t) * Math.cos(a)];
    return {
      kind: 'cubic' as const,
      first: traced(turns, t => off(t, angle(t, k), 1)),
      second: traced(turns, t => off(t, angle(t, k + 1), -1)),
      to: traced(turns, t => onDial(angle(t, k + 1))),
    };
  };
  return { kind: 'path', start: dial, closed: true, segments: [{ kind: 'line', to: onDial(-Math.PI / 2) }, ...[0, 1, 2, 3].map(arc)] };
}
const sweepShape = sweep();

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
  { name: 'cuff', opacity: after(0.45), transform: { translate: cuffStart, rotate: armTurn * 180 / Math.PI },
    shapes: [{ kind: 'rect', radius: cuffWidth(0) / 2,
      from: smooth<Point>([0.45, [-cuffWidth(0) / 2, -cuffWidth(0) / 2]], [0.66, [-cuffWidth(1) / 2, -cuffWidth(1) / 2]]),
      to: smooth<Point>([0.45, [cuffWidth(0) / 2, cuffWidth(0) / 2]], [0.66, [cuffLength + cuffWidth(1) / 2, cuffWidth(1) / 2]]) }],
    fill: { kind: 'linear', from: across(-0.04), to: across(0.04), stops: [
      { at: 0, colour: 'tapeDark' }, { at: 0.5, colour: 'tape' }, { at: 1, colour: 'tapeLight' },
    ] } },
  // The tube from the cuff to the monitor, drawn along.
  { name: 'tube', shapes: [{ kind: 'path', start: between(shoulder, elbow, (cuffFrom + cuffTo) / 2), closed: false,
    segments: [{ kind: 'quad', control: [0.78, 0.33], to: [monitor.x, monitor.y + monitor.height / 2 + 0.02] }] }],
    stroke: { colour: 'objectEdge', width: 0.007, round: true, trim: smooth([0.64, 0], [0.76, 1]) } },
  { name: 'monitor', fill: 'object', stroke: thin, shapes: [rect(monitor.x, monitor.y, monitor.width, monitor.height, 0.022)] },
  { name: 'screen', fill: 'screen', shapes: [rect(screen.x, screen.y, screen.width, screen.height, 0.01)] },
  { name: 'bars', fill: 'tape', shapes: [bar(0, 0.11), bar(1, 0.08), bar(2, 0.05)] },
  // A few minutes, quietly: the dial, its sweep, and a hand that goes round once.
  { name: 'dial', shapes: [ellipse(dial, 0.065, 0.065)], stroke: { ...thin, colour: 'rule' }, opacity: 0.6 },
  { name: 'sweep', shapes: [sweepShape], fill: 'marker', opacity: 0.22 },
  { name: 'hand', shapes: [{ kind: 'line', from: [0, 0], to: [0, -0.05] }], opacity: after(0.12),
    stroke: { colour: 'marker', width: 0.006, round: true },
    transform: { translate: dial, rotate: smooth([0.12, 0], [0.45, 360]) } },
];

export const bloodPressure: Scene = { version: 1, aspect: 1.6, duration: 4.5, segmentEnds: [1], layers };
