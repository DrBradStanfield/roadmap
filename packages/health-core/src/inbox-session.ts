import { consentMatches, transition, waiting, type Action, type InboxState, type Live, type Original, type Originals } from './cloud-inbox';
import { documentKey } from './document-rows';
import { eraseIdentityOf } from './erase-identity';
import { inboxReview } from './inbox-review';
import { localDay } from './record-time';
import type { LabAnswer } from './upload-answer';
import { fileVerdict, type UploadPlatform } from './upload-rules';
import { UPLOAD_EXTRACTION } from './upload-schema';

type Book = Extract<InboxState, { book: unknown }>['book'];
type File = Extract<InboxState, { phase: 'checking' }>['file'];
type Read = (LabAnswer & { pages?: { count: number; truncated: boolean } })
  | { failure: 'offline' | 'daily_limit' | 'unreadable' };
export interface InboxPorts {
  platform: UploadPlatform;
  live(): Live | null;
  now(): string;
  list(account: string, cursor?: string): Promise<{ files: File[]; cursor?: string }>;
  download(account: string, id: string, rev?: string): Promise<Original | 'missing' | 'uploading' | 'failed-download' | 'offline'>;
  hash(bytes: Uint8Array): Promise<string>;
  read(account: string, file: File, original: Original, options: { inbox: true; current: () => boolean }): Promise<Read>;
  // Device-wide lock. A restore only recovers a claim once its reader has left.
  exclusive(work: () => Promise<void>): Promise<void>;
  load(): Promise<unknown>;
  revision(): string; // Fresh across sessions, including after clear.
  store(book: Book, previousRevision: string | null): Promise<boolean>;
  clear(): Promise<void>;
}

type Command = 'enable' | 'open' | 'press' | 'show' | 'closed' | 'declined' | 'acknowledge' | Extract<Action, { type: 'saved' }>;

export class InboxSession {
  private state: InboxState = { phase: 'loading' };
  private pending?: Promise<void>;
  private writing?: Promise<boolean>;
  constructor(private readonly io: InboxPorts) {}

  async end(type: 'off' | 'logout' | 'erase' = 'off') {
    this.state = transition(this.state, { type });
    await this.writing?.catch(() => {});
    try { await this.io.clear(); }
    catch { this.state = { phase: 'clearFailed' }; }
  }

  get snapshot(): InboxState {
    const live = this.io.live();
    if (!live && this.state.phase === 'off') return { phase: 'loading' };
    if ('book' in this.state || this.state.phase === 'storageError') {
      if (!live) return { phase: 'loading' };
      if (!consentMatches(this.state, live)) void this.end();
    }
    return this.state;
  }

  get review() {
    const s = this.snapshot;
    return s.phase === 'reviewing' ? inboxReview(s) : null;
  }

  private current = () => 'book' in this.snapshot;

  private async load(action: 'open' | 'show' | 'conflict') {
    const live = this.io.live();
    const enabled = 'book' in this.state;
    if (this.state.phase === 'stopped') return;
    this.state = { phase: 'loading' };
    if (!live) return;
    const before = this.state;
    const erase = eraseIdentityOf(live.record);
    let stored;
    try { stored = await this.io.load(); }
    catch { if (this.state === before) this.state = { phase: 'loadFailed' }; return; }
    const current = this.io.live();
    if (!current || this.state !== before) return;
    if (current.account !== live.account || eraseIdentityOf(current.record) !== erase) return this.end();
    if ((action === 'conflict' || enabled) && stored == null) { this.state = { phase: 'stopped' }; return; }
    const next = transition(before, { type: 'restore', stored, from: before, ...current });
    if (next.phase === 'stopped' && action !== 'conflict') return this.end();
    this.state = next;
    if (action !== 'conflict' && 'book' in next && next.book.kind === 'listed') {
      const prior = stored as typeof next.book;
      if (next.book.entries.some((e, i) => e.status !== prior.entries[i].status)) await this.store(next.book.revision);
      await this.step({ type: action });
    }
  }

  private async store(previous: string | null) {
    const s = this.state;
    if (!('book' in s)) return;
    const book = { ...s.book, revision: this.io.revision() };
    this.state = { ...s, book } as InboxState;
    try {
      this.writing = Promise.resolve().then(() => this.io.store(book, previous));
      if (!await this.writing && this.current()) await this.load('conflict');
    } catch {
      if (!this.current()) return;
      this.state = transition(s, { ...this.io.live()!, type: s.phase === 'claiming' ? 'failed' : 'storeFailed', from: s });
    }
  }

  private async step(action: Action) {
    const from = this.snapshot, live = this.io.live();
    if (!live || from !== this.state) return;
    const next = transition(from, { ...action, from, ...live, day: localDay(this.io.now()) });
    this.state = next;
    if ('book' in next && (!('book' in from) || next.book !== from.book))
      await this.store('book' in from ? from.book.revision : null);
  }

  async run(command: Command) {
    if (this.pending && command !== 'acknowledge') return;
    const task = (this.pending ?? Promise.resolve()).then(async () => {
      const s = this.snapshot;
      if (command === 'open' && s.phase === 'clearFailed') return this.end();
      if ((command === 'open' && ['loading', 'loadFailed', 'off', 'paused', 'idle', 'waiting'].includes(s.phase))
        || (command === 'show' && s.phase === 'waiting')) await this.io.exclusive(() => this.load(command));
      else await this.step(typeof command === 'string' ? { type: command } : command);
      while (this.current()) {
        const state = this.state;
        switch (state.phase) {
          case 'initial': case 'listing': {
            const page = await this.io.list(state.book.account, state.cursor).catch(() => null);
            if (!page) return this.step({ type: 'failed' });
            await this.step({ type: 'page', files: page.files, more: !!page.cursor, cursor: page.cursor });
            break;
          }
          case 'checking': await this.io.exclusive(() => this.check(state.book.account, state.file)); break;
          case 'preparing': await this.prepare(state); break;
          default: return;
        }
      }
    });
    this.pending = task;
    try { await task; } finally {
      if (!this.io.live() && 'book' in this.state) this.state = { phase: 'loading' };
      if (this.pending === task) this.pending = undefined;
    }
  }

  private async download(account: string, id: string, rev?: string) {
    try {
      const original = await this.io.download(account, id, rev);
      if (typeof original === 'string') return original;
      if (!this.current() || original.id !== id) return 'failed-download';
      const sha256 = documentKey(await this.io.hash(original.bytes));
      return /^sha256-[a-f0-9]{64}$/.test(sha256) ? { original, sha256 } : 'failed-download';
    } catch { return 'failed-download' as const; }
  }

  private async prepare({ book }: { book: Extract<Book, { kind: 'listed' }> }) {
    const originals: Originals = {}, changed: string[] = [];
    for (const { file, sha256 } of waiting(book)) {
      const got = await this.download(book.account, file.id);
      if (!this.current()) return;
      if (got === 'missing') originals[sha256] = false;
      else if (typeof got !== 'string') {
        if (got.sha256 === sha256) originals[sha256] = got.original;
        else changed.push(sha256);
      }
    }
    await this.step({ type: 'prepared', originals, changed });
  }

  private async check(account: string, file: File) {
    if (!this.current()) return;
    if (fileVerdict({ name: file.name, bytes: file.size, platform: this.io.platform }) !== 'keep')
      return this.step({ type: 'unreadable' });
    const got = await this.download(account, file.id, file.rev);
    if (!this.current()) return;
    if (typeof got === 'string') return this.step({ type: got === 'offline' ? 'refused' : got === 'uploading' ? got : 'failed' });
    const { original, sha256 } = got;
    await this.step({ type: 'downloaded', id: original.id, rev: original.rev, sha256 });
    if (this.snapshot.phase !== 'claiming') return;
    await this.step({ type: 'claimed' });
    if (!this.current() || this.state.phase !== 'sending') return;
    const answer = await this.io.read(account, file, original, { inbox: true, current: this.current })
      .catch(() => ({ failure: 'network' as const }));
    if (!this.current()) return;
    if ('failure' in answer) {
      switch (answer.failure) {
        case 'rate_limit': case 'daily_limit': case 'inbox_limit':
          return this.step({ type: 'refused', limitedDay: localDay(this.io.now()) });
        case 'app_refused': case 'cannot_attest': case 'attest_failed':
        case 'key_refused': case 'key_rate_limit': case 'no_credit':
        case 'busy': case 'offline': return this.step({ type: 'refused' });
        case 'unreadable': return this.step({ type: 'unreadable' });
        default: return this.step({ type: 'failed' });
      }
    }
    const extraction = UPLOAD_EXTRACTION.safeParse(answer.extraction);
    if (!extraction.success) return this.step({ type: 'failed' });
    await this.step({ type: 'results', result: {
      extraction: extraction.data, at: this.io.now(), bytes: original.bytes.length,
      pages: answer.pages ?? null,
    } });
  }
}
