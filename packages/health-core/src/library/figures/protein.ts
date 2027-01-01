import { band, cardTiming, curve, ellipse, lines, path, rect, smooth } from './author';
import { route, travel } from './routes';
import type { Layer, Point, Scene } from './scene';

const edge = { colour: 'edge', width: 0.006, round: true } as const;
const gutSide = (x: number, sign: number): Point[] => Array.from({ length: 17 }, (_, i) =>
  [x + sign * (i % 2 ? 0.034 : 0), 0.1 + i * 0.05]);
type Strand = [Point, ...Point[]];
type AminoPoints = [Point, Point, Point, Point, Point, Point, Point];
const artery: Strand = [[0.34, 0.5], [0.6, 0.5], [0.735, 0.52], [0.79, 0.656], [0.933, 0.81]];
const vessel = path(artery[0], curve(artery), false);
const folded: AminoPoints = [[0.24, 0.38], [0.18, 0.34], [0.13, 0.39], [0.15, 0.46], [0.22, 0.48], [0.23, 0.55], [0.16, 0.58]];
const intact: Strand = [[0.928, 0.39], [0.973, 0.335], [1.026, 0.385], [1.074, 0.34]];
const chain: [Point, Point, Point, Point, Point] = [[1.085, 0.54], [1.035, 0.59], [0.985, 0.535], [0.927, 0.58], [0.916, 0.505]];
const loose: AminoPoints = [[0.27, 0.41], [0.2, 0.29], [0.126, 0.36], [0.13, 0.49], [0.24, 0.52], [0.22, 0.63], [0.13, 0.68]];
const blood: AminoPoints = [[0.813, 0.55], [0.784, 0.61], [0.753, 0.504], [0.691, 0.545], [0.655, 0.472], [0.569, 0.515], [0.467, 0.54]];
const fibre = (width: number): Strand => [
  [1 + width * 0.14, 0.13], [1 + width * 0.38, 0.215], [1 + width * 0.88, 0.37],
  [1 + width, 0.5], [1 + width * 0.88, 0.63], [1 + width * 0.38, 0.785], [1 + width * 0.14, 0.87],
];
const dot = ellipse([0, 0], 0.022, 0.022);

function protein(name: string, points: Strand, opacity: Layer['opacity']): Layer[] {
  const colour = name === 'food' || name === 'partial' ? 'tab' : 'landmark';
  return [
    { name: name + '-links', opacity, stroke: { colour: 'tab', round: true, width: 0.012 },
      shapes: [path(points[0], lines(points.slice(1)), false)] },
    { name, opacity, fill: colour, stroke: { ...edge, colour: 'tab' }, shapes: points.map(p => ellipse(p, 0.022, 0.022)) },
  ];
}

function amino(i: 0 | 1 | 2 | 3 | 4 | 5 | 6): Layer {
  const home = folded[i];
  const to: Point = i === 5 ? [0.891, 0.795] : i === 6 ? [0.817, 0.754] : chain[i];
  const via: Point = [0.38, 0.46 + i * 0.014];
  const turn: Point[] = i < 2 ? [[0.68, 0.5]] : [];
  const exit: Point[] = i < 5 ? [[0.84, blood[i][1]]] : [[0.733, 0.55], [0.78, 0.67]];
  return { name: 'amino-' + i, fill: 'marker', stroke: { ...edge, colour: 'tick', width: 0.005 }, shapes: [dot],
    transform: { rotate: 0, translate: travel(
      { from: 0.27, to: 0.43, at: route(home, loose[i]) },
      { from: 0.45 + i * 0.017, to: 0.71 + i * 0.01, at: route(loose[i], via, ...turn, blood[i]) },
      { from: 0.78 + i * 0.008, to: 0.88 + i * 0.019, at: route(blood[i], ...exit, to) },
    ) } };
}

export const muscleProtein: Scene = {
  ...cardTiming,
  layers: [
    { name: 'vessel', shapes: [vessel], stroke: { ...edge, width: 0.206, round: false } },
    { name: 'blood', shapes: [vessel], stroke: { colour: 'body', width: 0.19, round: false } },
    { name: 'blood-cells', fill: 'edge', shapes: [ellipse([0.46, 0.45], 0.036, 0.016),
      ellipse([0.525, 0.572], 0.033, 0.016), ellipse([0.742, 0.673], 0.016, 0.035)] },
    { name: 'gut', fill: 'bodySide', stroke: edge, shapes: [rect([0.04, 0.1], [0.35, 0.9], 0.045)] },
    { name: 'gut-folds', fill: 'body', stroke: edge, shapes: [band(gutSide(0.055, 1), gutSide(0.335, -1))] },
    { name: 'tendon', fill: 'object', stroke: { ...edge, colour: 'rule', width: 0.009 }, shapes: [rect([0.975, 0.047], [1.025, 0.953], 0.016)] },
    { name: 'tendon-light', fill: 'rule', opacity: 0.38, shapes: [rect([0.975, 0.047], [1.025, 0.953], 0.016)] },
    { name: 'muscle', fill: 'edge', stroke: { ...edge, colour: 'landmark' }, shapes: [band(fibre(-0.17), fibre(0.17))] },
    { name: 'stripes', stroke: { ...edge, colour: 'body', width: 0.008 }, opacity: 0.55,
      shapes: [-3, -2, -1, 0, 1, 2, 3].map(i => {
        const points = fibre(i * 0.046);
        return path(points[0], curve(points), false);
      }) },
    ...intact.map(([x, y], i): Layer => ({
      name: 'assembling-' + i, fill: 'marker', shapes: [dot],
      transform: { rotate: 0, translate: smooth<Point>([0.015, [x + (i < 2 ? -0.021 : 0.012), y + (i % 2 ? -0.038 : 0.043)]],
        [0.1 + i * 0.022, [x, y]]) },
      opacity: smooth([0.18, 1], [0.21, 0]),
    })),
    ...protein('intact', intact, smooth([0.05, 0], [0.1, 1])),
    ...protein('partial', [[0.133, 0.225], [0.19, 0.18], [0.25, 0.223]], 1),
    { name: 'split', fill: 'marker', shapes: [ellipse([0.24, 0.302], 0.022, 0.022), ellipse([0.157, 0.356], 0.022, 0.022)],
      opacity: smooth([0.65, 0], [0.78, 1]) },
    ...([[0.854, 0.488], [0.683, 0.517], [0.542, 0.472], [0.408, 0.532]] as Point[]).map((end, i): Layer => ({
      name: 'incoming-' + i, shapes: [dot], fill: 'marker', opacity: smooth([0.78 + i * 0.042, 0], [0.827 + i * 0.042, 1]),
      transform: { rotate: 0, translate: travel({ from: 0.78 + i * 0.042, to: 1,
        at: route([0.26, 0.427], [0.352, 0.49], end) }) },
    })),
    ...chain.map((p, i): Layer => ({ name: 'old-' + i, shapes: [dot], fill: 'marker',
      transform: { rotate: 0, translate: smooth<Point>([0.04, p], [0.215, [p[0], p[1] + (i < 3 ? -0.061 : 0.055)]]) },
      opacity: smooth([0.23, 1], [0.42, 0]) })),
    ...([0, 1, 2, 3, 4, 5, 6] satisfies [0, 1, 2, 3, 4, 5, 6]).map(amino),
    ...protein('food', folded, smooth([0.25, 1], [0.31, 0])),
    ...protein('old-chain', chain, smooth([0.02, 1], [0.08, 0])),
    ...chain.slice(0, -1).map((p, i): Layer => ({
      name: 'joining-' + i, stroke: { ...edge, colour: 'tab', width: 0.012 },
      shapes: [path(p, lines(chain.slice(i + 1, i + 2)), false)], opacity: smooth([0.898 + i * 0.019, 0], [0.917 + i * 0.019, 1]),
    })),
    { name: 'new-chain', fill: 'landmark', stroke: { ...edge, colour: 'tab' },
      shapes: chain.map(p => ellipse(p, 0.022, 0.022)), opacity: smooth([0.956, 0], [0.99, 1]) },
  ],
};
