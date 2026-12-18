import { z } from 'zod';
import { palette, type Ink } from './palette';

// Frame height is one, width is aspect, y increases downwards. Parts may enter from outside.
const point = z.tuple([z.number(), z.number()]);
const unit = z.number().min(0).max(1);
const positive = z.number().positive();
const colour = z.enum(Object.keys(palette) as Ink[]);
const ordered = (items: { at: number }[]) => items.every(({ at }, i) => !i || at > items[i - 1].at);

function animated<T extends z.ZodType>(value: T) {
  return z.union([value, z.strictObject({
    easing: z.enum(['linear', 'smooth', 'hold']),
    frames: z.array(z.strictObject({ at: unit, value })).min(2).refine(ordered),
  })]);
}
const location = animated(point);
const fraction = animated(unit);
const segment = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('line'), to: location }),
  z.strictObject({ kind: z.literal('quad'), control: location, to: location }),
  z.strictObject({ kind: z.literal('cubic'), first: location, second: location, to: location }),
]);
const path = z.strictObject({
  kind: z.literal('path'), start: location, segments: z.array(segment).min(1), closed: z.boolean(),
});
const shape = z.discriminatedUnion('kind', [
  path,
  z.strictObject({ kind: z.literal('ellipse'), center: location, rx: animated(positive), ry: animated(positive) }),
  z.strictObject({ kind: z.literal('line'), from: location, to: location }),
]);
const gradient = z.strictObject({
  from: point, to: point, stops: z.array(z.strictObject({ at: unit, colour })).min(2).refine(ordered),
});
const stroke = z.strictObject({
  colour, width: positive, round: z.boolean(), trim: fraction.optional(),
});
const layer = z.strictObject({
  name: z.string().regex(/^[a-z][a-zA-Z0-9-]*$/),
  shapes: z.array(shape).min(1), opacity: fraction.optional(),
  fill: z.union([colour, gradient]).optional(), stroke: stroke.optional(), clip: path.optional(),
}).refine(l => !!l.stroke || (!!l.fill && l.shapes.every(s => s.kind !== 'line')));
const scene = z.strictObject({
  version: z.literal(1), aspect: positive, duration: positive,
  segmentEnds: z.array(unit).min(1).refine(a => a[a.length - 1] === 1 && a.every((v, i) => v > (i ? a[i - 1] : 0))),
  accessibilityLabel: z.string().trim().min(1).regex(/^[^<>]+$/),
  layers: z.array(layer).min(1).refine(a => new Set(a.map(l => l.name)).size === a.length),
});

export type Scene = z.infer<typeof scene>;
export type Layer = z.infer<typeof layer>;
export type Shape = z.infer<typeof shape>;
export type Point = z.infer<typeof point>;
export type Location = z.infer<typeof location>;
export type Segment = z.infer<typeof segment>;
export type Fraction = z.infer<typeof fraction>;

export function validateScene(input: unknown): input is Scene {
  return scene.safeParse(input).success;
}
