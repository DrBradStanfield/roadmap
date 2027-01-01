import { between, curve, fine } from './author';
import { ease } from './sample';
import type { Point } from './scene';

type Route = (u: number) => Point;
// Cube the integer step before division. Engine-specific pow rounding can flip a six-place coordinate.
const cubicWeight = (step: number) => step * step * step / (12 * 12 * 12);

export function route(...points: [Point, ...Point[], Point]): Route {
  const steps: { from: Point; to: Point; start: number; end: number }[] = [];
  let from = points[0], last = from, length = 0;
  for (const { first: a, second: b, to } of curve(points)) {
    for (let k = 1; k <= 12; k++) {
      const t = k / 12, m = 1 - t;
      const at = (i: 0 | 1) => cubicWeight(12 - k) * from[i] + 3 * m * m * t * a[i] + 3 * m * t * t * b[i] + cubicWeight(k) * to[i];
      const dot: Point = [at(0), at(1)];
      const end = length + Math.hypot(dot[0] - last[0], dot[1] - last[1]);
      steps.push({ from: last, to: dot, start: length, end });
      last = dot;
      length = end;
    }
    from = to;
  }
  return u => {
    const want = u * length;
    const step = steps.reduce((found, next) => next.start < want && next.end >= want ? next : found);
    return between(step.from, step.to, (want - step.start) / (step.end - step.start));
  };
}

export type Leg = { from: number; to: number; at: Route; frames?: number };
export function travel(...legs: Leg[]) {
  const frames = legs.flatMap(({ from, to, at, frames: n = 16 }) => Array.from({ length: n + 1 }, (_, k) =>
    ({ at: fine(from + (to - from) * k / n), value: at(ease(k / n, 0, 1)) })));
  const increasing = frames.filter((frame, i) => {
    const previous = frames[i - 1];
    return !previous || frame.at > previous.at;
  });
  return { easing: 'linear', frames: increasing } satisfies { easing: 'linear'; frames: typeof frames };
}
