export const replayLabel = 'Replay';
export type FigurePlayback =
  | { kind: 'ready' }
  | { kind: 'playing'; run: number; segment: number; progress?: number }
  | { kind: 'settled'; run: number }
  | { kind: 'showing'; step: number; run: number };

export type PlaybackEvent =
  | { kind: 'appeared'; reduceMotion: boolean }
  | { kind: 'finished'; run: number; segment: number; segments: number }
  | { kind: 'replay' }
  | { kind: 'tapped'; step: number }
  | { kind: 'frame'; run: number; delta: number; ends: readonly number[] }
  | { kind: 'reduceMotion' };

export function transition(state: FigurePlayback, event: PlaybackEvent): FigurePlayback {
  switch (state.kind) {
    case 'ready':
      if (event.kind !== 'appeared' && event.kind !== 'reduceMotion') return state;
      return event.kind === 'reduceMotion' || event.reduceMotion
        ? { kind: 'settled', run: 1 } : { kind: 'playing', run: 1, segment: 0 };
    case 'playing': {
      const { run, segment } = state;
      if (event.kind === 'reduceMotion') return { kind: 'settled', run };
      if (event.kind === 'finished' && event.run === run && event.segment === segment) {
        return segment + 1 < event.segments
          ? { kind: 'playing', run, segment: segment + 1 } : { kind: 'settled', run };
      }
      if (event.kind !== 'frame' || event.run !== run) return state;
      const next = progress(state, event.ends) + event.delta;
      let current: FigurePlayback = state;
      while (current.kind === 'playing' && next >= event.ends[current.segment]) {
        current = transition(current, { kind: 'finished', run, segment: current.segment, segments: event.ends.length });
      }
      return current.kind === 'playing' ? { ...current, progress: next } : current;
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
    case 'playing': return state.progress ?? ends[state.segment - 1] ?? 0;
    case 'settled': return 1;
    case 'showing': return ends[state.step] ?? 1;
  }
}

export function markedStep(state: FigurePlayback) {
  return state.kind === 'playing' ? state.segment : state.kind === 'showing' ? state.step : undefined;
}

export function canReplay(state: FigurePlayback) {
  return state.kind === 'settled' || state.kind === 'showing';
}
