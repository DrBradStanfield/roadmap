/**
 * What chat history this device holds, as Settings know it (US-11 AC10, AC16): one
 * named state, changed only through the pure `transition`. MyHealth sends the events
 * and runs the read (chat-history-access.ts `getChatHistory`) while Settings show with no record held.
 *
 * - idle: no read runs (Settings hidden, or a record held, which offers Delete anyway).
 * - unknown: a read runs; `read` names it, so an answer from an earlier read changes nothing.
 * - unavailable: the read failed. absent: none held. present: a conversation held.
 *
 * Delete all my data is offered unless the read answered that none is held.
 */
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

/** The same state back means the event changed nothing (an answer from an earlier read). */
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

/** Whether Settings offer Delete all my data for the chat alone. */
export const offersDelete = (state: ChatHeld): boolean => state.phase !== 'idle' && state.phase !== 'absent';
