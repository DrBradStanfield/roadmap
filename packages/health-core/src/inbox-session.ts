import { consentMatches, transition, type Action, type InboxState, type Live, type Original } from './cloud-inbox';
import { eraseIdentityOf } from './erase-identity';
import { inboxReview, saveInbox, type InboxSave } from './inbox-review';
import { localDay } from './record-time';
import type { LabAnswer } from './upload-answer';
import { NO_CHOICES, type ChoiceChange } from './upload-choices';
import { reviewedWrites } from './upload-review';
import { UPLOAD_EXTRACTION } from './upload-schema';

type Book = Extract<InboxState, { book: unknown }>['book'];
type File = Extract<InboxState, { phase: 'checking' }>['file'];
type Read = (LabAnswer & { pages?: { count: number; truncated: boolean } })
  | { failure: 'offline' | 'daily_limit' | 'unreadable' };
export interface InboxPorts extends InboxSave {
  live(): Live;
  now(): string;
  list(cursor?: string): Promise<{ files: File[]; cursor?: string }>;
  download(id: string, rev?: string): Promise<Original | 'missing' | 'uploading' | 'failed-download' | 'offline'>;
  hash(bytes: Uint8Array): Promise<string>;
  read(file: File, original: Original, options: { inbox: true; current: () => boolean }): Promise<Read>;
  load(): Promise<unknown>;
  // The device checks current at the write and resolves only after the write lands.
  store(book: Book, current: () => boolean): Promise<void>;
  clear(): void;
}

type Command = 'enable' | 'open' | 'press' | 'show' | 'close' | 'decline' | 'save' | 'acknowledge'
  | { id: string; change: ChoiceChange };

export class InboxSession {
  private state: InboxState = { phase: 'off' };
  private running = false;
  constructor(private readonly io: InboxPorts) {}

  end(type: 'off' | 'logout' | 'erase' = 'off') {
    this.state = transition(this.state, { type });
    this.io.clear();
  }

  get snapshot(): InboxState {
    if ('book' in this.state && !consentMatches(this.state, this.io.live())) this.end();
    return this.state;
  }

  get review() {
    const s = this.snapshot;
    return s.phase === 'reviewing' ? inboxReview(s.book, this.io.platform, this.io.live().record, this.io.now()) : null;
  }

  private move(action: Action) {
    this.state = transition(this.state, { ...action, from: this.state, ...this.io.live(), day: localDay(this.io.now()) });
  }

  private async step(action: Action) {
    const before = this.state;
    this.move(action);
    const next = this.state;
    if (!('book' in next) || ('book' in before && before.book === next.book)) return;
    try {
      await this.io.store(next.book, this.current);
    } catch (error) {
      if (!this.current()) return;
      if (next.phase !== 'claiming') throw error;
      this.move({ type: 'failed' });
    }
  }

  private current = () => 'book' in this.snapshot;

  async run(command: Command) {
    if (this.running) return;
    this.running = true;
    try {
      const before = this.snapshot;
      if (before.phase === 'stopped') return;
      if (command === 'open' && before.phase === 'off') {
        const { account, record } = this.io.live();
        const erase = eraseIdentityOf(record);
        const stored = await this.io.load();
        if (this.snapshot !== before) return;
        const live = this.io.live();
        if (account !== live.account || erase !== eraseIdentityOf(live.record)) return this.end();
        if (stored == null) return;
        await this.step({ type: 'restore', stored });
        if (this.state.phase === 'stopped') return this.end();
        if (!this.current()) return;
        await this.step({ type: 'open' });
      } else if (typeof command === 'object') {
        await this.step({ type: 'chose', ...command, now: this.io.now() });
      } else if (command === 'save') {
        const shown = this.review;
        if (shown) await this.step({ type: 'save', reviewed: reviewedWrites(shown.review) });
      } else if (command === 'decline') await this.step({ type: 'decline', all: true });
      else await this.step({ type: command });
      if (this.state !== before || before.phase === 'initial') await this.drive();
    } finally {
      this.running = false;
    }
  }

  private async drive() {
    while (this.current()) {
      const s = this.state;
      switch (s.phase) {
        case 'initial': case 'listing': {
          const page = await this.io.list(s.cursor).catch(() => null);
          if (!this.current()) return;
          if (!page) return this.step({ type: 'failed' });
          await this.step({ type: 'page', files: page.files, more: !!page.cursor, cursor: page.cursor });
          break;
        }
        case 'checking':
          await this.check(s.file);
          break;
        case 'saving':
          await this.verify(s.review);
          break;
        case 'keeping': {
          const landed = await saveInbox(this.io, s, this.io.live().record, this.io.now(), this.current)
            .catch(() => false);
          if (this.current()) await this.step({ type: landed ? 'landed' : 'failed' });
          break;
        }
        default: return;
      }
    }
  }

  private async check(file: File) {
    const original = await this.io.download(file.id, file.rev).catch(() => 'failed-download' as const);
    if (!this.current()) return;
    if (typeof original === 'string') return this.step({ type: original === 'uploading' ? 'uploading' : 'refused' });
    const sha256 = await this.io.hash(original.bytes).catch(() => null);
    if (!this.current()) return;
    if (!sha256) return this.step({ type: 'refused' });
    await this.step({ type: 'downloaded', id: original.id, rev: original.rev, sha256 });
    if (this.snapshot.phase !== 'claiming') return;
    await this.step({ type: 'claimed' });
    if (!this.current() || this.state.phase !== 'sending') return;
    const answer = await this.io.read(file, original, { inbox: true, current: this.current })
      .catch(() => ({ failure: 'network' as const }));
    if (!this.current()) return;
    if ('failure' in answer) {
      switch (answer.failure) {
        case 'rate_limit': case 'daily_limit': case 'inbox_limit':
          return this.step({ type: 'refused', limitedDay: localDay(this.io.now()) });
        case 'busy': case 'offline': return this.step({ type: 'refused' });
        case 'unreadable': return this.step({ type: 'unreadable' });
        default: return this.step({ type: 'failed' });
      }
    }
    const extraction = UPLOAD_EXTRACTION.safeParse(answer.extraction);
    if (!extraction.success) return this.step({ type: 'failed' });
    await this.step({ type: 'results', result: {
      extraction: extraction.data, at: this.io.now(), bytes: original.bytes.length,
      pages: answer.pages ?? null, choices: NO_CHOICES,
    } });
  }

  private async verify(review: { file: File }) {
    const original = await this.io.download(review.file.id).catch(() => 'failed-download' as const);
    if (!this.current()) return;
    if (original === 'missing') return this.step({ type: 'missing' });
    if (typeof original === 'string' || original.id !== review.file.id) return this.step({ type: 'failed' });
    const sha256 = await this.io.hash(original.bytes).catch(() => null);
    if (!this.current()) return;
    if (!sha256) return this.step({ type: 'failed' });
    await this.step({ type: 'verified', original, id: original.id, rev: original.rev, sha256 });
  }
}
