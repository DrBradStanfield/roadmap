// Figure format, version 1: the web draws it, and released iPhone builds read it from the engine.
// No app build that holds the iPhone's reader has been released yet, so version 1 may still grow; once one ships,
// a new need takes the next version. Released iPhone builds read this format strictly. A scene that uses anything a shipped build does not know (a new
// field, kind, easing or version) draws nothing on that build, and its words stay. So existing scenes stay inside what
// shipped builds read; a scene needing something new carries the next version number.
// Layers draw lines, ellipses, rounded rects and paths (lines, curves and elliptical arcs) with solid, linear or
// radial gradient fills, strokes and clips. Keyframes move points, turn and scale layers and change opacity, stroke
// trim and arc angles with linear, smooth or hold easing. A scene may name phases, windows of the play; a track on a
// phase is sampled at that phase's eased progress (smoothstep across its window) in place of the play's progress
// (sample.ts).
// Paint rules, the same on every renderer:
// - Layers paint in order. A layer is one group under its opacity: overlapping shapes in it do not darken each other.
// - A layer's clip applies to that layer alone; it does not leak to the next.
// - Each shape is filled, then stroked, before the next shape.
// - A stroke with round set has round caps and round joins; otherwise butt caps and miter joins, at the palette's miter limit (palette.ts).
// - A stroke's trim draws that fraction of the shape from its start, and only a layer of one path or line is trimmed:
//   a rect or an ellipse has no start the renderers agree on.
// - A rect runs from one corner to the other. Its corners are circular, their radius clamped to half its shorter
//   side, and a rect with no width or height draws nothing.
// - An arc segment draws a straight line from the current point to its start, then the ellipse's arc from `from` to
//   `to`, parametric angles in degrees (clockwise, y down), as cubics by one rule (arc.ts): the sweep cut into the
//   fewest equal pieces of at most 90 degrees (the sweep taken to a billionth of a degree), at least one and at most 16,
//   each with handles 4/3 tan(piece / 4) of each radius.
// - A gradient's stop may carry an opacity (1 when absent). A radial gradient runs from its centre out to its radius
//   and holds its last stop beyond; a linear one holds its end stops beyond its ends.
// - A layer's transform scales everything the layer draws, strokes, clip and gradient included, by `scale` (x and y,
//   1 when absent) about the origin, turns it by `rotate` degrees (clockwise, y down), then moves it by `translate`.
//   The thinnest line applies before the scale. A layer whose scale is 0 on either axis draws nothing.
import * as z from '../../zod';
import { palette, type Ink } from './palette';

// Frame height is one, width is aspect, y increases downwards. Parts may enter from outside.
const point = z.tuple([z.number(), z.number()]);
const unit = z.number().check(z.gte(0), z.lte(1));
const positive = z.number().check(z.positive());
const colour = z.enum(Object.keys(palette) as Ink[]);
const ordered = (items: { at: number }[]) => items.every(({ at }, i) => !i || at > items[i - 1].at);

function animated<T extends z.ZodMiniType>(value: T) {
  return z.union([value, z.strictObject({
    easing: z.enum(['linear', 'smooth', 'hold']),
    frames: z.array(z.strictObject({ at: unit, value })).check(z.minLength(2), z.maxLength(128), z.refine(ordered)),
    phase: z.optional(z.string().check(z.maxLength(40))),
  })]);
}
const location = animated(point);
const fraction = animated(unit);
const degrees = animated(z.number().check(z.gte(-720), z.lte(720)));
const segment = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('line'), to: location }),
  z.strictObject({ kind: z.literal('quad'), control: location, to: location }),
  z.strictObject({ kind: z.literal('cubic'), first: location, second: location, to: location }),
  z.strictObject({ kind: z.literal('arc'), center: location, rx: positive, ry: positive, from: degrees, to: degrees }),
]);
const path = z.strictObject({
  kind: z.literal('path'), start: location, segments: z.array(segment).check(z.minLength(1), z.maxLength(512)), closed: z.boolean(),
});
const shape = z.discriminatedUnion('kind', [
  path,
  z.strictObject({ kind: z.literal('ellipse'), center: location, rx: positive, ry: positive }),
  z.strictObject({ kind: z.literal('line'), from: location, to: location }),
  z.strictObject({ kind: z.literal('rect'), from: location, to: location, radius: positive }),
]);
const stops = z.array(z.strictObject({ at: unit, colour, opacity: z.optional(unit) })).check(z.minLength(2), z.maxLength(128), z.refine(ordered));
const gradient = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('linear'), from: point, to: point, stops }),
  z.strictObject({ kind: z.literal('radial'), center: point, radius: positive, stops }),
]);
const factor = z.number().check(z.gte(0), z.lte(4));
const stroke = z.strictObject({
  colour, width: positive, round: z.boolean(), trim: z.optional(fraction),
});
const layer = z.strictObject({
  name: z.string().check(z.maxLength(80)),
  shapes: z.array(shape).check(z.minLength(1), z.maxLength(256)), opacity: z.optional(fraction),
  fill: z.optional(z.union([colour, gradient])), stroke: z.optional(stroke), clip: z.optional(path),
  transform: z.optional(z.strictObject({ translate: location, rotate: degrees, scale: z.optional(animated(z.tuple([factor, factor]))) })),
}).check(
  z.refine(l => !!l.stroke || (!!l.fill && l.shapes.every(s => s.kind !== 'line'))),
  // A trimmed stroke draws one shape, so no renderer must choose between trimming each shape and trimming them as one,
  // and that shape is a path or a line, whose start every renderer agrees on.
  z.refine(l => l.stroke?.trim === undefined || (l.shapes.length === 1 && (l.shapes[0].kind === 'path' || l.shapes[0].kind === 'line'))),
);
const window = z.strictObject({ from: unit, to: unit }).check(z.refine(w => w.from < w.to));
// Every phase a track names, wherever it sits in the scene.
function named(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const own = 'frames' in value && 'phase' in value && typeof value.phase === 'string' ? [value.phase] : [];
  return [...own, ...Object.values(value).flatMap(named)];
}
const scene = z.strictObject({
  version: z.literal(1), aspect: z.number().check(z.gte(0.25), z.lte(4)),
  duration: z.number().check(z.gte(0.1), z.lte(30)),
  segmentEnds: z.array(unit).check(z.minLength(1), z.maxLength(32), z.refine(a => a[a.length - 1] === 1 && a.every((v, i) => v > (i ? a[i - 1] : 0)))),
  phases: z.optional(z.record(z.string().check(z.maxLength(40)), window).check(z.refine(p => Object.keys(p).length <= 32))),
  layers: z.array(layer).check(z.minLength(1), z.maxLength(256), z.refine(a => new Set(a.map(l => l.name)).size === a.length)),
}).check(z.refine(s => named(s.layers).every(name => Object.prototype.hasOwnProperty.call(s.phases ?? {}, name))));

export type Scene = z.infer<typeof scene>;
export type Layer = z.infer<typeof layer>;
export type Shape = z.infer<typeof shape>;
export type Point = z.infer<typeof point>;
export type Location = z.infer<typeof location>;
export type Segment = z.infer<typeof segment>;
export type Fraction = z.infer<typeof fraction>;
export type Gradient = z.infer<typeof gradient>;
export type Phases = NonNullable<Scene['phases']>;

// The engine checks every registered scene once, when it loads, and its door sends only those (ios/engine/library.ts).
export function validateScene(input: unknown): input is Scene {
  return scene.safeParse(input).success;
}
