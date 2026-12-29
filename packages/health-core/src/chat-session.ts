// History must never break the chat.
import { ConflictError } from './adapter';
import {
  CHAT_HISTORY_MAX_CONVERSATIONS,
  mergeChatHistoryFiles,
  mergeMessages,
  migrateChatHistoryFile,
  type ChatFileConversation,
  type ChatFileMessage,
  cutText,
  type ChatHistoryFile,
} from './chat-history';
import { transition as saveTransition, writtenOf, type HeldReplies, type SaveChange, type SaveEvent, type WrittenFile } from './chat-save';
import { contextOf, type RecordHost, type SyncStorage } from './record-host';
import { stableStringify } from './roadmap-file';
import { SyncManager, type DocumentSpec, type SyncContext } from './sync-manager';

export interface ChatConversationSummary {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

const CHAT_HISTORY_DOC: DocumentSpec<ChatHistoryFile> = {
  fileName: 'chat-history.json',
  migrate: migrateChatHistoryFile,
  merge: mergeWithinCap,
  // Ordinary saves tolerate history loss. Deletes and erases require verification.
  verify: false,
  // A missing tombstone is lost too. Another device could bring the conversation back.
  lostWrite: (expected, parsed) => {
    const stillDeleted = new Set(parsed.conversations.filter((c) => c.deleted).map((c) => c.id));
    const back = expected.conversations.filter((c) => c.deleted && !stillDeleted.has(c.id)).length;
    return back > 0 ? `${back} deleted conversation(s)` : null;
  },
};

// Run the step before the cap on every retry. `remote` is what that attempt read.
type MergeStep = (merged: ChatHistoryFile, remote: ChatHistoryFile) => void;

function steppedDoc(step: MergeStep): DocumentSpec<ChatHistoryFile> {
  return { ...CHAT_HISTORY_DOC, merge: (local, base, ctx) => mergeWithinCap(local, base, ctx, step) };
}

// Drive has no conditional write. Verify deletes and erases after writing.
// Keep tombstones across retries or a verified write can restore deleted chats.
function checkedDoc(step: MergeStep): DocumentSpec<ChatHistoryFile> {
  let learned: ChatFileConversation[] = [];
  return {
    ...CHAT_HISTORY_DOC,
    verify: true,
    merge: (local, base, ctx) => {
      const merged = mergeWithinCap({ ...local, conversations: [...local.conversations, ...learned] }, base, ctx, step);
      learned = merged.conversations.filter((c) => c.deleted);
      return merged;
    },
  };
}

// A tombstone carries no messages or title. The title is the user's own words.
function tombstone(conv: ChatFileConversation, now?: string): void {
  conv.deleted = true;
  conv.messages = [];
  conv.title = '';
  if (now) conv.updatedAt = now;
}

// An erase marker is born deleted so no copy can undo it.
const ERASE_MARK = 'erase:';
const isEraseMark = (c: ChatFileConversation): boolean => c.deleted === true && c.id.startsWith(ERASE_MARK);

function liveOf(file: ChatHistoryFile): ChatFileConversation[] {
  return file.conversations
    .filter((c) => !c.deleted)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

// Cap by merged updatedAt or a stale page can drop a chat another device continued.
// Tombstone excess chats or the next merge will bring them back.
function mergeWithinCap(local: ChatHistoryFile, remote: ChatHistoryFile, ctx: SyncContext, step?: MergeStep): ChatHistoryFile {
  const merged = mergeChatHistoryFiles(local, remote, ctx);
  step?.(merged, remote);
  for (const conv of liveOf(merged).slice(CHAT_HISTORY_MAX_CONVERSATIONS)) tombstone(conv);
  return merged;
}

function deviceStore(host: RecordHost): { sync: SyncStorage; fence: () => string | null; closed: () => boolean } | null {
  return host.tier === 'device' ? { sync: host.sync, fence: () => host.eraseFence(), closed: () => host.deviceFilesOpen?.() === false } : null;
}

const CLOSED = Symbol('closed');

export class ChatSession {
  // An answer that lands after a device erase must never save these conversations again.
  private readonly erasedIds = new Set<string>();
  private eraseUnconfirmed = false;
  private readonly device: ReturnType<typeof deviceStore>;
  // Erase marks at question time, held until a write checks the conversation and succeeds.
  private readonly pending = new Map<string, ReadonlySet<string>>();
  private saving: Promise<unknown> = Promise.resolve();
  // Held replies await a confirmed write. Unsaid changes await the next answer.
  private saves: { held: HeldReplies; unsaid: SaveChange[] } = { held: new Map(), unsaid: [] };

  private constructor(
    private readonly host: RecordHost,
    private readonly sync: SyncManager<ChatHistoryFile> | null,
    private readonly loop: ((doc: DocumentSpec<ChatHistoryFile>) => SyncManager<ChatHistoryFile>) | null,
    private file: ChatHistoryFile,
    private fenceSeen: string | null | typeof CLOSED,
  ) {
    this.device = sync ? null : deviceStore(host);
  }

  static async open(host: RecordHost): Promise<ChatSession> {
    const device = deviceStore(host);
    const ctx = contextOf(host);
    if (device) {
      // A page that may not write the device's files reads none either.
      if (device.closed()) return new ChatSession(host, null, null, migrateChatHistoryFile(null, ctx), CLOSED);
      // Read the content-free erase fence with the snapshot. It survives record removal.
      const fence = device.fence();
      const file = migrateChatHistoryFile(device.sync.readSync(CHAT_HISTORY_DOC.fileName).body, ctx);
      return new ChatSession(host, null, null, file, fence);
    }
    const opts = { now: () => contextOf(host).now };
    const sync = new SyncManager(host.store, ctx.deviceId, CHAT_HISTORY_DOC, opts);
    return new ChatSession(host, sync, (doc) => new SyncManager(host.store, ctx.deviceId, doc, opts), await sync.load(), null);
  }

  /** `stored`: a fresh read of the store. True once it holds all of this copy (US-09 AC89). */
  heldBy(stored: unknown): boolean {
    const ctx = contextOf(this.host);
    const held = migrateChatHistoryFile(stored, ctx);
    const conversations = (mine: ChatHistoryFile) => stableStringify(mergeChatHistoryFiles(mine, held, ctx).conversations);
    return conversations(this.file) === conversations(held);
  }

  listConversations(): ChatConversationSummary[] {
    this.refreshAfterDeviceErase();
    return liveOf(this.file).map(({ id, title, createdAt, updatedAt }) => ({ id, title, createdAt, updatedAt }));
  }

  mayHoldConversations(): boolean {
    return this.listConversations().length > 0 || this.eraseUnconfirmed;
  }

  // Merge after an erase so remote deletions apply and unsaved local tombstones stay.
  async reload(): Promise<void> {
    this.refreshAfterDeviceErase();
    if (!this.sync) return;
    const stored = await this.sync.load();
    this.file = mergeChatHistoryFiles(this.file, stored, contextOf(this.host));
  }

  // Pass these markers to recordExchange as they were when the question was asked.
  eraseMarks(): string[] {
    this.refreshAfterDeviceErase();
    return this.file.conversations.filter(isEraseMark).map((c) => c.id).sort();
  }

  getMessages(conversationId: string): ChatFileMessage[] {
    this.refreshAfterDeviceErase();
    const conv = this.file.conversations.find((c) => c.id === conversationId);
    return conv && !conv.deleted ? mergeMessages(conv.messages, []) : [];
  }

  async recordExchange(opts: {
    conversationId: string;
    isNew: boolean;
    userText: string;
    assistantText: string;
    /** Server-issued assistant message id, when there is one. */
    assistantMessageId?: string | null;
    /** A fallback or refusal line: stored so the dedup never re-serves it after a reload. */
    isFallback?: boolean;
    // 'left' means the user opened another conversation and the edits applied nowhere.
    notSaved?: 'left';
    // A new marker since the question blocks saving a conversation absent from storage.
    askedMarks?: readonly string[];
    // The record's erase identity when asked. A reply must never change it.
    askedUnder?: string;
  }): Promise<SaveChange[] | 'closed'> {
    this.refreshAfterDeviceErase();
    if (this.erasedIds.has(opts.conversationId)) return opts.assistantMessageId ? this.refuse(opts.assistantMessageId) : this.answer();
    const at = this.host.clock.now();
    const replyId = opts.assistantMessageId ?? `a-${at}`;
    const now = new Date(at).toISOString();
    const messages: ChatFileMessage[] = [
      { id: `u-${at}`, role: 'user', content: opts.userText, createdAt: now },
      {
        id: replyId,
        role: 'assistant',
        content: opts.assistantText,
        createdAt: now,
        ...(opts.isFallback ? { isFallback: true as const } : {}),
        ...(opts.notSaved ? { notSaved: opts.notSaved } : {}),
      },
    ];

    const existing = this.file.conversations.find((c) => c.id === opts.conversationId);
    if (existing?.deleted) return this.refuse(replyId);
    if (existing) {
      existing.messages = mergeMessages(existing.messages, messages);
      existing.updatedAt = now;
    } else {
      if (opts.askedMarks) this.pending.set(opts.conversationId, new Set(opts.askedMarks));
      this.file.conversations.push({
        id: opts.conversationId,
        title: opts.isNew ? cutText(opts.userText, 80) : 'Chat',
        createdAt: now,
        updatedAt: now,
        ...(opts.askedUnder ? { under: opts.askedUnder } : {}),
        messages,
      });
    }
    if (!this.device?.closed()) this.note({ type: 'appended', id: replyId, conversationId: opts.conversationId });
    return (await this.persist()) === 'closed' ? 'closed' : this.said();
  }

  // After a rejected save, report unsaid changes and every reply still held.
  heldChanges(): SaveChange[] {
    return [...this.said(), ...saveTransition(this.saves.held, { type: 'write-failed' }).changes];
  }

  private note(e: SaveEvent): void {
    const { held, changes } = saveTransition(this.saves.held, e);
    this.saves = { held, unsaid: [...this.saves.unsaid, ...changes] };
  }

  private said(): SaveChange[] {
    const { unsaid } = this.saves;
    this.saves = { ...this.saves, unsaid: [] };
    return unsaid;
  }

  private refuse(id: string): SaveChange[] | 'closed' {
    if (!this.device?.closed()) this.note({ type: 'refused', id });
    return this.answer();
  }

  private answer(): SaveChange[] | 'closed' {
    return this.device?.closed() ? 'closed' : this.said();
  }

  // Check every retry. A later erase must tombstone pending chats missing from storage
  // in both the merged file and this copy.
  private checkPending(merged: ChatHistoryFile, remote: ChatHistoryFile): string[] {
    const marks = merged.conversations.filter(isEraseMark).map((c) => c.id);
    const held: string[] = [];
    for (const [id, asked] of this.pending) {
      const conv = merged.conversations.find((c) => c.id === id);
      if (!conv) continue;
      held.push(id);
      if (remote.conversations.some((c) => c.id === id) || marks.every((m) => asked.has(m))) continue;
      tombstone(conv);
      const mine = this.file.conversations.find((c) => c.id === id);
      if (mine) tombstone(mine);
    }
    return held;
  }

  async deleteConversation(conversationId: string): Promise<SaveChange[] | 'closed'> {
    this.refreshAfterDeviceErase();
    const conv = this.file.conversations.find((c) => c.id === conversationId);
    // A failed save can leave a local tombstone unstored. A second press must write it again.
    if (!conv) return this.answer();
    tombstone(conv);
    return (await this.persist(true)) === 'closed' ? 'closed' : this.said();
  }

  // Another device would repopulate a blank file. Tombstone every conversation.
  // Bump updatedAt so the blank title wins the merge.
  async eraseAll(): Promise<void> {
    this.refreshAfterDeviceErase();
    this.eraseUnconfirmed = true;
    const now = new Date(this.host.clock.now()).toISOString();
    if (this.sync) {
      // Tombstone local chats first so the next save sends deletions if the read fails.
      // Merge into the current copy after reading. A concurrent save can replace it.
      for (const conv of this.file.conversations) tombstone(conv);
      const stored = await this.sync.load();
      this.file = mergeChatHistoryFiles(this.file, stored, contextOf(this.host));
      this.file.conversations.push({ id: `${ERASE_MARK}${crypto.randomUUID()}`, title: '', createdAt: now, updatedAt: now, deleted: true, messages: [] });
    }
    for (const conv of this.file.conversations) tombstone(conv, now);
    // Every retry must erase conversations another device saved since the last read.
    await this.persist(true, (merged) => { for (const conv of liveOf(merged)) tombstone(conv, now); });
    this.eraseUnconfirmed = false;
  }

  // Never merge pre-erase ids into the missing file. Replace the stale copy.
  // Reopening discards turns held only in page memory while closed.
  private refreshAfterDeviceErase(): void {
    if (!this.device) return;
    const fence = this.device.closed() ? CLOSED : this.device.fence();
    if (fence === this.fenceSeen) return;
    this.note({ type: 'copy-replaced' });
    const erased = fence !== CLOSED && this.fenceSeen !== CLOSED;
    for (const conv of this.file.conversations) {
      if (erased) this.erasedIds.add(conv.id);
      this.pending.delete(conv.id);
    }
    const body = fence === CLOSED ? null : this.device.sync.readSync(CHAT_HISTORY_DOC.fileName).body;
    this.file = migrateChatHistoryFile(body, contextOf(this.host));
    this.fenceSeen = fence;
  }

  // A failed write leaves replies held.
  private async persist(deleted = false, erase?: MergeStep): Promise<'written' | 'closed' | 'empty'> {
    let held: string[] = [];
    const step: MergeStep = (merged, remote) => {
      erase?.(merged, remote);
      held = this.checkPending(merged, remote);
    };
    if (this.sync) {
      // Serialize even after failure. A Drive upload could land after a verified erase or delete.
      const doc = deleted ? checkedDoc(step) : steppedDoc(step);
      // A reply can change shared objects during upload. Settle against the last attempt's snapshot.
      let sent: WrittenFile = new Map();
      const loop = this.loop!({ ...doc, merge: (local, base, ctx) => {
        const merged = doc.merge(local, base, ctx);
        sent = writtenOf(merged);
        return merged;
      } });
      const run = this.saving.then(() => loop.save(this.file));
      this.saving = run.catch(() => undefined);
      const result = await run;
      for (const id of held) this.pending.delete(id);
      this.note({ type: 'written', file: sent });
      // Merge the result to keep deletes made during upload.
      const ctx = contextOf(this.host);
      this.file = mergeChatHistoryFiles(this.file, result.file, ctx);
      return 'written';
    }
    const { sync, closed } = this.device!;
    if (closed()) return 'closed'; // The turn stays on this page only.
    // Never await between checking the erase fence, merging and writing.
    // An intervening erase would let the stale snapshot be written back.
    for (let attempt = 0; ; attempt++) {
      this.refreshAfterDeviceErase();
      const { body, version } = sync.readSync(CHAT_HISTORY_DOC.fileName);
      const ctx = contextOf(this.host);
      const merged = mergeWithinCap(this.file, migrateChatHistoryFile(body, ctx), ctx, step);
      // Another tab may have saved or cleared chat. Only the merged copy tells us what to erase.
      if (erase && merged.conversations.length === 0) return 'empty';
      try {
        sync.writeSync(CHAT_HISTORY_DOC.fileName, merged, version);
        for (const id of held) this.pending.delete(id);
        this.note({ type: 'written', file: writtenOf(merged) });
        this.file = merged;
        return 'written';
      } catch (error) {
        if (!(error instanceof ConflictError) || attempt === 4) throw error;
      }
    }
  }
}
