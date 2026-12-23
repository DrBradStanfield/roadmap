import { consentMatches, ledger, transition, waiting, type Action, type Consent, type InboxState, type Live, type Original, type Originals } from './cloud-inbox';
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
  | { failure: 'timeout' | 'dropped' | 'unreachable' | 'offline' | 'daily_limit' | 'unreadable' };
// Longer than the server's own retries, so a slow report is not cut off and paid for twice.
export const READ_TIMEOUT_MS = 180_000;
export interface InboxPorts {
  platform: UploadPlatform;
  changed?(): void;
  usage?(name: 'inbox_enabled' | 'inbox_saved' | 'inbox_read', metadata?: { count: number }): void;
  create?(account: string): Promise<void>;
  live(): Live | null;
  now(): string;
  list(account: string, cursor?: string): Promise<{ files: File[]; cursor?: string }>;
  download(account: string, id: string, rev?: string): Promise<Original | 'missing' | 'uploading' | 'failed-download' | 'offline'>;
  hash(bytes: Uint8Array): Promise<string>;
  // Enforce timeoutMs. A background interruption is dropped, never timeout.
  read(account: string, file: File, original: Original, options: { inbox: true; timeoutMs: number; current: () => boolean }): Promise<Read>;
  // Return false immediately when another check holds the device lock.
  exclusive(work: () => Promise<void>): Promise<boolean>;
  openReview(event: ReturnType<typeof inboxReview>, originals: Originals): boolean;
  discardReview(): void;
  load(): Promise<unknown>;
  revision(): string; // Fresh across sessions, including after clear.
  store(book: Book, previousRevision: string | null): Promise<boolean>;
  clear(consent: Consent | null): Promise<void>; // null deletes whatever is stored, even a damaged list.
}

type Command = 'enable' | 'open' | 'press' | 'show' | 'closed' | 'declined' | 'acknowledge' | Extract<Action, { type: 'saved' }>;

export class InboxSession {
  private state: InboxState = { phase: 'loading' };
  private pending?: Promise<void>;
  private writing?: Promise<boolean>;
  constructor(private readonly io: InboxPorts) {}

  async end(type: 'off' | 'logout' | 'erase' = 'off') {
    const s = this.state;
    if (s.phase === 'stopped' && type !== 'logout') return;
    const pin = type === 'logout' ? null : 'book' in s ? s.book : 'account' in s ? s : s.phase === 'clearFailed' ? s.consent : null;
    this.state = transition(s, { type });
    if (s.phase === 'reviewing') this.io.discardReview();
    if (this.writing) await this.writing.catch(() => {});
    await this.clear(pin && { account: pin.account, erase: pin.erase });
  }

  private async clear(consent: Consent | null) {
    try { await this.io.clear(consent); return true; }
    catch { this.state = { phase: 'clearFailed', consent }; return false; }
  }

  get snapshot(): InboxState {
    const live = this.io.live();
    if (!live && this.state.phase === 'off') return { phase: 'loading' };
    if ('book' in this.state || this.state.phase === 'storageError') {
      if (!live) return { phase: 'loading' };
      if (!consentMatches('book' in this.state ? this.state.book : this.state, live)) void this.end();
    }
    return this.state;
  }

  private current = () => 'book' in this.snapshot;

  private async load() {
    const live = this.io.live(), prior = this.state;
    if (!live || prior.phase === 'stopped') return;
    const account = live.account, erase = eraseIdentityOf(live.record);
    const from: InboxState = this.state = { phase: 'loading', account, erase };
    let stored;
    try { stored = await this.io.load(); }
    catch { if (this.state === from) this.state = { phase: 'loadFailed' }; return; }
    if (this.state !== from) return;
    const current = this.io.live();
    if (!current) return;
    if (current.account !== account || eraseIdentityOf(current.record) !== erase) return this.end();
    if ('book' in prior && stored == null) { this.state = { phase: 'stopped' }; return; }
    const book = ledger.safeParse(stored).data;
    if (!('book' in prior) && stored != null && !(book && consentMatches(book, current))) {
      if (!await this.clear(null) || this.state !== from) return;
      stored = null;
    }
    await this.step({ type: 'restore', stored });
  }

  private async step(action: Action) {
    let from = this.snapshot;
    if (action.type === 'press' && from.phase === 'idle')
      action.hashes = new Set(from.book.entries.filter(e => e.status === 'backlog').map(e => e.file.contentHash));
    try {
      for (let i = 0; i < 4; i++) {
        if (i || action.type === 'downloaded' || action.type === 'prepared') {
          const fresh = ledger.safeParse(await this.io.load()).data;
          if (!this.current()) return;
          if (!fresh || !consentMatches(fresh, this.io.live()!)) {
            this.state = { phase: 'stopped' };
            return;
          }
          if (!('book' in from) || fresh.kind !== from.book.kind) {
            from = this.state = { phase: 'loading' };
            action = { type: 'restore', stored: fresh };
          } else from = this.state = { ...from, book: fresh } as InboxState;
        }
        const live = this.io.live();
        if (!live || from !== this.state) return;
        const next = this.state = transition(from, { ...action, from, ...live, day: localDay(this.io.now()) });
        if (!('book' in next)) return;
        const prior = 'book' in from ? from.book : action.type === 'restore' ? action.stored as Book : null;
        if (prior === next.book || (action.type === 'restore' && (prior?.kind !== 'listed' ||
          next.book.kind !== 'listed' || next.book.entries.every((e, j) => e.status === prior.entries[j].status)))) return;
        const book = { ...next.book, revision: this.io.revision() };
        this.state = { ...next, book } as InboxState;
        this.writing = Promise.resolve().then(() => this.io.store(book, prior?.revision ?? null));
        if (await this.writing) {
          if (action.type === 'enable') this.io.usage?.('inbox_enabled');
          if (action.type === 'results') this.io.usage?.('inbox_read', { count: 1 });
          if (action.type === 'saved') this.io.usage?.('inbox_saved', { count: action.outcome.values + action.outcome.documents });
          return;
        }
        if (!this.current()) return;
      }
    } catch { /* Report a failed device read or write below. */ }
    finally { this.writing = undefined; }
    const s = this.state;
    if (this.current()) this.state = transition(s, { ...this.io.live()!, type: 'storeFailed', from: s });
  }

  async run(command: Command) {
    if (this.pending && command !== 'acknowledge') return;
    const task = (this.pending ?? Promise.resolve()).then(async () => {
      const s = this.snapshot;
      if (command === 'open' && s.phase === 'clearFailed') return this.end();
      if ((command === 'open' && ['loading', 'loadFailed', 'off', 'paused', 'idle', 'waiting'].includes(s.phase))
        || (command === 'show' && s.phase === 'waiting')) await this.load();
      await this.step(typeof command === 'string' ? { type: command } : command);
      const next = this.snapshot;
      if (next.phase === 'preparing') { this.io.changed?.(); await this.prepare(next); }
      if (next.phase === 'initial' || next.phase === 'listing' || next.phase === 'checking') {
        if (!await this.io.exclusive(() => this.check())) {
          if (next.phase === 'checking') await this.load();
          else await this.step({ type: 'failed' });
        }
      }
      const review = this.snapshot;
      if (review.phase === 'reviewing' && s.phase !== 'reviewing' && !this.io.openReview(inboxReview(review), review.originals))
        await this.step({ type: 'closed' });
    });
    this.pending = task;
    try { await task; } finally {
      if (!this.io.live() && 'book' in this.state) {
        if (this.state.phase === 'reviewing') this.io.discardReview();
        this.state = { phase: 'loading' };
      }
      if (this.pending === task) this.pending = undefined;
    }
  }

  private async check() {
    while (this.current()) {
      this.io.changed?.();
      const s = this.state;
      if (s.phase === 'checking') await this.send(s.book.account, s.file);
      else if (s.phase === 'initial' || s.phase === 'listing') {
        if (s.phase === 'initial' && !s.cursor && this.io.create) {
          try { await this.io.create(s.book.account); } catch { return this.step({ type: 'failed' }); }
          if (!this.current()) return;
        }
        const page = await this.io.list(s.book.account, s.cursor).catch(() => null);
        if (!page) return this.step({ type: 'failed' });
        await this.step({ type: 'page', files: page.files, more: !!page.cursor, cursor: page.cursor });
      } else return;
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

  private async send(account: string, file: File) {
    if (fileVerdict({ name: file.name, bytes: file.size, platform: this.io.platform }) !== 'keep')
      return this.step({ type: 'unreadable' });
    const got = await this.download(account, file.id, file.rev);
    if (!this.current()) return;
    if (typeof got === 'string') return this.step({ type: got === 'offline' ? 'refused' : got === 'uploading' ? got : 'failed' });
    const { original, sha256 } = got;
    await this.step({ type: 'downloaded', id: original.id, rev: original.rev, sha256 });
    if (this.snapshot.phase !== 'sending') return;
    let answer: Read;
    this.io.changed?.();
    try { answer = await this.io.read(account, file, original, { inbox: true, current: this.current, timeoutMs: READ_TIMEOUT_MS }); }
    catch { return this.step({ type: 'refused' }); }
    if (!this.current()) return;
    if ('failure' in answer) {
      switch (answer.failure) {
        case 'rate_limit': case 'daily_limit': case 'inbox_limit':
          return this.step({ type: 'refused', limitedDay: localDay(this.io.now()) });
        case 'server_error': return this.step({ type: 'refused', attempted: true });
        case 'unreadable': case 'too_large': return this.step({ type: 'unreadable' });
        case 'refused': case 'too_long': case 'timeout': return this.step({ type: 'failed' });
        case 'network':
          if (answer.detail && 'network' in answer.detail && answer.detail.network === 'timeout') return this.step({ type: 'failed' });
      }
      return this.step({ type: 'refused' });
    }
    const extraction = UPLOAD_EXTRACTION.safeParse(answer.extraction);
    if (!extraction.success) return this.step({ type: 'refused', attempted: true });
    await this.step({ type: 'results', result: {
      extraction: extraction.data, at: this.io.now(), bytes: original.bytes.length,
      pages: answer.pages ?? null,
    } });
  }
}
