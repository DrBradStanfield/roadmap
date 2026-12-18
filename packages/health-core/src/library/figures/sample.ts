import type { Fraction, Location, Phases, Point } from './scene';

// Hold the first and last values outside the authored interval. A track on a phase runs on that phase's eased
// progress: smoothstep across its window, 0 before it and 1 after.
export function sample(track: Fraction, t: number, phases?: Phases): number;
export function sample(track: Location, t: number, phases?: Phases): Point;
export function sample(track: Fraction | Location, t: number, phases?: Phases): number | Point {
  if (typeof track === 'number' || Array.isArray(track)) return track;
  const { frames, easing, phase } = track;
  if (phase !== undefined) {
    if (!phases || !Object.prototype.hasOwnProperty.call(phases, phase)) throw new Error('No phase ' + phase);
    t = ease(t, phases[phase].from, phases[phase].to);
  }
  const i = frames.findIndex(f => f.at > t);
  if (i < 0) return frames[frames.length - 1].value;
  if (!i || easing === 'hold') return frames[Math.max(0, i - 1)].value;
  const a = frames[i - 1], b = frames[i];
  const x = (t - a.at) / (b.at - a.at);
  const f = easing === 'smooth' ? x * x * (3 - 2 * x) : x;
  const mix = (start: number, end: number) => start + (end - start) * f;
  if (typeof a.value === 'number' && typeof b.value === 'number') return mix(a.value, b.value);
  if (Array.isArray(a.value) && Array.isArray(b.value)) {
    return [mix(a.value[0], b.value[0]), mix(a.value[1], b.value[1])];
  }
  throw new Error('Mixed keyframe types');
}

/** Smoothstep of t across start...end: 0 before, 1 after (FrameSpace.ease on the iPhone). */
export function ease(t: number, start: number, end: number) {
  const x = Math.min(Math.max((t - start) / (end - start), 0), 1);
  return x * x * (3 - 2 * x);
}
