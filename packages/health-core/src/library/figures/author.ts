import type { Location, Point, Segment, Shape } from './scene';

// The helpers the scenes are written with. None of them is part of the format.

/** A number to a millionth, so long floats from authoring maths do not reach the answer. */
export const fine = (n: number) => Math.round(n * 1e6) / 1e6;
export const finePoint = ([x, y]: Point): Point => [fine(x), fine(y)];

/** A track eased smoothly between each pair of keyframes, the play's progress or a phase's. */
export function smooth<T extends number | Point>(...pairs: [number, T][]) {
  return { easing: 'smooth' as const, frames: pairs.map(([at, value]) => ({ at, value })) };
}
/** A track running straight across a phase: `start` before it, `end` after, eased as the phase is. */
export function across<T extends number | Point>(phase: string, start: T, end: T) {
  return { easing: 'linear' as const, phase, frames: [{ at: 0, value: start }, { at: 1, value: end }] };
}
/** Hidden until `at` (on the play, or on a phase when given), then `value`: how a part appears. */
export function appears(at: number, value = 1, phase?: string) {
  return { easing: 'hold' as const, ...(phase ? { phase } : {}), frames: [{ at: 0, value: 0 }, { at, value }] };
}

export const ellipse = (center: Point, rx: number, ry: number): Shape => ({ kind: 'ellipse', center, rx, ry });
export const between = (a: Point, b: Point, f: number): Point => finePoint([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);

export const degrees = (radians: number) => fine(radians * 180 / Math.PI);
export const path = (start: Location, segments: Segment[], closed = true) => ({ kind: 'path', start, segments, closed } as const);
export const lines = (points: Location[]): Segment[] => points.map(to => ({ kind: 'line', to }));
export const polygon = (start: Location, ...rest: Location[]) => path(start, lines(rest));

/** A smooth curve through `points`, Catmull-Rom as cubics, repeating the end points (the Swift drawings' rule). */
export function curve(points: Point[]): Segment[] {
  return points.slice(1).map((to, i) => {
    const before = points[i - 1] ?? points[i], from = points[i], after = points[i + 2] ?? to;
    return {
      kind: 'cubic', to,
      first: finePoint([from[0] + (to[0] - before[0]) / 6, from[1] + (to[1] - before[1]) / 6]),
      second: finePoint([to[0] - (after[0] - from[0]) / 6, to[1] - (after[1] - from[1]) / 6]),
    };
  });
}
/** The closed shape between two smooth edges, each given top to bottom. */
export function band(a: Point[], b: Point[]) {
  const back = [...b].reverse();
  return path(a[0], [...curve(a), ...lines([back[0]]), ...curve(back)]);
}
