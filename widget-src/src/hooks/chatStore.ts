import { transition, type ChatEvent, type ChatState, type Effect } from '@roadmap/health-core/chat-turn';

export interface ChatStore {
  subscribe: (listener: () => void) => () => void;
  // Async steps must read the live state here, never from a ref.
  getSnapshot: () => ChatState;
  // Subscribers see state changes before effects start. Effects can overlap.
  // Dispatch resolves when all their async work ends.
  dispatch: (event: ChatEvent) => Promise<void>;
}

export function createChatStore(initial: ChatState, run: (effect: Effect) => Promise<void> | void): ChatStore {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => state,
    dispatch(event) {
      const step = transition(state, event);
      if (step.state !== state) {
        state = step.state;
        for (const listener of [...listeners]) listener();
      }
      return Promise.all(step.effects.map(run)).then(() => {});
    },
  };
}

// Every mounted chat must join so an erase reaches each one.
const live = new Set<ChatStore>();
export function joinChats(store: ChatStore): () => void {
  live.add(store);
  return () => { live.delete(store); };
}
export function tellChats(event: ChatEvent): void {
  for (const store of [...live]) void store.dispatch(event);
}
