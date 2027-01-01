// On iPhone, an unknown field, kind, easing or version hides the whole scene. Its words stay.
// Once a reader ships, keep existing scenes readable by it. New features need the next version.
import * as z from '../../zod';
import { palette, type Ink } from './palette';

// Frame height is 1, width is aspect, y increases downwards. Coordinates may lie outside the frame.
const point = z.tuple([z.number(), z.number()]);
const unit = z.number().check(z.gte(0), z.lte(1));
const positive = z.number().check(z.positive());
const colour = z.enum(Object.keys(palette) as Ink[]);
function increasing<T>(items: T[], value: (item: T) => number, previous?: number) {
  for (const item of items) {
    const current = value(item);
    if (previous !== undefined && !(current > previous)) return false;
    previous = current;
  }
  return true;
}
const ordered = (items: { at: number }[]) => increasing(items, item => item.at);

function animated<T extends z.ZodMiniType>(value: T) {
  return z.union([value, z.strictObject({
    easing: z.enum(['linear', 'smooth', 'hold']),
    frames: z.array(z.strictObject({ at: unit, value })).check(z.minLength(2), z.maxLength(128), z.refine(ordered)),
    // A named phase uses smoothstep progress across its window in place of the play's progress.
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
  // Draw a straight line to the arc start. Angles are parametric degrees, clockwise with y down.
  // Use the same cubic approximation as arc.ts on every renderer.
  z.strictObject({ kind: z.literal('arc'), center: location, rx: positive, ry: positive, from: degrees, to: degrees }),
]);
const path = z.strictObject({
  kind: z.literal('path'), start: location, segments: z.array(segment).check(z.minLength(1), z.maxLength(512)), closed: z.boolean(),
});
const shape = z.discriminatedUnion('kind', [
  path,
  z.strictObject({ kind: z.literal('ellipse'), center: location, rx: positive, ry: positive }),
  z.strictObject({ kind: z.literal('line'), from: location, to: location }),
  // Opposite corners. Clamp the circular radius to half the shorter side. Zero width or height draws nothing.
  z.strictObject({ kind: z.literal('rect'), from: location, to: location, radius: positive }),
]);
// Stop opacity defaults to 1. Hold the end stops beyond a linear gradient and the last stop beyond a radial one.
const stops = z.array(z.strictObject({ at: unit, colour, opacity: z.optional(unit) })).check(z.minLength(2), z.maxLength(128), z.refine(ordered));
const gradient = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('linear'), from: point, to: point, stops }),
  z.strictObject({ kind: z.literal('radial'), center: point, radius: positive, stops }),
]);
const factor = z.number().check(z.gte(0), z.lte(4));
// Round means round caps and joins. Otherwise use butt caps and miter joins at the palette's miter limit.
// Trim draws a fraction from the start. Renderers disagree on where rects and ellipses start.
const stroke = z.strictObject({
  colour, width: positive, round: z.boolean(), trim: z.optional(fraction),
});
// Paint layers in order. Fill then stroke each shape before the next.
// Clip only this layer and apply opacity to the group so overlaps do not darken.
const layer = z.strictObject({
  name: z.string().check(z.maxLength(80)),
  shapes: z.array(shape).check(z.minLength(1), z.maxLength(256)), opacity: z.optional(fraction),
  fill: z.optional(z.union([colour, gradient])), stroke: z.optional(stroke), clip: z.optional(path),
  // Scale about the origin (default 1 per axis), rotate clockwise in degrees, then translate.
  // Scale strokes, clip and gradient too. Apply minimum width first. Zero scale on either axis draws nothing.
  transform: z.optional(z.strictObject({ translate: location, rotate: degrees, scale: z.optional(animated(z.tuple([factor, factor]))) })),
}).check(
  z.refine(l => !!l.stroke || (!!l.fill && l.shapes.every(s => s.kind !== 'line'))),
  z.refine(l => l.stroke?.trim === undefined || (l.shapes.length === 1 && l.shapes.some(s => s.kind === 'path' || s.kind === 'line'))),
);
const phase = z.strictObject({ from: unit, to: unit }).check(z.refine(w => w.from < w.to));
function named(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  const own = 'frames' in value && 'phase' in value && typeof value.phase === 'string' ? [value.phase] : [];
  return [...own, ...Object.values(value).flatMap(named)];
}
const scene = z.strictObject({
  version: z.literal(1), aspect: z.number().check(z.gte(0.25), z.lte(4)),
  duration: z.number().check(z.gte(0.1), z.lte(30)),
  segmentEnds: z.array(unit).check(z.minLength(1), z.maxLength(32), z.refine(a => a[a.length - 1] === 1 && increasing(a, v => v, 0))),
  phases: z.optional(z.record(z.string().check(z.maxLength(40)), phase).check(z.refine(p => Object.keys(p).length <= 32))),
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

export function validateScene(input: unknown): input is Scene {
  return scene.safeParse(input).success;
}
