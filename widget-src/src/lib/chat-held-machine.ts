// idle: no read runs. unknown: a read runs, with `read` naming it so stale answers are ignored.
// unavailable: the read failed.
export type ChatHeld =
  | { phase: 'idle' }
  | { phase: 'unknown'; read: symbol }
  | { phase: 'unavailable' | 'absent' | 'present' };

export type ChatHeldEvent =
  | { type: 'read-began'; read: symbol }
  /** `conversations` null: the read failed. */
  | { type: 'read-answered'; read: symbol; conversations: number | null }
  | { type: 'read-ended' };

export const CHAT_HELD_START: ChatHeld = { phase: 'idle' };

export function transition(state: ChatHeld, event: ChatHeldEvent): ChatHeld {
  switch (event.type) {
    case 'read-began':
      return { phase: 'unknown', read: event.read };
    case 'read-answered':
      if (state.phase !== 'unknown' || state.read !== event.read) return state;
      return { phase: event.conversations === null ? 'unavailable' : event.conversations > 0 ? 'present' : 'absent' };
    case 'read-ended':
      return state.phase === 'idle' ? state : CHAT_HELD_START;
  }
}

export const offersDelete = (state: ChatHeld): boolean => state.phase !== 'idle' && state.phase !== 'absent';
