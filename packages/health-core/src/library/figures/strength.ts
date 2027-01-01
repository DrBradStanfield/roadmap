import { cardTiming, ellipse, joint, limb, line, rect, smooth } from './author';
import { ease } from './sample';
import type { Layer, Point, Scene, Shape } from './scene';

const ankle: Point = [0.64, 0.885];
function rise(t: number) {
  const lean = ease(t, 0, 2 / 9), push = ease(t, 2 / 9, 4 / 9), stand = ease(t, 7 / 9, 1);
  const knee = limb(ankle, 0.21, (4 + 11 * push) * (1 - stand));
  const hip = limb(knee, 0.22, (-90 + 52 * push) * (1 - stand));
  const tilt = (5 + 44 * lean - 19 * push) * (1 - stand);
  const shoulder = limb(hip, 0.247, tilt);
  const elbow = limb(shoulder, 0.131, 168 + 26 * lean - 28 * stand);
  const hand = limb(elbow, 0.112, 79 - 22 * lean + 80 * stand);
  return { knee, hip, shoulder, elbow, hand, head: limb(shoulder, 0.117, tilt * 0.65 + 6) };
}

const poses = Array.from({ length: 91 }, (_, i) => rise(i / 90));
const track = (key: keyof ReturnType<typeof rise>) => joint(poses.map(p => p[key]), 0, 1);
const hip = track('hip'), knee = track('knee'), shoulder = track('shoulder'), elbow = track('elbow'), hand = track('hand');
const reveal = smooth([7 / 9, 0], [0.9, 1]);
const [seated] = poses;
if (!seated) throw new Error('Rise needs a seated pose');
const outline = { colour: 'objectEdge', width: 0.007, round: true } as const;
const body = { colour: 'landmark', width: 0.072, round: true } as const;
const chair = { colour: 'rule', width: 0.032, round: true } as const;
const weeks = [0, 1, 2, 3];
const active = smooth([0, 0], [0.18, 1]);
const date = (i: number, j: number): Point => [0.909 + j * 0.03, 0.226 + i * 0.038];

export const chairStand: Scene = {
  ...cardTiming,
  layers: [
    { name: 'floor', shapes: [line([0.085, 0.92], [1.105, 0.92])], stroke: outline },
    { name: 'chair', stroke: chair, shapes: [line([0.257, 0.365], [0.289, 0.904]), line([0.527, 0.76], [0.54, 0.904])] },
    { name: 'seat', fill: 'object', stroke: outline, shapes: [rect([0.25, 0.734], [0.565, 0.782]),
      rect([0.23, 0.341], [0.29, 0.604], 0.02)] },
    { name: 'seated', fill: 'object', opacity: reveal, shapes: [ellipse(seated.head, 0.048, 0.061)] },
    ...([
      [0.116, line(seated.shoulder, seated.hip)], [0.098, line(seated.hip, seated.knee)],
      [0.072, line(seated.knee, ankle)], [0.05, line(seated.shoulder, seated.head)],
      [0.051, line(seated.shoulder, seated.elbow), line(seated.elbow, seated.hand)],
    ] as [number, Shape, ...Shape[]][]).map(([width, ...shapes], i): Layer => ({ name: 'start-' + i, opacity: reveal,
      stroke: { ...body, colour: 'object', width }, shapes })),
    { name: 'foot', fill: 'landmark', shapes: [rect([0.603, 0.874], [0.748, 0.918], 0.022)] },
    { name: 'shin', stroke: body, shapes: [line(ankle, knee)] },
    { name: 'calf', stroke: { ...body, colour: 'marker' }, opacity: active, shapes: [line(ankle, knee)] },
    { name: 'far-arm', stroke: { ...body, width: 0.045 }, transform: { translate: [0.036, -0.012], rotate: 0 },
      shapes: [line(shoulder, elbow), line(elbow, hand)] },
    { name: 'torso', stroke: { ...body, width: 0.116 }, shapes: [line(hip, shoulder)] },
    { name: 'neck', stroke: { ...body, width: 0.05 }, shapes: [line(shoulder, track('head'))] },
    { name: 'head', fill: 'landmark', shapes: [{ kind: 'ellipse', center: track('head'), rx: 0.048, ry: 0.061 }] },
    { name: 'thigh', stroke: { ...body, width: 0.098 }, shapes: [line(knee, hip)] },
    { name: 'working-muscles', stroke: { ...body, width: 0.098, colour: 'marker' },
      shapes: [line(knee, hip), { kind: 'ellipse', center: hip, rx: 0.01, ry: 0.01 }], opacity: active },
    { name: 'arms', stroke: { ...body, width: 0.051, colour: 'edge' }, shapes: [line(shoulder, elbow), line(elbow, hand)] },
    { name: 'weight', fill: 'tab', opacity: smooth([4 / 9, 0], [0.53, 1]),
      transform: { translate: hand, rotate: 0 },
      shapes: [rect([-0.022, -0.012], [0.06, 0.012]), rect([-0.05, -0.04], [-0.022, 0.04]),
        rect([0.059, -0.04], [0.087, 0.04])] },
    { name: 'grip', fill: 'edge', transform: { translate: hand, rotate: 0 },
      shapes: [ellipse([0, 0], 0.018, 0.023), ellipse([0.037, -0.006], 0.015, 0.022)] },
    { name: 'calendar', stroke: outline, fill: 'groundBottom', shapes: [rect([0.895, 0.146], [1.104, 0.37])] },
    { name: 'binding', fill: 'landmark', shapes: [rect([0.895, 0.146], [1.104, 0.193]),
      ...[0.937, 1.06].map(x => rect([x, 0.125], [x + 0.018, 0.172]))] },
    { name: 'weeks', fill: 'objectEdge', shapes: weeks.flatMap(i =>
      Array.from({ length: 7 }, (_, j) => ellipse(date(i, j), 0.008, 0.008))) },
    ...weeks.map((i): Layer => ({ name: 'date-' + i, fill: 'marker', shapes: [1, 5].map(j => ellipse(date(i, j), 0.015, 0.015)),
      opacity: smooth([0.46 + i * 0.078, 0], [0.515 + i * 0.078, 1]) })),
  ],
};
