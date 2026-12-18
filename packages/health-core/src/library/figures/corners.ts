import type { Point } from './scene';

// A rounded rect with continuous corners, as Apple's Path(roundedRect:cornerRadius:) draws it, so the web draws the
// iPhone's shape. The radius is clamped to half the shorter side. Each corner is three cubics that reach 1.528665
// radii along each side; a side too short for that pulls its end of the corner in. Pinned to the iPhone's own path by
// figure-corner-cases.json (corners.test.ts, LibraryFigureTests).
export type Outline = { start: Point; segments: ({ kind: 'line'; to: Point } | { kind: 'cubic'; first: Point; second: Point; to: Point })[] };

const reach = 1.52866483, near = [0.96, 1.08849323], far = [0.82, 0.86840689];
const mix = ([a, b]: number[], f: number) => a + (b - a) * f;

export function roundedRect(from: Point, to: Point, radius: number): Outline | undefined {
  const [x0, x1] = [Math.min(from[0], to[0]), Math.max(from[0], to[0])];
  const [y0, y1] = [Math.min(from[1], to[1]), Math.max(from[1], to[1])];
  const halfW = (x1 - x0) / 2, halfH = (y1 - y0) / 2;
  if (!halfW || !halfH) return undefined;
  const r = Math.min(radius, halfW, halfH);
  // How far each side's end of a corner reaches, and its two handles, in radii.
  const along = (half: number) => {
    const f = Math.min(1, (half / r - 1) / (reach - 1));
    return [r * mix([1, reach], f), r * mix(near, f), r * mix(far, f)];
  };
  const [h, h1, h2] = along(halfW), [v, v1, v2] = along(halfH);
  const a = 0.074911 * r, b = 0.16906001 * r, c = 0.37282401 * r, d = 0.63149399 * r;
  // One corner from its vertical side to its horizontal one; (sx, sy) point from the corner into the rect.
  const corner = (cx: number, cy: number, sx: number, sy: number, vertical: boolean) => {
    const p = (dx: number, dy: number): Point => vertical ? [cx + sx * dx, cy + sy * dy] : [cx + sx * dy, cy + sy * dx];
    const [n, n1, n2, m, m1, m2] = vertical ? [v, v1, v2, h, h1, h2] : [h, h1, h2, v, v1, v2];
    return [
      { kind: 'line' as const, to: p(0, n) },
      { kind: 'cubic' as const, first: p(0, n1), second: p(0, n2), to: p(a, d) },
      { kind: 'cubic' as const, first: p(b, c), second: p(c, b), to: p(d, a) },
      { kind: 'cubic' as const, first: p(m2, 0), second: p(m1, 0), to: p(m, 0) },
    ];
  };
  return {
    start: [x1, y0 + halfH],
    segments: [
      ...corner(x1, y1, -1, -1, true), ...corner(x0, y1, 1, -1, false),
      ...corner(x0, y0, 1, 1, true), ...corner(x1, y0, -1, 1, false),
    ],
  };
}
