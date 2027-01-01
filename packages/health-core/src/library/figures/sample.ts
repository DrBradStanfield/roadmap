import type { Fraction, Location, Phases, Point } from './scene';

export function sample(track: Fraction, t: number, phases?: Phases): number;
export function sample(track: Location, t: number, phases?: Phases): Point;
export function sample(track: Fraction | Location, t: number, phases?: Phases): number | Point {
  if (typeof track === 'number' || Array.isArray(track)) return track;
  const { frames, easing, phase } = track;
  if (phase !== undefined) {
    if (!phases || !Object.prototype.hasOwnProperty.call(phases, phase)) throw new Error('No phase ' + phase);
    const range = phases[phase];
    if (!range) throw new Error('Expected a phase range');
    t = ease(t, range.from, range.to);
  }
  const i = frames.findIndex(f => f.at > t);
  const a = frames[i < 0 ? frames.length - 1 : Math.max(0, i - 1)];
  if (!a) throw new Error('Animation needs a keyframe');
  if (i <= 0 || easing === 'hold') return a.value;
  const b = frames[i];
  if (!b) throw new Error('Expected the next keyframe');
  const x = (t - a.at) / (b.at - a.at);
  const f = easing === 'smooth' ? x * x * (3 - 2 * x) : x;
  const mix = (start: number, end: number) => start + (end - start) * f;
  if (typeof a.value === 'number' && typeof b.value === 'number') return mix(a.value, b.value);
  if (Array.isArray(a.value) && Array.isArray(b.value)) {
    return [mix(a.value[0], b.value[0]), mix(a.value[1], b.value[1])];
  }
  throw new Error('Mixed keyframe types');
}

export function ease(t: number, start: number, end: number) {
  const x = Math.min(Math.max((t - start) / (end - start), 0), 1);
  return x * x * (3 - 2 * x);
}
