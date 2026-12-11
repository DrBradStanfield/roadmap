/**
 * The longitudinal save's one state (US-03 AC9, US-06 AC15), stepped by
 * hooks/useLongitudinalSave.ts.
 *
 * - saves: idle, or saving with how many saves are writing. "Saving…" holds
 *   until the last one ends: a departure's save runs beside a queued one, so a
 *   single flag ended early (US-03 AC9).
 * - psa: the prostate section's row. `date` is the day picked beside it
 *   (YYYY-MM-DD), null until one is picked, so today. Leaving, ticking or
 *   entering the row, or departing, commits it: the commit holds the value and
 *   the day as they were then, and stays until a form save takes it or an
 *   erase drops it. A row whose box is empty or out of range, or whose day is
 *   after today, is no commit, and withdraws one still waiting: the last thing
 *   done to the row wins. The day stays for the user to fix. So another
 *   field's save never takes a PSA under a day not yet chosen, and a save never
 *   writes a value or a day the person did not commit (US-06 AC15).
 *
 * Changed only through the pure `transition`; the hook sends each event and
 * runs the writes.
 */
import { inputRangeFault } from '@roadmap/health-core/validation';

export type Saves = { phase: 'idle' } | { phase: 'saving'; running: number };
export type PsaRow = { date: string | null } & ({ phase: 'open' } | { phase: 'committed'; value: number; day: string });
export interface LongitudinalSave { saves: Saves; psa: PsaRow }

export type LongitudinalEvent =
  /** A save began writing. */
  | { type: 'started' }
  /** A save ended: landed, refused or failed. */
  | { type: 'ended' }
  /** A day was picked beside the PSA. */
  | { type: 'picked'; date: string | null }
  /** The PSA row was committed holding `value` (undefined when the box is empty); `today` is the local day then. */
  | { type: 'committed'; value: number | undefined; today: string }
  /** The commit is spent: a form save took it, and writes exactly its value and day, or an erase dropped it. */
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
    case 'committed': {
      const { value, today } = event;
      const day = state.psa.date ?? today;
      const psa = state.psa;
      if (value === undefined || inputRangeFault('psa', value) || !day || day > today) {
        return psa.phase === 'open' ? state : { ...state, psa: { phase: 'open', date: psa.date } };
      }
      if (psa.phase === 'committed' && psa.value === value && psa.day === day) return state;
      return { ...state, psa: { phase: 'committed', date: psa.date, value, day } };
    }
    case 'taken':
      return state.psa.phase === 'open' ? state : { ...state, psa: { phase: 'open', date: state.psa.date } };
    case 'psaSaved':
      return state.psa.date === null ? state : { ...state, psa: { ...state.psa, date: null } };
  }
}
