export type Removal = { ids: string[]; body: string; erase: string; opener: HTMLElement };
export type State =
  | { kind: 'idle' }
  | { kind: 'confirming'; row: Removal }
  | { kind: 'removing'; row: Removal }
  | { kind: 'refused'; message: string; opener: HTMLElement };
export type Event =
  | { type: 'ask'; row: Removal }
  | { type: 'keep' | 'confirm' | 'saved' }
  | { type: 'failed'; message: string };

export function transition(state: State, event: Event): State {
  switch (event.type) {
    case 'ask': return state.kind === 'idle' ? { kind: 'confirming', row: event.row } : state;
    case 'keep': return state.kind === 'removing' ? state : { kind: 'idle' };
    case 'confirm': return state.kind === 'confirming' ? { kind: 'removing', row: state.row } : state;
    case 'saved': return state.kind === 'removing' ? { kind: 'idle' } : state;
    case 'failed': return state.kind === 'removing'
      ? { kind: 'refused', message: event.message, opener: state.row.opener } : state;
  }
}
