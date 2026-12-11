/**
 * The longitudinal save's one state (US-03 AC9, US-06 AC15), stepped by
 * hooks/useLongitudinalSave.ts.
 *
 * - saves: idle, or saving with how many saves are writing. "Saving…" holds
 *   until the last one ends: a departure's save runs beside a queued one, so a
 *   single flag ended early (US-03 AC9).
 * - psa: the prostate section's row. `date` is the day picked beside it
 *   (YYYY-MM-DD), null until one is picked, so today. It is `committed` once
 *   the row is left, ticked, entered or departed, and stays so until a form
 *   save takes it: another field's save never takes a PSA under a day not yet
 *   chosen (US-06 AC15).
 *
 * Changed only through the pure `transition`; the hook sends each event and
 * runs the writes.
 */
export type Saves = { phase: 'idle' } | { phase: 'saving'; running: number };
export type PsaRow = { phase: 'open' | 'committed'; date: string | null };
export interface LongitudinalSave { saves: Saves; psa: PsaRow }

export type LongitudinalEvent =
  /** A save began writing. */
  | { type: 'started' }
  /** A save ended: landed, refused or failed. */
  | { type: 'ended' }
  /** A day was picked beside the PSA. */
  | { type: 'picked'; date: string | null }
  /** The PSA row was committed. */
  | { type: 'committed' }
  /** A form save read the row: the commit is spent, whether or not it saved a PSA. */
  | { type: 'taken' }
  /** A form save kept the PSA: the day goes back to today, so it never reads "Replaces" the value just saved. */
  | { type: 'psaSaved' };

export const START: LongitudinalSave = { saves: { phase: 'idle' }, psa: { phase: 'open', date: null } };

const running = (saves: Saves) => (saves.phase === 'saving' ? saves.running : 0);
const withRunning = (n: number): Saves => (n > 0 ? { phase: 'saving', running: n } : { phase: 'idle' });

export function transition(state: LongitudinalSave, event: LongitudinalEvent): LongitudinalSave {
  switch (event.type) {
    case 'started':
      return { ...state, saves: withRunning(running(state.saves) + 1) };
    case 'ended':
      return state.saves.phase === 'idle' ? state : { ...state, saves: withRunning(state.saves.running - 1) };
    case 'picked':
      return state.psa.date === event.date ? state : { ...state, psa: { ...state.psa, date: event.date } };
    case 'committed':
      return state.psa.phase === 'committed' ? state : { ...state, psa: { ...state.psa, phase: 'committed' } };
    case 'taken':
      return state.psa.phase === 'open' ? state : { ...state, psa: { ...state.psa, phase: 'open' } };
    case 'psaSaved':
      return state.psa.date === null ? state : { ...state, psa: { ...state.psa, date: null } };
  }
}
