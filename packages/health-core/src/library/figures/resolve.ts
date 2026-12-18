import { arcCubics } from './arc';
import type { Ink } from './palette';
import { sample } from './sample';
import type { Layer, Location, Phases, Point, Segment, Shape } from './scene';

// A layer at one moment, everything sampled and every rule applied, in frame units: what a renderer paints, and what
// SceneDrawing.swift's resolver must give too (figure-command-cases.json). The web draws these as SVG (FigureStage).
export type Element = ['M', number, number] | ['L', number, number] | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number] | ['Z'];
export type Drawn =
  | { kind: 'path'; elements: Element[] }
  | { kind: 'ellipse'; center: Point; rx: number; ry: number }
  | { kind: 'line'; from: Point; to: Point }
  // A rect's corner, size and corner radius, clamped to half its shorter side.
  | { kind: 'rect'; origin: Point; size: Point; radius: number };
export type Command = {
  name: string;
  opacity: number;
  // The layer's transform as [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f.
  matrix?: [number, number, number, number, number, number];
  clip?: Element[];
  // A rect with no width or height is left out.
  shapes: Drawn[];
  fill?: Ink | { from: Point; to: Point; stops: { at: number; colour: Ink }[] };
  // Width in frame units, the thinnest line and the weight applied; no stroke while its trim is 0.
  stroke?: { colour: Ink; width: number; round: boolean };
  trim: number;
};

/** `floor` is the thinnest line in frame units; `weight` multiplies every stroke (Increase Contrast). */
export function resolve(layer: Layer, t: number, phases: Phases | undefined, floor: number, weight: number): Command {
  const at = (p: Location) => sample(p, t, phases);
  const elements = (start: Location, segments: Segment[], closed: boolean): Element[] => [
    ['M', ...at(start)],
    ...segments.flatMap((s): Element[] => {
      switch (s.kind) {
        case 'line': return [['L', ...at(s.to)]];
        case 'quad': return [['Q', ...at(s.control), ...at(s.to)]];
        case 'cubic': return [['C', ...at(s.first), ...at(s.second), ...at(s.to)]];
        case 'arc': {
          const { start: from, cubics } = arcCubics(at(s.center), s.rx, s.ry, sample(s.from, t, phases), sample(s.to, t, phases));
          return [['L', ...from], ...cubics.map((c): Element => ['C', ...c.first, ...c.second, ...c.to])];
        }
      }
    }),
    ...(closed ? [['Z'] as Element] : []),
  ];
  const drawn = (shape: Shape): Drawn[] => {
    switch (shape.kind) {
      case 'path': return [{ kind: 'path', elements: elements(shape.start, shape.segments, shape.closed) }];
      case 'ellipse': return [{ kind: 'ellipse', center: at(shape.center), rx: shape.rx, ry: shape.ry }];
      case 'line': return [{ kind: 'line', from: at(shape.from), to: at(shape.to) }];
      case 'rect': {
        const [x0, y0] = at(shape.from), [x1, y1] = at(shape.to);
        const width = Math.abs(x1 - x0), height = Math.abs(y1 - y0);
        if (!(width > 0 && height > 0)) return [];
        return [{ kind: 'rect', origin: [Math.min(x0, x1), Math.min(y0, y1)], size: [width, height],
          radius: Math.min(shape.radius, width / 2, height / 2) }];
      }
    }
  };
  const { transform, stroke, fill, clip } = layer;
  const trim = sample(stroke?.trim ?? 1, t, phases);
  const turn = transform && sample(transform.rotate, t, phases) * Math.PI / 180;
  const move = transform && at(transform.translate);
  return {
    name: layer.name,
    opacity: sample(layer.opacity ?? 1, t, phases),
    ...(turn !== undefined && move ? { matrix: [Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), move[0], move[1]] } : {}),
    ...(clip ? { clip: elements(clip.start, clip.segments, clip.closed) } : {}),
    shapes: layer.shapes.flatMap(drawn),
    ...(fill ? { fill: typeof fill === 'string' ? fill : { from: fill.from, to: fill.to, stops: fill.stops } } : {}),
    ...(stroke && trim > 0 ? { stroke: { colour: stroke.colour, width: Math.max(floor, stroke.width) * weight, round: stroke.round } } : {}),
    trim,
  };
}
