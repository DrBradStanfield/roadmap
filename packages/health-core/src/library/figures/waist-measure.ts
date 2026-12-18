import { band, degrees, ellipse, fine, finePoint, lines, path, smooth } from './author';
import { ease } from './sample';
import type { Fraction, Layer, Location, Phases, Point, Scene, Segment, Shape } from './scene';

// "Measuring your waist", drawn: a calm front torso from under the chest to the top of the thighs, arms at the frame's
// edges; the bottom of the rib cage and the two hip crests; soft markers on them and a guide to the halfway point; a
// tape that travels round the body, level, just above the belly button; a small breath in and out; the tape settles.
// Three segments, one per step: the landmarks and their markers; the halfway guide and the tape travelling round; the
// breath in and out, the tape settling. It reads no record.

// The body's centre line; the bottom of the ribs at the sides and the top of the hip crests, with their markers.
export const centre = 0.8, ribBottom = 0.33, hipTop = 0.62;
const ribMarkerX = 0.46, hipMarkerX = 0.429;
// Midway between them: where the tape goes.
export const midpoint = (ribBottom + hipTop) / 2;
// The belly button: its centre and half-sizes. The tape sits just above it, never across it.
export const navel = { center: [centre, 0.585] as Point, rx: 0.013, ry: 0.019 };
// The tape's half-height, and how far its front bows down (a level ring seen from a little above).
export const tapeHalfHeight = 0.026, tapeBow = 0.032;
// The body's half-width at the waist; how far the tape stands off it before it settles snug; and a breath in, the
// tape lifting a little and the body widening, both settling back on the breath out.
const waistHalfWidth = 0.454, tapeSlack = 0.012, breathLift = 0.006, breathWidening = 0.025;

// The body's right edge, top to bottom (half-width from the centre line, y): natural proportions, the hips a little
// wider than the waist. The left edge mirrors it. The arms' inner and outer edges run off the frame's sides.
const profile: Point[] = [[0.516, -0.08], [0.528, 0.12], [0.498, 0.33], [0.454, 0.475], [0.486, 0.64], [0.542, 0.82], [0.534, 1.08]];
const armInner: Point[] = [[0.575, -0.08], [0.568, 0.25], [0.582, 0.55], [0.602, 0.85], [0.612, 1.08]];
const armOuter: Point[] = [[0.85, -0.08], [0.835, 0.25], [0.82, 0.55], [0.83, 0.85], [0.84, 1.08]];

// The play: landmarks and markers by 0.30, the tape round by 0.72 (it travels in the tape phase), the breath in and out
// from 0.74 to 0.95, the markers fading meanwhile, and the tape read snug by the end.
export const phases = { tape: { from: 0.42, to: 0.7 }, hips: { from: 0.08, to: 0.22 } } satisfies Phases;
const breath = [0.74, 0.83, 0.95];
const breathing = (rest: Point, held: Point): Location => smooth<Point>([breath[0], rest], [breath[1], held], [breath[2], rest]);
const fades = (from: number, to: number, value = 1): Fraction => smooth([from, 0], [to, value], [0.74, value], [0.86, 0]);

// The body widens on the breath in: each point of an edge moves out from the centre line, and back.
const widen = ([x, y]: Point): Location => breathing(finePoint([x, y]), finePoint([centre + (x - centre) * (1 + breathWidening), y]));
function breathingBand(a: Point[], b: Point[]) {
  const shape = band(a, b);
  const move = (l: Location) => widen(l as Point);
  const segment = (s: Segment): Segment => {
    if (s.kind === 'cubic') return { ...s, first: move(s.first), second: move(s.second), to: move(s.to) };
    if (s.kind === 'line') return { kind: 'line', to: move(s.to) };
    throw new Error('a band has only lines and curves');
  };
  return { ...shape, start: move(shape.start), segments: shape.segments.map(segment) };
}
const mirror = (points: Point[], side: number) => points.map(([dx, y]): Point => finePoint([centre + side * dx, y]));
const torso = breathingBand(mirror(profile, 1), mirror(profile, -1));
const arm = (side: number) => breathingBand(mirror(armInner, side), mirror(armOuter, side));

// The tape ring: centred on the centre line at the midpoint, lifted a little on the breath in; its half-width round
// the waist with a little slack, wider on the breath in and snug once read. The ring is drawn at its first half-width
// and scaled across to the half-width of the moment, which sums the breath and the read, so it is sampled finely.
const ringWidth = (t: number) => {
  const b = ease(t, breath[0], breath[1]) - ease(t, breath[1], breath[2]);
  return waistHalfWidth * (1 + breathWidening * b) + tapeSlack * (1 - 0.6 * ease(t, 0.92, 1));
};
const ring0 = ringWidth(0);
const ringScale: Location = { easing: 'linear', frames: Array.from({ length: 27 }, (_, k) => {
  const t = fine(0.74 + k / 100);
  return { at: t, value: [fine(ringWidth(t) / ring0), 1] as Point };
}) };
const ring = { translate: breathing([centre, midpoint], [centre, fine(midpoint - breathLift)]), rotate: 0, scale: ringScale };
const h = tapeHalfHeight;
const onRing = (degrees: number, dy = 0): Point => {
  const a = degrees * Math.PI / 180;
  return finePoint([ring0 * Math.cos(a), tapeBow * Math.sin(a) + dy]);
};

// The tape travels from the front centre (90 degrees, its lowest point) round the right side, the back and the left
// side, in the tape phase. A run of it is a band between the ring's arcs at its top and bottom edges, from where the run
// starts to how far the tape has come; the runs facing the viewer are drawn in front of the body, the rest behind.
function run(start: number, from: number, to: number) {
  const end = { easing: 'linear' as const, phase: 'tape', frames: [{ at: from, value: start }, { at: to, value: start - 90 * (to - from) * 4 }] };
  const edge = (dy: number, a: number | typeof end, b: number | typeof end): Segment =>
    ({ kind: 'arc', center: [0, dy], rx: fine(ring0), ry: tapeBow, from: a, to: b });
  return path(onRing(start, -h), [edge(-h, start, end), edge(h, end, start)]);
}
const right = run(90, 0, 0.25), back = run(0, 0.25, 0.75), left = run(-180, 0.75, 1);

// Ticks along the top edge of the front every 4 degrees, closer together where the tape turns away round the sides,
// every fifth (each 20 degrees) long, none within about 22 degrees of a side; each run's ticks show only where that
// run has reached. `from` and `to` are angles on the ring, `from` the larger.
const tickStep = 4;
function ticks(from: number, to: number): Shape[] {
  const out: Shape[] = [];
  for (let a = from; a >= to; a -= tickStep) {
    if (Math.abs(Math.cos(a * Math.PI / 180)) >= 0.93) continue;
    out.push({ kind: 'line', from: onRing(a, -h), to: onRing(a, -h + (a % (5 * tickStep) === 0 ? 0.02 : 0.011)) });
  }
  return out;
}
const tick = { colour: 'tick', width: 0.0028, round: false } as const;

// The tape's end tab, where its travelling end is while that end faces the viewer (until it is close to the side),
// and at the front centre once it is round.
// The tab's path is sampled every 3 degrees of the tape's travel while it shows, and at the two moments it hides and
// shows again.
const facing = degrees(Math.asin(0.12));
const hidden = fine((90 - facing) / 360), shownAgain = fine((450 - (180 - facing)) / 360);
const tabAt = (p: number) => {
  const [x, y] = onRing(90 - 360 * p);
  return { at: fine(p), value: finePoint([centre + x, midpoint + y]) };
};
const tabStep = 3 / 360;
const tabPath = [
  ...Array.from({ length: Math.ceil(hidden / tabStep) }, (_, k) => k * tabStep), hidden, shownAgain,
  ...Array.from({ length: Math.floor((1 - shownAgain) / tabStep) + 1 }, (_, k) => 1 - k * tabStep).reverse(),
];
const tabTop = fine(-h - 0.009), tabBottom = fine(h + 0.009);

const marker = (x: number, y: number): Point => finePoint([centre + x, y]);
const markers = [-1, 1].map(side => ({
  rib: marker(side * ribMarkerX, ribBottom), hip: marker(side * hipMarkerX, hipTop),
  half: marker(side * (ribMarkerX + hipMarkerX) / 2, midpoint),
}));
const landmark = { colour: 'landmark', width: 0.0045, round: true } as const;
const outline = { colour: 'edge', width: 0.004, round: false } as const;
const quad = (control: Point, to: Point): Segment => ({ kind: 'quad', control: marker(...control), to: marker(...to) });
const c = centre;

export const waistMeasure: Scene = {
  version: 1, aspect: 1.6, duration: 5, segmentEnds: [0.3, 0.72, 1], phases,
  layers: [
    // Behind: the tape where it passes round the back, peeking out at the sides.
    { name: 'tape-back', shapes: [back], fill: 'tapeDark', transform: ring },
    // The arms at the frame's edges, lit down their middles; then the body, lit in the middle and shaded at the sides.
    ...[-1, 1].map((side): Layer => ({
      name: side < 0 ? 'arm-left' : 'arm-right', shapes: [arm(side)], stroke: outline,
      fill: { kind: 'linear', from: [fine(c + side * 0.57), 0], to: [fine(c + side * 0.86), 0], stops: [
        { at: 0, colour: 'arm' }, { at: 0.5, colour: 'body' }, { at: 1, colour: 'arm' }] },
    })),
    { name: 'torso', shapes: [torso], fill: { kind: 'linear', from: [fine(c - 0.9), 0], to: [fine(c + 0.9), 0], stops: [
      { at: 0.2, colour: 'bodySide' }, { at: 0.4, colour: 'body' }, { at: 0.6, colour: 'body' }, { at: 0.8, colour: 'bodySide' }] } },
    // The rib cage, lightly shaded down to its lower edge, drawn in with the rib margin; then the hip crests.
    { name: 'rib-shade', clip: torso, opacity: smooth([0.02, 0], [0.16, 1]),
      shapes: [path(marker(-0.7, -0.1), [...lines([marker(0.7, -0.1), marker(0.7, ribBottom), marker(ribMarkerX, ribBottom)]),
        quad([0.24, 0.31], [0, 0.15]), quad([-0.24, 0.31], [-ribMarkerX, ribBottom]), ...lines([marker(-0.7, ribBottom)])])],
      fill: { kind: 'linear', from: [0, 0], to: [0, ribBottom], stops: [
        { at: 0, colour: 'edge', opacity: 0 }, { at: 1, colour: 'edge', opacity: 0.22 }] } },
    { name: 'rib-margin', shapes: [path(marker(-ribMarkerX, ribBottom), [quad([-0.24, 0.31], [0, 0.15]), quad([0.24, 0.31], [ribMarkerX, ribBottom])], false)],
      stroke: { ...landmark, trim: smooth([0.02, 0], [0.16, 1]) } },
    // Both crests are drawn along in the hips phase, the left first.
    ...[-1, 1].map((side): Layer => ({
      name: side < 0 ? 'hip-left' : 'hip-right',
      shapes: [path(marker(side * 0.515, 0.7), [quad([side * 0.44, 0.545], [side * 0.32, 0.69])], false)],
      stroke: { ...landmark, trim: { easing: 'linear', phase: 'hips', frames: side < 0
        ? [{ at: 0, value: 0 }, { at: 0.5, value: 1 }] : [{ at: 0.5, value: 0 }, { at: 1, value: 1 }] } },
    })),
    { name: 'thighs', opacity: 0.45, stroke: landmark, shapes: [-1, 1].map(side =>
      path(marker(side * 0.52, 0.87), [quad([side * 0.26, 0.94], [side * 0.07, 1.08])], false)) },
    { name: 'torso-edge', shapes: [torso], stroke: outline },
    { name: 'navel', shapes: [ellipse(navel.center, navel.rx, navel.ry)], fill: 'landmark', opacity: 0.8 },
    // The markers on the landmarks and the guide to the halfway point between them, on both sides; they fade once the
    // tape is on.
    { name: 'guides', opacity: fades(0.32, 0.42, 0.35), stroke: { colour: 'marker', width: 0.006, round: true },
      shapes: markers.map(m => ({ kind: 'line', from: m.rib, to: m.hip })) },
    { name: 'halfway', opacity: fades(0.32, 0.42), stroke: { colour: 'marker', width: 0.009, round: true },
      shapes: markers.map(m => ({ kind: 'line', from: finePoint([m.half[0] - 0.032, m.half[1]]), to: finePoint([m.half[0] + 0.032, m.half[1]]) })) },
    { name: 'marker-halos', opacity: fades(0.18, 0.28, 0.16), fill: 'marker',
      shapes: markers.flatMap(m => [ellipse(m.rib, 0.036, 0.036), ellipse(m.hip, 0.036, 0.036)]) },
    { name: 'markers', opacity: fades(0.18, 0.28), fill: 'marker',
      shapes: markers.flatMap(m => [ellipse(m.rib, 0.014, 0.014), ellipse(m.hip, 0.014, 0.014)]) },
    // In front: the tape across the body, darker where it turns round the sides, and its ticks.
    { name: 'tape-front', shapes: [right, left], transform: ring,
      fill: { kind: 'linear', from: [fine(-ring0), 0], to: [fine(ring0), 0], stops: [
        { at: 0, colour: 'tapeDark' }, { at: 0.16, colour: 'tape' }, { at: 0.5, colour: 'tapeLight' },
        { at: 0.84, colour: 'tape' }, { at: 1, colour: 'tapeDark' }] } },
    { name: 'tape-ticks', shapes: ticks(88, 0), clip: right, transform: ring, stroke: tick, opacity: 0.8 },
    { name: 'tape-ticks-left', shapes: ticks(-184, -268), clip: left, transform: ring, stroke: tick, opacity: 0.8 },
    // The tape's end tab, lifting with the breath.
    { name: 'tab', fill: 'tab',
      opacity: { easing: 'hold', phase: 'tape', frames: [{ at: 0, value: 0 }, { at: 1e-6, value: 1 }, { at: hidden, value: 0 }, { at: shownAgain, value: 1 }] },
      transform: { rotate: 0, translate: { easing: 'linear', phase: 'tape', frames: tabPath.map(tabAt) } },
      shapes: [{ kind: 'rect', radius: 0.006,
        from: breathing([-0.013, tabTop], [-0.013, fine(tabTop - breathLift)]),
        to: breathing([0.013, tabBottom], [0.013, fine(tabBottom - breathLift)]) }] },
  ],
};
