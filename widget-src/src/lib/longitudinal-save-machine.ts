// A departure's save can run beside a queued one. Keep "Saving…" until the last one ends.
// `date` is the picked day (YYYY-MM-DD), null for today. The commit holds the value and day as they were then.
import { inputRangeFault } from '@roadmap/health-core/validation';

export type Saves = { phase: 'idle' } | { phase: 'saving'; running: number };
export type PsaRow = { date: string | null } & ({ phase: 'open' } | { phase: 'committed'; value: number; day: string });
export interface LongitudinalSave { saves: Saves; psa: PsaRow }

export type LongitudinalEvent =
  | { type: 'started' }
  /** A save ended, whether it landed, was refused or failed. */
  | { type: 'ended' }
  | { type: 'picked'; date: string | null }
  /** `value` is undefined when empty. `today` is the local day then. */
  | { type: 'committed'; value: number | undefined; today: string }
  /** A form save takes exactly the committed value and day, or an erase drops the commit. */
  | { type: 'taken' }
  /** Reset the picked day so the row never reads "Replaces" for the value just saved. */
  | { type: 'psaSaved'; date: string };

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
      return state.psa.date !== event.date ? state : { ...state, psa: { ...state.psa, date: null } };
  }
}
