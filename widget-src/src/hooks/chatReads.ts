// The chat locks Send while loading, so a read must always settle.
// Call each stop callback in pending on unmount.
import { loadConversation, type ChatMessage } from '../lib/chat-api';
import type { ChatStore } from './chatStore';

export const LOAD_TIMEOUT_MS = 20_000;

// 'gone' means conversation not found (HTTP 404).
// 'failed' includes timeouts and cancelled reads.
export async function readThread(store: ChatStore, opening: number, id: string, pending: Set<() => void>): Promise<ChatMessage[] | 'gone' | 'failed'> {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let settle = (_: 'failed') => {};
  const stop = () => { clearTimeout(timer); abort.abort(); settle('failed'); };
  const unsubscribe = store.subscribe(() => {
    const { load } = store.getSnapshot();
    if (load.phase !== 'loading' || load.opening !== opening || load.id !== id) stop();
  });
  pending.add(stop);
  try {
    const stopped = new Promise<'failed'>((resolve) => { settle = resolve; timer = setTimeout(stop, LOAD_TIMEOUT_MS); });
    const turns = await Promise.race([loadConversation(id, abort.signal), stopped]);
    return Array.isArray(turns) || turns === 'gone' ? turns : 'failed';
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
    unsubscribe();
    pending.delete(stop);
  }
}
