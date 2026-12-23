// Measure `typing` (a field has focus) at dispatch, never when scheduled.
// A remote switch must never change the meaning of a typed number.
import type { UnitSystem } from './units';

// A click toggles from `saw`, the units at pointer-down. Held units wait until the press ends.
// `unsaved` means a switch is still pending. It must never coexist with `offered`.
export type Units =
  | { mode: 'following'; shown: UnitSystem } // Record's units or this device's if absent.
  | { mode: 'holding'; shown: UnitSystem; offered: UnitSystem } // `offered` waits for focus to leave
  | { mode: 'pressing'; shown: UnitSystem; saw: UnitSystem; offered?: UnitSystem; unsaved?: true }
  | { mode: 'switching'; shown: UnitSystem }; // this tab's choice, save not yet landed

/** `system` undefined means the record has no unit system. */
export type UnitsEvent =
  | { type: 'offered'; system?: UnitSystem; typing: boolean } // re-read of the record shown
  | { type: 'shown'; system?: UnitSystem } // initial load, or a re-read after another erase
  | { type: 'left'; typing: boolean } // A frame after focus leaves, or when the focused field unmounts.
  | { type: 'pointed' } // pointer down on a unit control
  | { type: 'clicked'; control: 'all' | 'row' } // 'all' means the Units or Height pill.
  | { type: 'cancelled'; typing: boolean } // pointercancel, or press/focus/click outside unit controls
  | { type: 'saved'; system?: UnitSystem } // The profile save wrote this system.
  | { type: 'erased' }; // This tab's "Delete all my data".

export type UnitsEffect =
  | { type: 'apply'; system: UnitSystem } // save as device preference (state already shows it)
  | { type: 'switch'; from: UnitSystem; to: UnitSystem } // save `to`, clear chip overrides, re-read cells typed in `from`
  | { type: 'leaveNextFrame' }; // dispatch `left` on the next animation frame

export interface Step { state: Units; effects: UnitsEffect[] }

export const opposite = (s: UnitSystem): UnitSystem => (s === 'si' ? 'conventional' : 'si');
const stay = (state: Units): Step => ({ state, effects: [] });
const applied = (system: UnitSystem): Step => ({ state: { mode: 'following', shown: system }, effects: [{ type: 'apply', system }] });
const switched = (from: UnitSystem, to: UnitSystem): Step => ({ state: { mode: 'switching', shown: to }, effects: [{ type: 'switch', from, to }] });

// Leaving must write this tab's pending switch. Only the relay holds remote changes meanwhile.
export const pendingUnits = (state: Units): UnitSystem | undefined =>
  (state.mode === 'switching' || (state.mode === 'pressing' && state.unsaved) ? state.shown : undefined);

export const seenUnits = (state: Units): UnitSystem => (state.mode === 'pressing' ? state.saw : state.shown);

export const heldUnits = (state: Units): UnitSystem | undefined =>
  (state.mode === 'holding' || state.mode === 'pressing' ? state.offered : undefined);

function offer(shown: UnitSystem, system: UnitSystem | undefined, typing: boolean): Step {
  if (!system) return stay({ mode: 'following', shown });
  if (typing && system !== shown) return stay({ mode: 'holding', shown, offered: system });
  return applied(system);
}

export function transition(state: Units, event: UnitsEvent): Step {
  if (event.type === 'shown') {
    if (state.mode === 'pressing') {
      const next: Units = { mode: 'pressing', shown: event.system ?? state.shown, saw: state.saw };
      return { state: next, effects: event.system ? [{ type: 'apply', system: event.system }] : [] };
    }
    return event.system ? applied(event.system) : stay(state.mode === 'following' ? state : { mode: 'following', shown: state.shown });
  }
  switch (state.mode) {
    case 'following':
      if (event.type === 'offered') return event.system ? offer(state.shown, event.system, event.typing) : stay(state);
      if (event.type === 'pointed') return stay({ mode: 'pressing', shown: state.shown, saw: state.shown });
      if (event.type === 'clicked' && event.control === 'all') return switched(state.shown, opposite(state.shown));
      return stay(state);
    case 'holding':
      switch (event.type) {
        case 'offered': return offer(state.shown, event.system, event.typing);
        case 'left': return event.typing ? stay(state) : applied(state.offered);
        case 'pointed': return stay({ mode: 'pressing', shown: state.shown, saw: state.shown, offered: state.offered });
        case 'clicked': return event.control === 'all' ? switched(state.shown, opposite(state.shown)) : { state, effects: [{ type: 'leaveNextFrame' }] };
        case 'erased': return stay({ mode: 'following', shown: state.shown });
        default: return stay(state);
      }
    case 'pressing': {
      const { shown, saw, offered, unsaved } = state;
      const after = (): Units => (unsaved ? { mode: 'switching', shown } : offered ? { mode: 'holding', shown, offered } : { mode: 'following', shown });
      switch (event.type) {
        case 'offered':
          if (unsaved) return stay(state);
          return stay({ mode: 'pressing', shown, saw, ...(!event.system || event.system === shown ? {} : { offered: event.system }) });
        case 'pointed': return saw === shown ? stay(state) : stay({ ...state, saw: shown });
        case 'clicked':
          if (event.control === 'row') return { state: after(), effects: offered && !unsaved ? [{ type: 'leaveNextFrame' }] : [] };
          return opposite(saw) === shown ? stay(unsaved ? { mode: 'switching', shown } : { mode: 'following', shown }) : switched(shown, opposite(saw));
        case 'cancelled': return offered && !unsaved && !event.typing ? applied(offered) : stay(after());
        case 'saved': return unsaved && event.system === shown ? stay({ mode: 'pressing', shown, saw }) : stay(state);
        case 'erased': return stay(offered || unsaved ? { mode: 'pressing', shown, saw } : state);
        default: return stay(state);
      }
    }
    case 'switching':
      switch (event.type) {
        case 'pointed': return stay({ mode: 'pressing', shown: state.shown, saw: state.shown, unsaved: true });
        case 'clicked': return event.control === 'all' ? switched(state.shown, opposite(state.shown)) : stay(state);
        case 'saved': return event.system === state.shown ? stay({ mode: 'following', shown: state.shown }) : stay(state);
        case 'erased': return stay({ mode: 'following', shown: state.shown });
        default: return stay(state);
      }
  }
}
