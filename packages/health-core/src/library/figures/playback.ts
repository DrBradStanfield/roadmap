export const figureLabel = 'Illustration';
// Released iPhone builds still read replayLabel from the engine answer.
export const replayLabel = 'Replay';
export const pauseLabel = 'Pause the animation';
export const restMs = 2000;

export type FigurePlayback =
  | { kind: 'ready' }
  | { kind: 'playing'; run: number; segment: number }
  | { kind: 'resting'; run: number }
  | { kind: 'paused'; run: number }
  | { kind: 'away'; run: number }
  | { kind: 'showing'; step: number; run: number };

export type PlaybackEvent =
  | { kind: 'appeared'; reduceMotion: boolean }
  | { kind: 'left' }
  | { kind: 'finished'; run: number; segment: number }
  | { kind: 'rested'; run: number }
  | { kind: 'pressed' }
  | { kind: 'tapped'; step: number; reduceMotion: boolean };

export function transition(state: FigurePlayback, event: PlaybackEvent, segments: number): FigurePlayback {
  const run = state.kind === 'ready' ? 1 : state.run;
  const start = (run: number): FigurePlayback => ({ kind: 'playing', run, segment: 0 });
  switch (event.kind) {
    case 'appeared':
      if (state.kind !== 'ready' && state.kind !== 'away') return state;
      return event.reduceMotion ? { kind: 'paused', run } : start(state.kind === 'ready' ? 1 : run + 1);
    case 'finished':
      if (state.kind !== 'playing' || event.run !== run || state.segment !== event.segment) return state;
      return event.segment + 1 < segments
        ? { kind: 'playing', run, segment: event.segment + 1 } : { kind: 'resting', run };
    case 'rested':
      return state.kind === 'resting' && event.run === run ? start(run + 1) : state;
    case 'left':
      return state.kind === 'playing' || state.kind === 'resting' ? { kind: 'away', run } : state;
    case 'pressed':
      if (state.kind === 'paused' || state.kind === 'showing') return start(run + 1);
      return state.kind === 'playing' || state.kind === 'resting' ? { kind: 'paused', run } : state;
    case 'tapped':
      if (state.kind === 'ready' || state.kind === 'away') return state;
      if (state.kind === 'showing' && state.step === event.step)
        return event.reduceMotion ? { kind: 'paused', run } : start(run + 1);
      return { kind: 'showing', step: event.step, run };
  }
}

export function progress(state: FigurePlayback, ends: readonly number[]): number {
  switch (state.kind) {
    case 'ready': return 0;
    case 'playing': return ends[state.segment - 1] ?? 0;
    case 'resting': case 'paused': case 'away': return 1;
    case 'showing': return ends[state.step] ?? 1;
  }
}

// Each step needs its own segment in a multi-segment drawing.
export function tiesSteps(segmentEnds: readonly number[], stepCount: number): boolean {
  return segmentEnds.length > 1 && segmentEnds.length === stepCount;
}

// Mark the segment being drawn or the step selected after playback.
export function markedStep(state: FigurePlayback) {
  return state.kind === 'playing' ? state.segment : state.kind === 'showing' ? state.step : undefined;
}
