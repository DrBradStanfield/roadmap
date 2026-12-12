/**
 * The chat history session: conversations kept in the user's own storage as
 * `chat-history.json`, beside the health record but a separate file (Brad,
 * firm). Shared by the web widget and the iPhone app (ios/architecture.md
 * D4), over the same RecordHost as the record session. No DOM and no Node:
 * engine-portability.test.ts checks.
 *
 * A cloud runs the SyncManager read-merge-write loop. The device tier is
 * written synchronously, behind the erase fence (US-11 AC3b). Edits persist
 * at once: chat writes are one per exchange, so there is no debounce.
 * Callers treat failures as best-effort (history must never break the chat).
 */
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
import type { RecordHost, SyncStorage } from './record-host';
import { SyncManager, type DocumentSpec, type SyncContext } from './sync-manager';

/** What the conversation list shows — everything but the message bodies. */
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
  // History is best-effort at every call site — skip the verify-after-write
  // re-read (H5 protects health-record integrity; here it would spend a full
  // file transfer per exchange guarding data whose loss is already tolerated).
  verify: false,
  // Read only by checkedDoc's verify: any conversation the written copy holds
  // deleted (this save's or an earlier one) that the re-read does not hold
  // deleted, live or missing. A missing tombstone is lost too: a device that
  // still holds the conversation live would bring it back. The retry merges
  // the tombstones in again, so this cannot loop.
  lostWrite: (expected, parsed) => {
    const stillDeleted = new Set(parsed.conversations.filter((c) => c.deleted).map((c) => c.id));
    const back = expected.conversations.filter((c) => c.deleted && !stillDeleted.has(c.id)).length;
    return back > 0 ? `${back} deleted conversation(s)` : null;
  },
};

/** One save's own step, run on the merged file before the cap and the
 *  write, on every attempt, so a retry checks what it read again. `remote`
 *  is the file as that attempt read it. */
type MergeStep = (merged: ChatHistoryFile, remote: ChatHistoryFile) => void;

/** A save's document: its step runs in every attempt's merge. */
function steppedDoc(step: MergeStep): DocumentSpec<ChatHistoryFile> {
  return { ...CHAT_HISTORY_DOC, merge: (local, base, ctx) => mergeWithinCap(local, base, ctx, step) };
}

/** A delete or an erase is not tolerated loss: re-read after the write, and
 *  write again if another writer put the conversation back. On Drive, which
 *  has no conditional write, nothing else sees that writer (US-11 AC2d).
 *  One spec per save: every attempt merges the same local copy, so the
 *  tombstones an attempt read from the cloud, or its step made, are carried
 *  into the next. A retry would otherwise write a conversation another device
 *  deleted back live, or drop one only that attempt read, and its verify,
 *  which checks only what it wrote, would pass. */
function checkedDoc(step: MergeStep): DocumentSpec<ChatHistoryFile> {
  let learned: ChatFileConversation[] = [];
  return {
    ...CHAT_HISTORY_DOC,
    verify: true,
    merge: (local, base, ctx) => {
      // The merge folds an id that appears twice, so a tombstone wins here too.
      const merged = mergeWithinCap({ ...local, conversations: [...local.conversations, ...learned] }, base, ctx, step);
      learned = merged.conversations.filter((c) => c.deleted);
      return merged;
    },
  };
}

/** A tombstone carries no content: no messages, and no title (it is the user's
 *  own words). The merge enforces the same shape; every local one matches it. */
function tombstone(conv: ChatFileConversation, now?: string): void {
  conv.deleted = true;
  conv.messages = [];
  conv.title = '';
  if (now) conv.updatedAt = now;
}

/** An erase's marker (US-11 AC2h): a conversation-shaped tombstone with an
 *  `erase:` id, born deleted, so every copy unions it and none undoes it. */
const ERASE_MARK = 'erase:';
const isEraseMark = (c: ChatFileConversation): boolean => c.deleted === true && c.id.startsWith(ERASE_MARK);

function liveOf(file: ChatHistoryFile): ChatFileConversation[] {
  return file.conversations
    .filter((c) => !c.deleted)
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
}

/** Every save's merge: the oldest live conversations beyond the cap are
 *  tombstoned by the MERGED copy's updatedAt, never this page's stale one, so
 *  a conversation another device just continued stays (US-10 AC10). A plain
 *  slice would just resurrect on the next cloud merge; tombstones converge.
 *  The save's step runs first, so a conversation it removes takes no place. */
function mergeWithinCap(local: ChatHistoryFile, remote: ChatHistoryFile, ctx: SyncContext, step?: MergeStep): ChatHistoryFile {
  const merged = mergeChatHistoryFiles(local, remote, ctx);
  step?.(merged, remote);
  for (const conv of liveOf(merged).slice(CHAT_HISTORY_MAX_CONVERSATIONS)) tombstone(conv);
  return merged;
}

/** The device tier's synchronous store, its erase fence, and whether this
 *  page may read and write the device's files (absent: open). */
function deviceStore(host: RecordHost): { sync: SyncStorage; fence: () => string | null; closed: () => boolean } | null {
  return host.tier === 'device' ? { sync: host.sync, fence: () => host.eraseFence(), closed: () => host.deviceFilesOpen?.() === false } : null;
}

/** The fence a closed page holds: its working copy has nothing read from the device. */
const CLOSED = Symbol('closed');

export class ChatSession {
  /** Conversations a device erase removed under this session: an answer that
   *  lands after the erase must not save them again (US-11 AC2). */
  private readonly erasedIds = new Set<string>();
  private readonly device: ReturnType<typeof deviceStore>;
  /** The tail of this session's cloud saves, run one at a time (US-11 AC2e). */
  /** Conversations this copy creates, each with the erase marks its question
   *  was asked under (US-11 AC2h), until a write whose merge checked it lands. */
  private readonly pending = new Map<string, ReadonlySet<string>>();
  private saving: Promise<unknown> = Promise.resolve();
  /** Each reply no written file has confirmed yet, and the changes no answer
   *  has said yet (chat-save.ts, US-15 AC86). Changed only through `note`. */
  private saves: { held: HeldReplies; unsaid: SaveChange[] } = { held: new Map(), unsaid: [] };

  private constructor(
    private readonly host: RecordHost,
    /** The cloud's loop; null on the device tier, written synchronously. */
    private readonly sync: SyncManager<ChatHistoryFile> | null,
    /** A fresh loop for one save: its document, with verify-after-write for a delete or an erase. */
    private readonly loop: ((doc: DocumentSpec<ChatHistoryFile>) => SyncManager<ChatHistoryFile>) | null,
    private file: ChatHistoryFile,
    private fenceSeen: string | null | typeof CLOSED,
  ) {
    this.device = sync ? null : deviceStore(host);
  }

  /** Load chat history from the host's store and return a ready session. */
  static async open(host: RecordHost): Promise<ChatSession> {
    const device = deviceStore(host);
    const ctx = contextOf(host);
    if (device) {
      // A page that may not write the device's files reads none either.
      if (device.closed()) return new ChatSession(host, null, null, migrateChatHistoryFile(null, ctx), CLOSED);
      // Read the content-free erase fence with the chat snapshot. It survives
      // a record removal and parses no health data.
      const fence = device.fence();
      const file = migrateChatHistoryFile(device.sync.readSync(CHAT_HISTORY_DOC.fileName).body, ctx);
      return new ChatSession(host, null, null, file, fence);
    }
    const opts = { now: () => contextOf(host).now };
    const sync = new SyncManager(host.store, ctx.deviceId, CHAT_HISTORY_DOC, opts);
    return new ChatSession(host, sync, (doc) => new SyncManager(host.store, ctx.deviceId, doc, opts), await sync.load(), null);
  }

  /** Live (non-deleted) conversation summaries, newest first. */
  listConversations(): ChatConversationSummary[] {
    this.refreshAfterDeviceErase();
    return liveOf(this.file).map(({ id, title, createdAt, updatedAt }) => ({ id, title, createdAt, updatedAt }));
  }

  /**
   * Read the stored file again and merge it into the working copy, after the
   * record's erase moved (US-11 AC2g): another device's erase tombstones then
   * replace the conversations this copy still holds live. Merged, not put in
   * place, so this page's own unsaved tombstones stay. Rejects when the read
   * fails. The device tier re-reads at its erase fence already.
   */
  async reload(): Promise<void> {
    this.refreshAfterDeviceErase();
    if (!this.sync) return;
    const stored = await this.sync.load();
    this.file = mergeChatHistoryFiles(this.file, stored, contextOf(this.host));
  }

  /** The erase markers this copy holds, sorted (US-11 AC2h). A transport
   *  takes them when a question is asked and hands them to recordExchange. */
  eraseMarks(): string[] {
    this.refreshAfterDeviceErase();
    return this.file.conversations.filter(isEraseMark).map((c) => c.id).sort();
  }

  getMessages(conversationId: string): ChatFileMessage[] {
    this.refreshAfterDeviceErase();
    const conv = this.file.conversations.find((c) => c.id === conversationId);
    // Read in merge order, so a file saved before the question-first rule
    // (US-52 AC6) reads right before its next save rewrites it.
    return conv && !conv.deleted ? mergeMessages(conv.messages, []) : [];
  }

  /**
   * Persist one chat exchange (the shared tail of both transports): mints the
   * message ids and timestamps, applies the title rule (first user message,
   * truncated, only when the conversation is new), creates the conversation if
   * needed, and saves; the save's merge enforces the cap.
   */
  async recordExchange(opts: {
    conversationId: string;
    /** True when this exchange started the conversation (sets the title). */
    isNew: boolean;
    userText: string;
    assistantText: string;
    /** Server-issued assistant message id, when there is one. */
    assistantMessageId?: string | null;
    /** A fallback or refusal line: stored so the dedup never re-serves it after a reload. */
    isFallback?: boolean;
    /** 'left': the reply's edits applied nowhere, since the person opened another conversation (US-15 AC92). */
    notSaved?: 'left';
    /** eraseMarks() when the question was asked. A conversation the stored
     *  file does not hold is then saved only if the file it is written into
     *  holds no other marker: an erase that began after the question, on any
     *  device (US-11 AC2h). */
    askedMarks?: readonly string[];
    /** The record's erase identity when the question was asked: a new
     *  conversation records it, a reply never changes it (US-11 AC11). */
    askedUnder?: string;
  }): Promise<SaveChange[] | 'closed'> {
    this.refreshAfterDeviceErase();
    // Erased while the answer was in flight. No id is minted here: with no
    // server id nothing names the reply, so nothing is said about it.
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
    if (existing?.deleted) return this.refuse(replyId); // tombstoned on another device — don't resurrect
    if (existing) {
      existing.messages = mergeMessages(existing.messages, messages);
      existing.updatedAt = now;
    } else {
      if (opts.askedMarks) this.pending.set(opts.conversationId, new Set(opts.askedMarks));
      this.file.conversations.push({
        id: opts.conversationId,
        title: opts.isNew ? cutText(opts.userText, 80) : 'Chat', // never half an emoji (US-15 AC26b)
        createdAt: now,
        updatedAt: now,
        ...(opts.askedUnder ? { under: opts.askedUnder } : {}),
        messages,
      });
    }
    if (!this.device?.closed()) this.note({ type: 'appended', id: replyId, conversationId: opts.conversationId });
    return (await this.persist()) === 'closed' ? 'closed' : this.said();
  }

  /** After a save rejected: the changes no answer has said yet, then every
   *  reply still held (US-15 AC86). */
  heldChanges(): SaveChange[] {
    return [...this.said(), ...saveTransition(this.saves.held, { type: 'write-failed' }).changes];
  }

  private note(e: SaveEvent): void {
    const { held, changes } = saveTransition(this.saves.held, e);
    this.saves = { held, unsaid: [...this.saves.unsaid, ...changes] };
  }

  /** The changes no answer has said yet, said once. */
  private said(): SaveChange[] {
    const { unsaid } = this.saves;
    this.saves = { ...this.saves, unsaid: [] };
    return unsaid;
  }

  /** A reply the session will not append: lost, never held. A closed page says nothing. */
  private refuse(id: string): SaveChange[] | 'closed' {
    if (!this.device?.closed()) this.note({ type: 'refused', id });
    return this.answer();
  }

  /** What a call that wrote nothing answers: a closed page says nothing. */
  private answer(): SaveChange[] | 'closed' {
    return this.device?.closed() ? 'closed' : this.said();
  }

  /** Every save's check of the pending conversations, in each attempt's
   *  merge: one the file read does not hold, under a marker its question was
   *  not asked under, is tombstoned in the file about to be written and in
   *  this copy. Returns the ids this merge held, settled once it is written. */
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

  /** Tombstone a conversation (monotonic — merge keeps it deleted everywhere). */
  async deleteConversation(conversationId: string): Promise<SaveChange[] | 'closed'> {
    this.refreshAfterDeviceErase();
    const conv = this.file.conversations.find((c) => c.id === conversationId);
    // A tombstone already in this copy may never have been stored (a failed
    // save), so a second press writes it again rather than reporting done (US-11 AC2f).
    if (!conv) return this.answer();
    tombstone(conv);
    return (await this.persist(true)) === 'closed' ? 'closed' : this.said();
  }

  /**
   * Erase every conversation for "delete all my data" (US-11 AC2). Tombstones,
   * not a blank file: the merge unions conversations by id, so an empty file
   * would be resurrected by any other device's copy. `deleted` is monotonic,
   * and the bumped `updatedAt` carries the blanked title through the "newer
   * side wins" rule — the title is the last of the user's own words here.
   */
  async eraseAll(): Promise<void> {
    this.refreshAfterDeviceErase();
    const now = new Date(this.host.clock.now()).toISOString();
    if (this.sync) {
      // The stored file too, not just this page's copy: another device may
      // have saved conversations since the open (US-11 AC2e). This page's are
      // tombstoned first, so if the read fails the next chat save still
      // sends them. The device reads during the synchronous save below.
      // Read first, then merge the copy as it is now: a save during the read replaces it.
      for (const conv of this.file.conversations) tombstone(conv);
      const stored = await this.sync.load();
      this.file = mergeChatHistoryFiles(this.file, stored, contextOf(this.host));
      // The marker: a reply to a question asked before it is not saved
      // (US-11 AC2h). Cloud only; the device tier's erase removes the file.
      this.file.conversations.push({ id: `${ERASE_MARK}${crypto.randomUUID()}`, title: '', createdAt: now, updatedAt: now, deleted: true, messages: [] });
    }
    for (const conv of this.file.conversations) tombstone(conv, now);
    // Every attempt's merge erases what it read too: a conversation another
    // device saved after the read above, or wrote over this one.
    await this.persist(true, (merged) => { for (const conv of liveOf(merged)) tombstone(conv, now); });
  }

  /** After a device erase, replace the entire stale working copy before
   *  appending new chat. Never merge pre-erase ids into the now-missing file.
   *  A page that may not write the device's files drops its copy when it
   *  closes and reads none while closed: it keeps in page memory only the
   *  turns it makes from then on, a follow-up in an open conversation
   *  included. It reopens, and reads the file again, when the write gate does,
   *  dropping those turns unsaved and unerased: reopening needs the log-off key
   *  cleared, which in practice clears the file too. */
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

  /** Every save. A write that gets through settles the held replies against
   *  what it sent, taken as its merge finished; a failure rejects and leaves
   *  them held. */
  private async persist(deleted = false, erase?: MergeStep): Promise<'written' | 'closed' | 'empty'> {
    let held: string[] = [];
    const step: MergeStep = (merged, remote) => {
      erase?.(merged, remote);
      held = this.checkPending(merged, remote);
    };
    if (this.sync) {
      // One save at a time: on Drive a write checks, then uploads, so a save
      // still on its way could land after an erase's or a delete's verified
      // write. Each waits for the one before, a failed one too.
      const doc = deleted ? checkedDoc(step) : steppedDoc(step);
      // The merged file shares objects with the working copy, which a reply
      // can change during the upload: settle by what each attempt's merge
      // sent, after the cap. The last attempt's is the one written.
      let sent: WrittenFile = new Map();
      const loop = this.loop!({ ...doc, merge: (local, base, ctx) => {
        const merged = doc.merge(local, base, ctx);
        sent = writtenOf(merged);
        return merged;
      } });
      const run = this.saving.then(() => loop.save(this.file));
      this.saving = run.catch(() => undefined);
      const result = await run;
      for (const id of held) this.pending.delete(id); // the last attempt's merge is the one written
      this.note({ type: 'written', file: sent });
      // Merged in, never put in place: a delete made while this save was in
      // the air lives only in the working copy (US-11 AC2b).
      const ctx = contextOf(this.host);
      this.file = mergeChatHistoryFiles(this.file, result.file, ctx);
      return 'written';
    }
    const { sync, closed } = this.device!;
    if (closed()) return 'closed'; // neither read nor written: the turn stays on this page only
    // Not SyncManager.save: its read and write are awaited, and an erase that
    // lands between them would let this pre-erase snapshot be written back.
    // No await between checking the erase fence, merging and writing.
    for (let attempt = 0; ; attempt++) {
      this.refreshAfterDeviceErase();
      const { body, version } = sync.readSync(CHAT_HISTORY_DOC.fileName);
      const ctx = contextOf(this.host);
      const merged = mergeWithinCap(this.file, migrateChatHistoryFile(body, ctx), ctx, step);
      // Another tab may have saved chat since open or cleared it before a retry.
      // Only the merged copy tells us whether there is anything to erase.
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

function contextOf(host: RecordHost): SyncContext {
  return { deviceId: host.deviceId(), now: new Date(host.clock.now()).toISOString() };
}
