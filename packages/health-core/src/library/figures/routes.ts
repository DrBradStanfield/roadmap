import { curve, fine, finePoint } from './author';
import { ease } from './sample';
import type { Point } from './scene';

type Route = (u: number) => Point;
/** Even speed along a smooth line through the points. */
export function route(...points: Point[]): Route {
  const dots: Point[] = [points[0]], lengths = [0];
  let from = points[0];
  for (const c of curve(points)) {
    if (c.kind !== 'cubic') continue;
    const [a, b, to] = [c.first, c.second, c.to] as Point[];
    for (let k = 1; k <= 12; k++) {
      const t = k / 12, m = 1 - t;
      const at = (i: 0 | 1) => m ** 3 * from[i] + 3 * m * m * t * a[i] + 3 * m * t * t * b[i] + t ** 3 * to[i];
      const dot: Point = [at(0), at(1)], last = dots[dots.length - 1];
      lengths.push(lengths[lengths.length - 1] + Math.hypot(dot[0] - last[0], dot[1] - last[1]));
      dots.push(dot);
    }
    from = to;
  }
  return u => {
    const want = u * lengths[lengths.length - 1], i = Math.max(1, lengths.findIndex(l => l >= want));
    const f = (want - lengths[i - 1]) / (lengths[i] - lengths[i - 1]);
    return finePoint([dots[i - 1][0] + (dots[i][0] - dots[i - 1][0]) * f, dots[i - 1][1] + (dots[i][1] - dots[i - 1][1]) * f]);
  };
}

export type Leg = { from: number; to: number; at: Route; frames?: number };
/** Moves along each leg in turn and rests between them. */
export function travel(...legs: Leg[]) {
  const frames = legs.flatMap(({ from, to, at, frames: n = 16 }) => Array.from({ length: n + 1 }, (_, k) =>
    ({ at: fine(from + (to - from) * k / n), value: at(ease(k / n, 0, 1)) })));
  return { easing: 'linear' as const, frames: frames.filter((f, i) => !i || f.at > frames[i - 1].at) };
}
