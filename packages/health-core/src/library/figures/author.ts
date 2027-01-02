import type { Location, Point, Segment, Shape } from './scene';


export const fine = (n: number) => Math.round(n * 1e6) / 1e6;
export const finePoint = ([x, y]: Point): Point => [fine(x), fine(y)];

/** Keyframe times are play or phase progress. */
export function smooth<T extends number | Point>(...pairs: [number, T][]) {
  return { easing: 'smooth' as const, frames: pairs.map(([at, value]) => ({ at, value })) };
}
export function across<T extends number | Point>(phase: string, start: T, end: T) {
  return { easing: 'linear' as const, phase, frames: [{ at: 0, value: start }, { at: 1, value: end }] };
}
/** `at` is progress on the play or, when given, the phase. */
export function appears(at: number, value = 1, phase?: string) {
  return { easing: 'hold' as const, ...(phase ? { phase } : {}), frames: [{ at: 0, value: 0 }, { at, value }] };
}

export const ellipse = (center: Point, rx: number, ry: number): Shape => ({ kind: 'ellipse', center, rx, ry });
export const between = (a: Point, b: Point, f: number): Point => finePoint([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f]);

export const degrees = (radians: number) => fine(radians * 180 / Math.PI);
export const path = (start: Location, segments: Segment[], closed = true) => ({ kind: 'path', start, segments, closed } as const);
export const lines = (points: Location[]): Segment[] => points.map(to => ({ kind: 'line', to }));
export const polygon = (start: Location, ...rest: Location[]) => path(start, lines(rest));

/** Catmull-Rom cubics repeating endpoints, matching the Swift drawings. */
export function curve(points: Point[]): Array<{ kind: 'cubic'; first: Point; second: Point; to: Point }> {
  return points.slice(1).map((to, i) => {
    const from = points[i];
    if (!from) throw new Error('Curve segment needs a start');
    const before = points[i - 1] ?? from, after = points[i + 2] ?? to;
    return {
      kind: 'cubic', to,
      first: finePoint([from[0] + (to[0] - before[0]) / 6, from[1] + (to[1] - before[1]) / 6]),
      second: finePoint([to[0] - (after[0] - from[0]) / 6, to[1] - (after[1] - from[1]) / 6]),
    };
  });
}
/** Give both edges top to bottom. */
export function band(a: Point[], b: Point[]) {
  const back = [...b].reverse();
  if (!a[0] || !back[0]) throw new Error('Band needs both edges');
  return path(a[0], [...curve(a), ...lines([back[0]]), ...curve(back)]);
}

export const cardTiming = { version: 1 as const, aspect: 1.2, duration: 9, segmentEnds: [2 / 9, 4 / 9, 7 / 9, 1] };
export const rect = (from: Location, to: Location, radius = 0.012): Shape => ({ kind: 'rect', from, to, radius });
export const line = (from: Location, to: Location): Shape => ({ kind: 'line', from, to });

export function joint(poses: Point[], from: number, to: number) {
  return { easing: 'linear' as const, frames: poses.map((p, i) =>
    ({ at: from + (to - from) * i / (poses.length - 1), value: finePoint(p) })) };
}

export function limb([x, y]: Point, length: number, angle: number): Point {
  const radians = angle * Math.PI / 180;
  return [x + length * Math.sin(radians), y - length * Math.cos(radians)];
}
