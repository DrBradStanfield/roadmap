import type { Point } from './scene';

type Cubic = { first: Point; second: Point; to: Point };

// Match SceneCommands.swift. Use the fewest equal pieces of at most 90° (1 to 16).
// Each handle is 4/3 tan(piece / 4) of its radius.
export function arcCubics([cx, cy]: Point, rx: number, ry: number, from: number, to: number): { start: Point; cubics: Cubic[] } {
  const at = (a: number): Point => [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  // Round to 1e-9 deg so floating-point noise on a 90-degree turn stays one piece.
  const sweep = Math.round(Math.abs(to - from) * 1e9) / 1e9;
  const pieces = Math.max(1, Math.min(16, Math.ceil(sweep / 90)));
  const step = (to - from) / pieces * Math.PI / 180, handle = 4 / 3 * Math.tan(step / 4);
  const cubics = Array.from({ length: pieces }, (_, i) => {
    const a = from * Math.PI / 180 + i * step, b = a + step;
    const [ax, ay] = at(a), [bx, by] = at(b);
    return {
      first: [ax - handle * rx * Math.sin(a), ay + handle * ry * Math.cos(a)] as Point,
      second: [bx + handle * rx * Math.sin(b), by - handle * ry * Math.cos(b)] as Point,
      to: [bx, by] as Point,
    };
  });
  return { start: at(from * Math.PI / 180), cubics };
}
