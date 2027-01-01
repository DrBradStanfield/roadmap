import { cardTiming, curve, ellipse, path, rect, smooth } from './author';
import { route, travel } from './routes';
import type { Layer, Point, Scene } from './scene';

const edge = { colour: 'edge', width: 0.006, round: true } as const;
const outline: [Point, ...Point[]] = [
  [0.045, 0.305], [0.18, 0.285], [0.39, 0.32], [0.47, 0.195], [0.59, 0.12], [0.68, 0.15],
  [0.79, 0.095], [0.9, 0.14], [1.01, 0.125], [1.12, 0.22], [1.11, 0.34], [1.165, 0.45],
  [1.13, 0.56], [1.15, 0.69], [1.07, 0.84], [0.95, 0.875], [0.84, 0.85], [0.72, 0.9],
  [0.61, 0.86], [0.5, 0.86], [0.39, 0.75], [0.38, 0.555], [0.19, 0.502], [0.045, 0.525],
];
const cutaway = path(outline[0], curve(outline));
const strand: Point[] = [[-0.094, 0], [-0.048, -0.022], [0, 0], [0.048, 0.022], [0.094, 0]];
const strands = [-1, 0, 1].map(j => {
  const points: Point[] = strand.map(([x, y]) => [x + 0.094, y + j * 0.018]);
  return { points, segments: curve(points) };
});
const move = (offset?: Point, start = 0.5) => travel({ from: 0, to: 2 / 9, at: route([0.066, 0.4], [0.216, 0.416]) },
  { from: 2 / 9, to: 4 / 9, at: route([0.216, 0.416], [0.356, 0.44], [0.526, 0.415]) },
  ...offset ? [{ from: start, to: start + 0.115, at: route([0.526, 0.415], [0.526 + offset[0], 0.415 + offset[1]]) }] : []);
const pieces = [
  { name: 'fiber-0', start: 0, end: 2, translate: move() },
  { name: 'middle', start: 2, end: 3, translate: move([0.023, -0.051], 0.625) },
  { name: 'tip', start: 3, end: 4, translate: move([0.055, 0.012]) },
];
const bacteria: [Point, Point, number][] = [
  [[0.56, 0.26], [0.022, 0.046], 145],
  [[0.81, 0.31], [-0.038, 0.021], -43],
  [[0.97, 0.435], [0, 0], 65],
  [[0.69, 0.535], [-0.018, -0.024], 14],
  [[0.49, 0.55], [0.01, -0.011], 112],
];
const rod = path([-0.055, 0], [{ kind: 'quad', control: [0, 0.043], to: [0.055, 0] }], false);
const cellX = (i: number) => 0.47 + i * 0.095;
const cells = Array.from({ length: 7 }, (_, i) => cellX(i));
const products: Point[] = [[0.566, 0.476], [0.67, 0.459], [0.798, 0.507], [0.851, 0.41]];

export const colonFiber: Scene = {
  ...cardTiming,
  layers: [
    { name: 'colon', shapes: [cutaway], fill: 'body', stroke: { ...edge, width: 0.046 } },
    { name: 'wall', shapes: [cutaway], stroke: { ...edge, colour: 'bodySide', width: 0.034 } },
    ...cells.flatMap((x, i): Layer[] => {
      const cell = rect([x - 0.045, 0.65], [x + 0.045, 0.808], 0.031);
      return [
        { name: 'lining-' + i, shapes: [cell], fill: 'bodySide', stroke: edge },
        { name: 'nucleus-' + i, shapes: [ellipse([x, 0.765], 0.021, 0.026)], fill: 'edge' },
        ...i > 0 && i < 5 ? [{ name: 'fuel-' + i, shapes: [cell], fill: 'tapeLight' as const,
          opacity: smooth([0.86 + i * 0.018, 0], [0.92 + i * 0.018, 0.45]) }] : [],
      ];
    }),
    ...bacteria.flatMap(([translate, [dx, dy], rotate], i): Layer[] => {
      const transform = { translate: smooth<Point>([4 / 9, translate], [0.62, [translate[0] + dx, translate[1] + dy]]), rotate };
      return [
        { name: 'bacterium-' + i, shapes: [rod], stroke: { ...edge, colour: 'landmark', width: 0.062 }, transform },
        { name: 'spots-' + i, fill: 'body', transform,
          shapes: [-1, 0, 1].map(j => ellipse([j * 0.035, j ? 0.012 : 0.022], 0.007, 0.007)) },
      ];
    }),
    ...pieces.map(({ name, start, end, translate }): Layer => ({
      name, stroke: { ...edge, colour: 'marker', width: 0.012 },
      shapes: strands.map(({ points, segments }) => {
        const point = points[start];
        if (!point) throw new Error('Strand needs a starting point');
        return path(point, segments.slice(start, end), false);
      }),
      transform: { translate, rotate: 0 },
    })),
    ...products.map((p, i): Layer => ({
      name: 'butyrate-' + i, fill: 'tab', shapes: [ellipse([0, 0], 0.017, 0.017)],
      opacity: smooth([0.49 + i * 0.057, 0], [0.57 + i * 0.057, 1]),
      transform: { rotate: 0, translate: travel({ from: 0.78 + i * 0.02, to: 0.92 + i * 0.02,
        at: route(p, [cellX(i + 1), 0.698]) }) },
    })),
  ],
};
