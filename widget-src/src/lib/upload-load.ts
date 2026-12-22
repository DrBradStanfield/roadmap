export interface Shell<Opener> {
  opener: Opener;
}

export type UploadLoad<Code, Opener> =
  | { kind: 'idle' }
  // failures counts prior attempts. shell is the frame shown until the window loads.
  // pressed keeps failure reporting on after close. Leaving the page clears it.
  | { kind: 'loading'; failures: number; shell: Shell<Opener> | null; pressed: boolean }
  | { kind: 'failed'; failures: number; shell: Shell<Opener> | null }
  | { kind: 'ready'; code: Code };

export type UploadLoadEvent<Code, Opener> =
  | { type: 'intent' }
  | { type: 'press'; opener: Opener }
  | { type: 'close' } // the shell's Cancel, Escape or ×
  | { type: 'leave' } // the page unmounting
  | { type: 'loaded'; code: Code }
  | { type: 'failed'; error: unknown };

export type UploadLoadEffect<Opener> =
  | { type: 'load'; attempt: number }
  | { type: 'open'; opener: Opener }
  // One Sentry report and one event per failed load a press asked for.
  | { type: 'report'; error: unknown };

type Step<Code, Opener> = { state: UploadLoad<Code, Opener>; effects: UploadLoadEffect<Opener>[] };

export function transition<Code, Opener>(state: UploadLoad<Code, Opener>, event: UploadLoadEvent<Code, Opener>): Step<Code, Opener> {
  const same = { state, effects: [] };
  const load = (failures: number, shell: Shell<Opener> | null): Step<Code, Opener> =>
    ({ state: { kind: 'loading', failures, shell, pressed: !!shell }, effects: [{ type: 'load', attempt: failures }] });
  switch (state.kind) {
    case 'idle':
      if (event.type === 'intent') return load(0, null);
      if (event.type === 'press') return load(0, { opener: event.opener });
      return same;
    case 'loading': {
      const { shell, failures, pressed } = state;
      if (event.type === 'press') return { state: { ...state, shell: { opener: event.opener }, pressed: true }, effects: [] };
      if (event.type === 'close') return shell ? { state: { ...state, shell: null }, effects: [] } : same;
      if (event.type === 'leave') return shell || pressed ? { state: { ...state, shell: null, pressed: false }, effects: [] } : same;
      if (event.type === 'failed') return { state: { kind: 'failed', failures: failures + 1, shell }, effects: pressed ? [{ type: 'report', error: event.error }] : [] };
      if (event.type === 'loaded') return { state: { kind: 'ready', code: event.code }, effects: shell ? [{ type: 'open', opener: shell.opener }] : [] };
      return same;
    }
    case 'failed':
      if (event.type === 'press') return load(state.failures, { opener: event.opener });
      if ((event.type === 'close' || event.type === 'leave') && state.shell) return { state: { ...state, shell: null }, effects: [] };
      return same;
    case 'ready':
      return event.type === 'press' ? { state, effects: [{ type: 'open', opener: event.opener }] } : same;
  }
}
