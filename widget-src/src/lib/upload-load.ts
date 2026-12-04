/**
 * The upload window's code (UploadModal and the upload engine, a lazy chunk of the tool), loaded once per
 * page on an upload control's intent or press (US-12 AC34), as one state changed only by `transition`. Web
 * only: the iPhone app has its upload code built in, as chat-load.ts is for the storefront chat.
 *
 * - idle: nothing asked for yet.
 * - loading: a load is on its way; `failures` counts the loads that failed before, so it is this load's
 *   attempt number. `shell`: a press opened the window's frame at once, with the control pressed; it shows
 *   "Preparing upload..." and Cancel until the code lands, then the window takes its place.
 * - failed: the last import failed. `shell`: the frame a press opened, now saying what a failed upload has
 *   always said. Hovering does not retry; the next press does.
 * - ready: loaded; each press opens the window at once.
 *
 * Closing the shell (Cancel, Escape, ×) or leaving the page closes it; the load carries on. Whether the window
 * itself is open is not here: HealthTool keeps that, as before.
 */
export interface Shell<Opener> {
  opener: Opener;
}

export type UploadLoad<Code, Opener> =
  | { kind: 'idle' }
  | { kind: 'loading'; failures: number; shell: Shell<Opener> | null }
  | { kind: 'failed'; failures: number; shell: Shell<Opener> | null }
  | { kind: 'ready'; code: Code };

export type UploadLoadEvent<Code, Opener> =
  | { type: 'intent' }
  | { type: 'press'; opener: Opener }
  | { type: 'close' } // the shell's Cancel, Escape or ×, or the page unmounting
  | { type: 'loaded'; code: Code }
  | { type: 'failed'; error: unknown };

/** What the loader does after a step. `open`: the window, from the control pressed. `report`: a load the open
 *  shell waited for failed (one Sentry report, one event). */
export type UploadLoadEffect<Opener> =
  | { type: 'load'; attempt: number }
  | { type: 'open'; opener: Opener }
  | { type: 'report'; error: unknown };

type Step<Code, Opener> = { state: UploadLoad<Code, Opener>; effects: UploadLoadEffect<Opener>[] };

export function transition<Code, Opener>(state: UploadLoad<Code, Opener>, event: UploadLoadEvent<Code, Opener>): Step<Code, Opener> {
  const same = { state, effects: [] };
  const load = (failures: number, shell: Shell<Opener> | null): Step<Code, Opener> =>
    ({ state: { kind: 'loading', failures, shell }, effects: [{ type: 'load', attempt: failures }] });
  switch (state.kind) {
    case 'idle':
      if (event.type === 'intent') return load(0, null);
      if (event.type === 'press') return load(0, { opener: event.opener });
      return same;
    case 'loading': {
      const { shell, failures } = state;
      // A press while loading opens the shell, or moves it to the latest control pressed.
      if (event.type === 'press') return { state: { ...state, shell: { opener: event.opener } }, effects: [] };
      if (event.type === 'close') return shell ? { state: { ...state, shell: null }, effects: [] } : same;
      if (event.type === 'failed') return { state: { kind: 'failed', failures: failures + 1, shell }, effects: shell ? [{ type: 'report', error: event.error }] : [] };
      if (event.type === 'loaded') return { state: { kind: 'ready', code: event.code }, effects: shell ? [{ type: 'open', opener: shell.opener }] : [] };
      return same;
    }
    case 'failed':
      if (event.type === 'press') return load(state.failures, { opener: event.opener });
      if (event.type === 'close' && state.shell) return { state: { ...state, shell: null }, effects: [] };
      return same;
    case 'ready':
      return event.type === 'press' ? { state, effects: [{ type: 'open', opener: event.opener }] } : same;
  }
}
