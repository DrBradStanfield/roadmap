import { across, appears, ellipse, fine, finePoint, smooth } from './author';
import type { Layer, Location, Point, Scene, Segment, Shape } from './scene';

const x = 0.62, top = 0.06, ground = 0.94, half = (top + ground) / 2;
const left = 1.04, right = left + 0.048;
const path = (start: Location, segments: Segment[], closed = true) => ({ kind: 'path', start, segments, closed } as const);
const lines = (points: Location[]): Segment[] => points.map(to => ({ kind: 'line', to }));
const polygon = (start: Location, ...rest: Location[]) => path(start, lines(rest));
const line = (from: Point, to: Location): Shape => ({ kind: 'line', from, to });

// FrameSpace's Catmull-Rom conversion, repeating the end points.
function curve(points: Point[]): Segment[] {
  return points.slice(1).map((to, i) => {
    const before = points[i - 1] ?? points[i], from = points[i], after = points[i + 2] ?? to;
    return {
      kind: 'cubic', to,
      first: finePoint([from[0] + (to[0] - before[0]) / 6, from[1] + (to[1] - before[1]) / 6]),
      second: finePoint([to[0] - (after[0] - from[0]) / 6, to[1] - (after[1] - from[1]) / 6]),
    };
  });
}
function band(a: Point[], b: Point[]) {
  const back = [...b].reverse();
  return path(a[0], [...curve(a), ...lines([back[0]]), ...curve(back)]);
}
const side = (sign: number, points: Point[]): Point[] => points.map(([dx, y]) => finePoint([x + sign * dx, y]));
const torso: Point[] = [[0.03, 0.212], [0.095, 0.226], [0.13, 0.26], [0.115, 0.34],
  [0.092, 0.42], [0.105, 0.50], [0.11, 0.56], [0, 0.59]];
const body: Shape[] = [
  ellipse([x, fine(top + 0.075)], 0.068, 0.075),
  polygon([fine(x - 0.026), 0.19], [fine(x + 0.026), 0.19], [fine(x + 0.026), 0.24], [fine(x - 0.026), 0.24]),
  band(side(1, torso), side(-1, torso)),
];
for (const sign of [-1, 1]) {
  body.push(
    band(side(sign, [[0.09, 0.27], [0.117, 0.32], [0.126, 0.40], [0.14, 0.53]]),
      side(sign, [[0.1, 0.24], [0.15, 0.29], [0.166, 0.40], [0.178, 0.53]])),
    ellipse([fine(x + sign * 0.159), 0.555], 0.022, 0.025),
    band(side(sign, [[0.008, 0.56], [0.012, 0.75], [0.018, 0.915]]),
      side(sign, [[0.108, 0.54], [0.09, 0.75], [0.066, 0.915]])),
    ellipse([fine(x + sign * 0.05), fine(ground - 0.015)], 0.042, 0.015),
  );
}
function waistEdge(offset: number): Point[] {
  return Array.from({ length: 25 }, (_, i) => {
    const a = Math.PI * i / 24;
    return finePoint([x + 0.098 * Math.cos(a), 0.42 + 0.012 * Math.sin(a) + offset]);
  });
}
const [start, ...edge] = waistEdge(-0.012);
// The upright tape rises from the ground to the halfway tick across this window of the play.
const phases = { rise: { from: 0.55, to: 0.9 } };
const tickGap = 0.022, tabClearance = 0.016;
const rise = (x: number, dy = 0) => across<Point>('rise', finePoint([x, ground + dy]), finePoint([x, half + dy]));
const rule = { colour: 'rule', width: 0.005, round: true } as const;

// Each tick appears once the tab clears it: the tab's rise is the rise phase's progress, so that is when.
const ticks: Layer[] = [];
for (let n = 1; ground - n * tickGap > half + tabClearance; n++) {
  const y = fine(ground - n * tickGap);
  ticks.push({
    name: 'tick-' + n, shapes: [line([left, y], [fine(left + (n % 5 ? 0.012 : 0.022)), y])],
    stroke: { colour: 'tick', width: 0.0028, round: false },
    opacity: appears(fine((ground - y + tabClearance) / (ground - half)), 0.8, 'rise'),
  });
}

export const waistHeight: Scene = {
  version: 1, aspect: 1.6, duration: 3.5, segmentEnds: [1], phases,
  layers: [
    { name: 'ground', shapes: [line([0.3, ground], [1.3, ground])], stroke: rule, opacity: 0.4 },
    { name: 'outline', shapes: body, stroke: { colour: 'edge', width: 0.008, round: false } },
    { name: 'body', shapes: body, fill: { kind: 'linear', from: [x - 0.25, 0], to: [x + 0.25, 0], stops: [
      { at: 0.2, colour: 'bodySide' }, { at: 0.4, colour: 'body' },
      { at: 0.6, colour: 'body' }, { at: 0.8, colour: 'bodySide' },
    ] } },
    { name: 'band', shapes: [polygon(start, ...edge, ...waistEdge(0.012).reverse())],
      opacity: smooth([0, 0], [0.15, 1], [phases.rise.from, 1], [phases.rise.to, 0.5]),
      fill: { kind: 'linear', from: [x - 0.1, 0], to: [x + 0.1, 0], stops: [
        { at: 0, colour: 'tapeDark' }, { at: 0.5, colour: 'tapeLight' }, { at: 1, colour: 'tapeDark' },
      ] } },
    { name: 'guide', shapes: [line([x, top], [0.95, top])], stroke: { ...rule, width: 0.003 },
      opacity: smooth([0.12, 0], [0.4, 0.5]) },
    { name: 'bracket', shapes: [path([0.955, top], lines([[0.98, top], [0.98, ground], [0.955, ground]]), false)],
      stroke: { ...rule, trim: smooth([0.12, 0], [0.4, 1]) } },
    // Drawn out by its trim, so it has no stroke at all until it has length.
    { name: 'half', shapes: [line([0.95, half], [1.108, half])], stroke: { ...rule, trim: smooth([0.4, 0], [0.52, 1]) } },
    { name: 'tape', shapes: [polygon(rise(left), rise(right), [right, ground], [left, ground])],
      fill: { kind: 'linear', from: [left, 0], to: [right, 0], stops: [
        { at: 0, colour: 'tapeDark' }, { at: 0.5, colour: 'tapeLight' }, { at: 1, colour: 'tape' },
      ] } },
    ...ticks,
    // The clip cuts the tab at the ground only. It overhangs the tape's sides, so no edge is anti-aliased twice.
    { name: 'tab', shapes: [polygon(rise(left), rise(right), rise(right, 0.012), rise(left, 0.012))],
      clip: polygon([left - 0.01, half], [right + 0.01, half], [right + 0.01, ground], [left - 0.01, ground]), fill: 'tab' },
  ],
};
