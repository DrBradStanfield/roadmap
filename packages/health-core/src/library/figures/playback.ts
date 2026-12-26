export const figureLabel = 'Illustration';
export const replayLabel = 'Replay';
export type FigurePlayback =
  | { kind: 'ready' }
  | { kind: 'playing'; run: number; segment: number }
  | { kind: 'settled'; run: number }
  | { kind: 'showing'; step: number; run: number };

export type PlaybackEvent =
  | { kind: 'appeared'; reduceMotion: boolean }
  | { kind: 'finished'; run: number; segment: number }
  | { kind: 'replay' }
  | { kind: 'tapped'; step: number };

export function transition(state: FigurePlayback, event: PlaybackEvent, segments: number): FigurePlayback {
  switch (state.kind) {
    case 'ready':
      if (event.kind !== 'appeared') return state;
      return event.reduceMotion
        ? { kind: 'settled', run: 1 } : { kind: 'playing', run: 1, segment: 0 };
    case 'playing': {
      const { run, segment } = state;
      if (event.kind === 'finished' && event.run === run && event.segment === segment) {
        return segment + 1 < segments
          ? { kind: 'playing', run, segment: segment + 1 } : { kind: 'settled', run };
      }
      return event.kind === 'tapped' ? { kind: 'showing', step: event.step, run } : state;
    }
    case 'settled':
    case 'showing':
      if (event.kind === 'replay') return { kind: 'playing', run: state.run + 1, segment: 0 };
      if (event.kind !== 'tapped') return state;
      return state.kind === 'showing' && state.step === event.step
        ? { kind: 'settled', run: state.run } : { kind: 'showing', step: event.step, run: state.run };
  }
}

export function progress(state: FigurePlayback, ends: readonly number[]): number {
  switch (state.kind) {
    case 'ready': return 0;
    case 'playing': return ends[state.segment - 1] ?? 0;
    case 'settled': return 1;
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

export function canReplay(state: FigurePlayback, reduceMotion: boolean) {
  return !reduceMotion && (state.kind === 'settled' || state.kind === 'showing');
}
