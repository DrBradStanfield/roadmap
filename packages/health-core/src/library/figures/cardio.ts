import { cardTiming, joint, limb, line, rect, smooth } from './author';
import type { Layer, Point, Scene } from './scene';

// Each leg starts at heel strike. The runner leaves the ground three
// frames before the other foot lands, so the resting frame is toe-off.
function stride(x: number, run: boolean, frame: number) {
  const step = (frame + (run ? 21 : 0)) % 24;
  const bounce = Math.cos(Math.PI * (step - 4) / 6);
  const y = run ? 0.355 + 0.017 * bounce : 0.338 + 0.011 * Math.cos(Math.PI * step / 6);
  const hip: Point = [x, y], shoulder = limb(hip, 0.155, run ? 16 : 2);

  const side = (t: number) => {
    const stance = run ? 9 : 12;
    const front = run ? 0.077 : 0.108, back = run ? -0.154 : -0.14;
    const swing = Math.max(0, (t - stance) / (24 - stance));
    const arc = Math.sin(Math.PI * swing);
    // Linear support, then carry the foot forward and extend for landing.
    const dx = t <= stance ? front + (back - front) * t / stance
      : back + (front - back) * swing ** 2 * (3 - 2 * swing)
        + (run ? 0.065 : 0.025) * arc * (2 * swing - 1);
    const roll = Math.max(0, Math.min(1, (t - stance + 3) / 3)) * (1 - swing);
    const pitch = (run ? 63 : 30) * roll - 14 * (Math.max(0, 1 - t / 2) + Math.max(0, (t - 21) / 3));
    const sole = limb([0, 0], 0.044, 90 + pitch);
    const clearance = arc * (run ? 0.095 : 0.021);
    const ankle: Point = [x + dx, 0.564 - clearance - Math.max(0, sole[1])];
    const toe: Point = [ankle[0] + sole[0], ankle[1] + sole[1]];

    // Solve the forward knee from the hip and ankle with fixed bone lengths.
    const dy = ankle[1] - y;
    const length = Math.hypot(dx, dy);
    const along = (length ** 2 + 0.121 ** 2 - 0.12 ** 2) / (2 * length);
    const bend = Math.sqrt(0.121 ** 2 - along ** 2);
    const knee: Point = [x + (along * dx + bend * dy) / length, y + (along * dy - bend * dx) / length];
    const angle = (run ? 207 : 198) + (run ? 58 : 36) * Math.cos(Math.PI * (t + (run ? 3 : 0)) / 12);
    const elbow = limb(shoulder, 0.094, angle);
    return { knee, ankle, toe, elbow, hand: limb(elbow, 0.084, angle - (run ? 92 : 36)) };
  };
  return { hip, shoulder, head: limb(shoulder, 0.085, run ? 15 : 4), near: side(step), far: side((step + 12) % 24) };
}

function person(run: boolean): Layer[] {
  const name = run ? 'runner' : 'walker', ink = run ? 'tab' : 'marker';
  const poses = Array.from({ length: run ? 49 : 25 }, (_, i) => stride(run ? 0.85 : 0.32, run, i));
  const track = (pick: (pose: typeof poses[number]) => Point) => joint(poses.map(pick), run ? 2 / 9 : 0, run ? 4 / 9 : 2 / 9);
  const hip = track(p => p.hip), shoulder = track(p => p.shoulder);
  const stroke = { colour: ink, round: true, width: 0.039 } as const;
  const side = (s: 'far' | 'near'): Layer[] => {
    const knee = track(p => p[s].knee), ankle = track(p => p[s].ankle), elbow = track(p => p[s].elbow);
    const opacity = s === 'far' ? 0.55 : 1;
    return [
      { name: name + s + '-leg', opacity, stroke, shapes: [line(hip, knee), line(knee, ankle), line(ankle, track(p => p[s].toe))] },
      { name: name + s + '-arm', opacity, stroke: { ...stroke, width: 0.03 },
        shapes: [line(shoulder, elbow), line(elbow, track(p => p[s].hand))] },
    ];
  };
  return [
    ...side('far'),
    { name, stroke: { ...stroke, width: 0.074 }, shapes: [line(shoulder, hip)] },
    { name: name + '-head', fill: ink, shapes: [{ kind: 'ellipse', center: track(p => p.head), rx: 0.045, ry: 0.05 }] },
    ...side('near'),
  ];
}

const block = rect([-0.054, 0], [0.054, 0.076]);
function credit(name: string, home: number, target: number, start: number): Layer {
  return { name, fill: name.startsWith('vigorous') ? 'tab' : 'marker', shapes: [block],
    opacity: smooth([start, 0], [start + 0.16, 1]),
    transform: { rotate: 0, translate: smooth<Point>([0.46, [home, 0.63]], [0.69, [target, 0.63]]) } };
}

// Four moderate minutes and three vigorous minutes span ten moderate units.
function weekly(run: boolean): Layer {
  const width = run ? 0.192 : 0.096;
  const start = run ? 0.496 : 0.08;
  const duration = run ? 0.04 : 0.025;
  return { name: run ? 'weekly-vigorous' : 'weekly-moderate', fill: run ? 'tab' : 'marker',
    shapes: Array.from({ length: run ? 3 : 4 }, (_, i) => {
      const x = start + i * (width + 0.008);
      const t = (run ? 0.88 : 0.78) + i * duration;
      return rect([x, 0.8], smooth<Point>([t, [x, 0.9]], [t + duration, [x + width, 0.9]]));
    }) };
}

export const weeklyCardio: Scene = {
  ...cardTiming,
  layers: [
    { name: 'ground', stroke: { colour: 'objectEdge', width: 0.006, round: true }, shapes: [line([0.08, 0.584], [1.11, 0.584])] },
    ...person(false), ...person(true),
    credit('moderate-0', 0.32, 0.36, 0), credit('moderate-1', 0.45, 0.49, 0.48),
    credit('vigorous-0', 0.85, 0.82, 2 / 9),
    { name: 'equals', fill: 'landmark', opacity: smooth([0.63, 0], [0.72, 1]),
      shapes: [rect([0.61, 0.643], [0.7, 0.659]), rect([0.61, 0.677], [0.7, 0.693])] },
    { name: 'week', fill: 'object', shapes: [rect([0.08, 0.8], [1.1, 0.9], 0.02)] },
    weekly(false), weekly(true),
    { name: 'goal', fill: 'landmark', shapes: [rect([1.087, 0.744], [1.113, 0.93])] },
  ],
};
