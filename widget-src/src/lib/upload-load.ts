/**
 * The upload window's code (UploadModal and the upload engine, a lazy chunk of the tool), loaded once per
 * page on an upload control's intent or press (US-12 AC34), as one state changed only by `transition`. Web
 * only: the iPhone app has its upload code built in, as chat-load.ts is for the storefront chat.
 *
 * - idle: nothing asked for yet.
 * - loading: a load is on its way. `press` is the control pressed meanwhile, with what had the focus then;
 *   a waiting press shows that control busy. `failures` counts the loads that failed before; it is this
 *   load's attempt number.
 * - failed: the last import failed. `notice`: a press waited for it, so the page says the upload failed, as a
 *   failed upload always has (REFUSED_TEXT.server), until closed; it keeps the control to give the focus back to.
 *   Hovering does not retry; the next press does.
 * - ready: loaded; each press opens the window at once.
 *
 * Whether the window is open is not here: HealthTool keeps that, as before.
 */
export interface Press<Focus> {
  opener: Focus;
  focus: Focus;
}

export type UploadLoad<Code, Focus> =
  | { kind: 'idle' }
  | { kind: 'loading'; failures: number; press: Press<Focus> | null }
  | { kind: 'failed'; failures: number; notice: { opener: Focus } | null }
  | { kind: 'ready'; code: Code };

export type UploadLoadEvent<Code, Focus> =
  | { type: 'intent' }
  | { type: 'press'; opener: Focus; focus: Focus }
  | { type: 'cancel' } // Escape while a press waits
  | { type: 'loaded'; code: Code; focus: Focus }
  | { type: 'failed'; error: unknown }
  | { type: 'dismiss' }; // the failure's notice closed

/** What the loader does after a step. `report`: a load a press waited for failed (one Sentry report, one event). */
export type UploadLoadEffect<Focus> =
  | { type: 'load'; attempt: number }
  | { type: 'open'; opener: Focus }
  | { type: 'report'; error: unknown };

type Step<Code, Focus> = { state: UploadLoad<Code, Focus>; effects: UploadLoadEffect<Focus>[] };

export function transition<Code, Focus>(state: UploadLoad<Code, Focus>, event: UploadLoadEvent<Code, Focus>): Step<Code, Focus> {
  const same = { state, effects: [] };
  const load = (failures: number, press: Press<Focus> | null): Step<Code, Focus> =>
    ({ state: { kind: 'loading', failures, press }, effects: [{ type: 'load', attempt: failures }] });
  switch (state.kind) {
    case 'idle':
      if (event.type === 'intent') return load(0, null);
      if (event.type === 'press') return load(0, { opener: event.opener, focus: event.focus });
      return same;
    case 'loading': {
      const { press, failures } = state;
      // More presses wait for the same load; the latest press is the one opened and compared at landing.
      if (event.type === 'press') return { state: { ...state, press: { opener: event.opener, focus: event.focus } }, effects: [] };
      if (event.type === 'cancel') return press ? { state: { ...state, press: null }, effects: [] } : same;
      if (event.type === 'failed') {
        const notice = press && { opener: press.opener };
        return { state: { kind: 'failed', failures: failures + 1, notice }, effects: press ? [{ type: 'report', error: event.error }] : [] };
      }
      if (event.type === 'loaded') {
        // A press opens only if the focus is still where it was: a person who moved on, or pressed Escape, gets
        // no window they did not wait for.
        const opens = press && press.focus === event.focus;
        return { state: { kind: 'ready', code: event.code }, effects: opens ? [{ type: 'open', opener: press.opener }] : [] };
      }
      return same;
    }
    case 'failed':
      if (event.type === 'press') return load(state.failures, { opener: event.opener, focus: event.focus });
      if (event.type === 'dismiss' && state.notice) return { state: { ...state, notice: null }, effects: [] };
      return same;
    case 'ready':
      return event.type === 'press' ? { state, effects: [{ type: 'open', opener: event.opener }] } : same;
  }
}
