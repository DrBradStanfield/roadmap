/** Never append or refuse a settled reply id again. The transition treats it as new. */
import type { ChatHistoryFile } from './chat-history';

export type HeldReply = { conversationId: string };
export type SaveChange = { id: string; state: 'saved' | 'held' | 'lost' | 'unknown' };

/** Keyed by reply id. Held includes replies still waiting for their first write. */
export type HeldReplies = ReadonlyMap<string, HeldReply>;

/** Snapshot what the write sent at merge time, before later edits reach the working copy. */
export type WrittenFile = ReadonlyMap<string, { deleted: boolean; replies: ReadonlySet<string> }>;

export function writtenOf(file: ChatHistoryFile): WrittenFile {
  return new Map(file.conversations.map((c) => [c.id, { deleted: c.deleted === true, replies: new Set(c.messages.map((m) => m.id)) }]));
}

export type SaveEvent =
  | { type: 'appended'; id: string; conversationId: string }
  | { type: 'written'; file: WrittenFile }
  | { type: 'write-failed' }
  /** Replacing the working copy loses every held reply, including on erase. */
  | { type: 'copy-replaced' }
  /** The session declined to append the reply after deletion or erase. */
  | { type: 'refused'; id: string };

export function transition(held: HeldReplies, e: SaveEvent): { held: HeldReplies; changes: SaveChange[] } {
  switch (e.type) {
    case 'appended':
      return { held: new Map(held).set(e.id, { conversationId: e.conversationId }), changes: [] };
    case 'written': {
      const next = new Map(held);
      const changes: SaveChange[] = [];
      for (const [id, reply] of held) {
        const conv = e.file.get(reply.conversationId);
        // If the conversation is absent or live without the reply, the snapshot may predate it.
        // Wait for its own write. Merge preserves live messages.
        if (!conv || (!conv.deleted && !conv.replies.has(id))) continue;
        next.delete(id);
        changes.push({ id, state: conv.deleted ? 'lost' : 'saved' });
      }
      return { held: next, changes };
    }
    case 'write-failed':
      return { held, changes: [...held.keys()].map((id) => ({ id, state: 'held' })) };
    case 'copy-replaced':
      return { held: new Map(), changes: [...held.keys()].map((id) => ({ id, state: 'lost' })) };
    case 'refused': {
      const next = new Map(held);
      next.delete(e.id);
      return { held: next, changes: [{ id: e.id, state: 'lost' }] };
    }
  }
}
