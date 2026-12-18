import type { Point } from './scene';

type Cubic = { first: Point; second: Point; to: Point };

// An arc segment as cubics, the format's one rule (scene.ts): the sweep cut into the fewest equal pieces of at most
// 90 degrees (the sweep taken to a billionth of a degree), at least one and at most 16, each with handles 4/3 tan(piece / 4) of each radius. SceneCommands.swift follows it too.
export function arcCubics([cx, cy]: Point, rx: number, ry: number, from: number, to: number): { start: Point; cubics: Cubic[] } {
  const at = (a: number): Point => [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  // The sweep to a billionth of a degree first, so a quarter turn that subtraction leaves a hair over 90 stays one
  // piece; at most 16 pieces, four whole turns, the most validateScene allows.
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
