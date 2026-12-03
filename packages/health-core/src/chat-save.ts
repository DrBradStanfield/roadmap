/**
 * Where each chat reply is in being saved to the chat-history file (US-15
 * AC86). Memory only: ChatSession holds the replies no written file has yet
 * confirmed and reports each one's change. Pure; no DOM, no Node.
 *
 * A reply is held from when it enters the working copy until a write settles
 * it, saved or lost; settled replies leave the map. A reply with no entry is
 * skipped (no history layer, an erase began, a closed page): nothing is said
 * about it. "Saving" is held before its first write lands.
 *
 * A reply id names one reply: the server's id or, on the web, the screen's
 * `assistant-<nonce>` (US-15 AC89); a caller that passes none gets `a-<ms>` of
 * its exchange (the file's merge keys messages by id). A settled id is not appended or
 * refused again, so an event for one acts as for a new reply.
 */
import type { ChatHistoryFile } from './chat-history';

export type HeldReply = { conversationId: string };
export type SaveChange = { id: string; state: 'saved' | 'held' | 'lost' };

/** The replies still held, by reply id. */
export type HeldReplies = ReadonlyMap<string, HeldReply>;

/** What a write sent, by conversation id, taken when its merge finished:
 *  plain data, so a later change to the working copy cannot reach it. */
export type WrittenFile = ReadonlyMap<string, { deleted: boolean; replies: ReadonlySet<string> }>;

export function writtenOf(file: ChatHistoryFile): WrittenFile {
  return new Map(file.conversations.map((c) => [c.id, { deleted: c.deleted === true, replies: new Set(c.messages.map((m) => m.id)) }]));
}

export type SaveEvent =
  /** A reply entered the working copy and a save will try it: held, nothing said yet. */
  | { type: 'appended'; id: string; conversationId: string }
  /** A save got through (an exchange, a delete or an erase) and wrote `file`. */
  | { type: 'written'; file: WrittenFile }
  /** A save failed: every held reply is said as held. */
  | { type: 'write-failed' }
  /** The working copy was swapped for another (a device erase, a page that closed or reopened). */
  | { type: 'copy-replaced' }
  /** The session would not append the reply (its conversation was erased or deleted). */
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
        // Not in the file, or live without the reply: this write's copy was
        // taken before the reply was added (a save already uploading), and the
        // reply waits for its own write. The merge never drops a message or a
        // conversation it was given.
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
