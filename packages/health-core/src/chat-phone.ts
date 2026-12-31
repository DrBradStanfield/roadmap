export type PhoneTurn = { phase: 'idle' | 'sending' | 'streaming' | 'answered' | 'orphaned'; turn: number };
export type TurnEvent = { type: 'send' | 'stop' | 'erase' }
  | { type: 'delta' | 'answered' | 'done' | 'failed'; turn: number };

export function phoneTurn(state: PhoneTurn, event: TurnEvent): PhoneTurn {
  const { phase, turn } = state;
  if ('turn' in event && event.turn !== turn) return state;
  const running = phase === 'sending' || phase === 'streaming';
  switch (event.type) {
    case 'send': return phase === 'idle' ? { phase: 'sending', turn: turn + 1 } : state;
    case 'delta': return phase === 'sending' ? { phase: 'streaming', turn } : state;
    case 'answered': return running ? { phase: 'answered', turn } : state;
    case 'erase': return running || phase === 'answered' ? { phase: 'orphaned', turn } : state;
    case 'stop': return running || phase === 'orphaned' ? { phase: 'idle', turn } : state;
    case 'done':
    case 'failed': return { phase: 'idle', turn };
  }
}

export type Follow = 'following' | 'reading';
export type FollowEvent = { type: 'toLatest' } | { type: 'up' | 'down' | 'none'; fromEnd: number };

export function chatFollow(state: Follow, event: FollowEvent): Follow {
  if (event.type === 'toLatest' || event.fromEnd <= 1) return 'following';
  if (event.type === 'up') return 'reading';
  return event.type === 'down' && event.fromEnd < 100 ? 'following' : state;
}
