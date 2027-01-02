import { consentMatches, ledger, transition, waiting, type Action, type Consent, type InboxState, type Live, type Original, type Originals, type Stored } from './cloud-inbox';
import { documentKey } from './document-rows';
import { eraseIdentityOf } from './erase-identity';
import { inboxReview } from './inbox-review';
import { localDay } from './record-time';
import type { LabAnswer } from './upload-answer';
import type { UploadPlatform } from './upload-rules';
import { UPLOAD_EXTRACTION } from './upload-schema';

type File = Extract<InboxState, { phase: 'checking' }>['file'];
type Read = (LabAnswer & { pages?: { count: number; truncated: boolean } | undefined })
  | { failure: 'timeout' | 'dropped' | 'unreachable' | 'offline' | 'daily_limit' | 'unreadable' };
// Longer than the server's own retries, so a slow report is not cut off and paid for twice.
export const READ_TIMEOUT_MS = 180_000;
export interface InboxPorts {
  platform: UploadPlatform;
  changed?(): void;
  usage?(name: 'inbox_enabled' | 'inbox_saved' | 'inbox_read', metadata?: { count: number; screeningsOffered?: number; screeningsSaved?: number }): void;
  write(value: boolean, erase: string): boolean;
  agreed(): boolean;
  create(account: string): Promise<void>;
  live(): Live | null;
  now(): string;
  list(account: string, cursor?: string): Promise<{ files: File[]; cursor?: string | undefined; missing?: true }>;
  download(account: string, id: string, rev?: string): Promise<Original | 'missing' | 'uploading' | 'failed-download' | 'offline'>;
  hash(bytes: Uint8Array): Promise<string>;
  // Enforce timeoutMs. A background interruption is dropped, never timeout.
  read(account: string, file: File, original: Original, options: { inbox: true; timeoutMs: number; current: () => boolean; permitted: () => Promise<boolean> }): Promise<Read>;
  // Return false immediately when another check holds the device lock.
  exclusive(work: () => Promise<void>): Promise<boolean>;
  openReview(event: ReturnType<typeof inboxReview>, originals: Originals): boolean;
  discardReview(): void;
  load(): Promise<unknown>;
  revision(): string; // Fresh across sessions, including after clear.
  store(book: Stored, previousRevision: string | null): Promise<boolean>;
  clear(consent: Consent | null): Promise<void>; // null deletes whatever is stored, even a damaged list.
}

type Command = 'enable' | 'open' | 'switch' | 'show' | 'closed' | 'declined' | 'acknowledge' | Extract<Action, { type: 'saved' }>;

export class InboxSession {
  private state: InboxState = { phase: 'loading' };
  private pending?: Promise<void> | undefined;
  private writing?: Promise<boolean> | undefined;
  constructor(private readonly io: InboxPorts) {}

  async end(type: 'off' | 'logout' | 'erase' = 'erase') {
    const s = this.state;
    const live = this.io.live();
    const pin = type === 'logout' ? null : 'book' in s ? s.book : 'account' in s ? s : s.phase === 'clearFailed' ? s.consent :
      live && { account: live.account, erase: eraseIdentityOf(live.record) };
    this.state = transition(s, { type });
    if (s.phase === 'reviewing') this.io.discardReview();
    if (type === 'off' && !live) this.state = { phase: 'storageError' };
    else if (type === 'off' && pin && live && consentMatches(pin, live)) this.write(false, pin);
    if (this.writing) await this.writing.catch(() => {});
    if (pin || type === 'logout' || s.phase === 'clearFailed') await this.clear(pin);
  }

  private write(value: boolean, { account, erase }: Consent) {
    try {
      if (this.io.write(value, erase) && this.io.live()?.record.profile.inbox === value) {
        if (value) this.io.usage?.('inbox_enabled');
        else this.state = { phase: 'off', account, erase };
        return true;
      }
    } catch { /* Show the storage error below. */ }
    this.state = { phase: 'storageError', account, erase };
    return false;
  }

  private async clear(consent: Consent | null) {
    try { await this.io.clear(consent); return true; }
    catch { this.state = { phase: 'clearFailed', consent }; return false; }
  }

  get snapshot(): InboxState {
    const s = this.state, live = this.io.live();
    if (!('book' in s || 'account' in s)) return s;
    if (!live) return { phase: 'loading' };
    const pin = 'book' in s ? s.book : s, value = live.record.profile.inbox ?? undefined;
    if (!consentMatches(pin, live)) void this.end();
    else if ('book' in s && value !== true) {
      void this.end();
      this.state = { phase: value === false ? 'off' : 'quiet', account: pin.account, erase: pin.erase };
    } else if (s.phase === 'asking' || s.phase === 'off' || s.phase === 'quiet' || s.phase === 'looking') {
      const expected = s.phase === 'off' || s.phase === 'asking' && s.manual ? false : undefined;
      if (value !== expected) this.state = { phase: value === false ? 'off' : 'loading', account: pin.account, erase: pin.erase };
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
    const current = this.io.live();
    if (!current || this.snapshot !== from) return;
    if ('book' in prior && stored == null) { this.state = { phase: 'stopped' }; return; }
    const book = ledger.safeParse(stored).data;
    if (stored != null && (current.record.profile.inbox !== true || !book || !consentMatches(book, current))) {
      if (!await this.clear(null) || this.state !== from) return;
      stored = null;
    }
    await this.step({ type: 'restore', stored });
  }

  private async step(action: Action) {
    let from = this.snapshot;
    try {
      for (let i = 0; i < 4; i++) {
        if (i || action.type === 'downloaded' || action.type === 'prepared') {
          const fresh = await this.fresh();
          if (!fresh) return;
          if (action.type === 'restore') {
            action = { type: 'restore', stored: fresh };
            this.state = from;
          } else if ('book' in from) from = this.state = { ...from, book: fresh };
          else return;
        }
        const live = this.io.live();
        if (!live || from !== this.state) return;
        const next = this.state = transition(from, { ...action, from, ...live, day: localDay(this.io.now()) });
        if (!('book' in next)) return;
        const prior = 'book' in from ? from.book : action.type === 'restore' ? action.stored as Stored : null;
        if (prior === next.book || (action.type === 'restore' && prior && prior.entries.length === next.book.entries.length &&
          next.book.entries.every((e, j) => {
            const entry = prior.entries[j];
            if (!entry) throw new Error('Expected matching inbox entry');
            return e.status === entry.status;
          }))) return;
        const book = { ...next.book, revision: this.io.revision() };
        this.state = { ...next, book } as InboxState;
        this.writing = Promise.resolve().then(() => this.io.store(book, prior?.revision ?? null));
        if (await this.writing) {
          if (action.type === 'results') this.io.usage?.('inbox_read', { count: 1 });
          if (action.type === 'saved') {
            const { values, documents, labScreenings = 0, screeningsOffered } = action.outcome;
            this.io.usage?.('inbox_saved', { count: values + documents + labScreenings,
              ...(screeningsOffered && { screeningsOffered }), ...(labScreenings && { screeningsSaved: labScreenings }) });
          }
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
      if ((command === 'open' && ['loading', 'loadFailed', 'off', 'quiet', 'idle', 'waiting'].includes(s.phase))
        || (command === 'show' && s.phase === 'waiting')) await this.load();
      const loaded = this.snapshot;
      const adopt = command === 'open' && loaded.phase === 'quiet' || command === 'switch' && loaded.phase === 'off';
      if (command === 'enable' && (loaded.phase === 'asking' || loaded.phase === 'quiet') ||
        adopt && loaded.erase === '[0,null]' && this.io.agreed()) {
        if (!this.write(true, loaded)) return;
        this.state = { phase: 'loading' };
        await this.load();
        command = 'open';
      } else if (command === 'enable') return;
      await this.step(typeof command === 'string' ? { type: command } : command);
      const next = this.snapshot;
      if (next.phase === 'preparing') { this.io.changed?.(); await this.prepare(next); }
      if ((next.phase === 'looking' || next.phase === 'listing' || next.phase === 'checking') && !await this.io.exclusive(() => this.check())) {
        if (next.phase === 'checking') await this.load();
        else await this.step({ type: 'failed' });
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
    for (;;) {
      this.io.changed?.();
      const s = this.snapshot;
      if (s.phase === 'checking') await this.send(s.book.account, s.file);
      else if (s.phase === 'looking' || s.phase === 'listing') {
        const account = 'book' in s ? s.book.account : s.account;
        const page = await this.io.list(account, s.cursor).catch(() => null);
        if (this.snapshot !== s) return;
        if (!page) return this.step({ type: 'failed' });
        if (page.missing) {
          try { await this.io.create(account); } catch { return this.step({ type: 'failed' }); }
        }
        await this.step({ type: 'page', files: page.files, platform: this.io.platform, more: !!page.cursor, cursor: page.cursor });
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

  private async prepare({ book }: { book: Stored }) {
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

  private async fresh() {
    const fresh = ledger.safeParse(await this.io.load()).data;
    if (!this.current()) return;
    if (fresh && consentMatches(fresh, this.io.live()!)) return fresh;
    this.state = { phase: 'stopped' };
    return undefined;
  }

  private async send(account: string, file: File) {
    const got = await this.download(account, file.id, file.rev);
    if (!this.current()) return;
    if (typeof got === 'string') return this.step({ type: got === 'offline' ? 'refused' : got === 'uploading' ? got : 'failed' });
    const { original, sha256 } = got;
    await this.step({ type: 'downloaded', id: original.id, rev: original.rev, sha256 });
    if (this.snapshot.phase !== 'sending') return;
    let answer: Read;
    this.io.changed?.();
    try {
      if (!await this.fresh()) return;
      answer = await this.io.read(account, file, original, { inbox: true, current: this.current, permitted: async () => !!await this.fresh(), timeoutMs: READ_TIMEOUT_MS });
    }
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
