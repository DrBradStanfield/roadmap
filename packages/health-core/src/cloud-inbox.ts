import { eraseIdentityOf } from './erase-identity';
import type { RoadmapFile } from './roadmap-file';
import { knownAs, knownIndex } from './upload-known';
import * as z from './zod';

const text = z.string().check(z.minLength(1));
const hash = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const topLevel = text.check(z.refine(name => !name.includes('/') && !name.toLowerCase().endsWith('.zip')));
const file = z.strictObject({ id: text, rev: text, contentHash: hash, name: topLevel });
const attempts = z.int().check(z.nonnegative(), z.lte(2));
const entry = z.discriminatedUnion('status', [
  z.strictObject({ status: z.enum(['backlog', 'done', 'unreadablePending', 'changedPending']), file }),
  z.strictObject({ status: z.literal('retry'), file, failures: attempts }),
  z.strictObject({ status: z.literal('claimed'), file, failures: attempts, sha256: hash }),
  z.strictObject({ status: z.literal('waiting'), file, sha256: hash }),
]);
const consent = { account: text, erase: text };
const unlisted = z.strictObject({ kind: z.literal('unlisted'), ...consent });
const listed = z.strictObject({
  kind: z.literal('listed'), ...consent, entries: z.array(entry),
}).check(z.refine(({ entries }) => new Set(entries.map(e => e.file.contentHash)).size === entries.length));
const ledger = z.discriminatedUnion('kind', [unlisted, listed]);

type File = z.infer<typeof file>;
type Entry = z.infer<typeof entry>;
type Ledger = z.infer<typeof listed>;
type Review = Extract<Entry, { status: 'waiting' }>;
type Claim = Extract<Entry, { status: 'claimed' }>;
type Batch = { book: Ledger; queue: readonly File[]; sent: number };
type Live = { account: string; record: RoadmapFile };

export type InboxState =
  | { phase: 'off' }
  | { phase: 'stopped' }
  | { phase: 'initial'; book: z.infer<typeof unlisted>; files: readonly File[] }
  | { phase: 'listing'; book: Ledger; files: readonly File[] }
  | { phase: 'idle'; book: Ledger }
  | ({ phase: 'checking'; file: File; failures: number } & Batch)
  | ({ phase: 'claiming' | 'sending'; claim: Claim; previous: Ledger } & Batch)
  | ({ phase: 'notice'; reason: 'unreadable' | 'changed'; name: string; file: File } & Batch)
  | { phase: 'waiting' | 'reviewing' | 'saving'; book: Ledger; review: Review }
  | { phase: 'keeping'; book: Ledger; review: Review; original?: false };

type Action =
  | { type: 'enable' }
  | { type: 'restore'; stored: unknown }
  | { type: 'open' }
  | { type: 'page'; files: readonly File[]; more: boolean }
  | { type: 'press' }
  | { type: 'downloaded' | 'verified'; id: string; rev: string; sha256: string }
  | { type: 'refused' | 'close' | 'uploading' | 'failed' | 'unreadable' | 'acknowledge' }
  | { type: 'claimed' | 'results' | 'show' | 'decline' | 'save' | 'missing' | 'landed' };

export type InboxEvent = { type: 'off' } | { type: 'logout' } | { type: 'erase' } | (Action & Live & { from: InboxState });

function put(book: Ledger, next: Entry): Ledger {
  const entries = book.entries.filter(e => e.file.contentHash !== next.file.contentHash);
  return { ...book, entries: [...entries, next] };
}

function reconcile(book: Ledger, record: RoadmapFile): Ledger {
  const index = knownIndex(record);
  const entries = book.entries.map((e): Entry =>
    e.status === 'waiting' && knownAs(index, e.sha256) ? { status: 'done', file: e.file } : e);
  return { ...book, entries };
}

function ready(book: Ledger): InboxState {
  const review = book.entries.find((e): e is Review => e.status === 'waiting');
  return review ? { phase: 'waiting', book, review } : { phase: 'idle', book };
}

function failed(file: File, failures: number): Entry {
  return failures >= 2 ? { status: 'unreadablePending', file } : { status: 'retry', file, failures: failures + 1 };
}

function advance({ book, queue, sent }: Batch): InboxState {
  const pending = book.entries.find(e => e.status === 'unreadablePending' || e.status === 'changedPending');
  if (pending) {
    const reason = pending.status === 'changedPending' ? 'changed' : 'unreadable';
    return { phase: 'notice', reason, name: pending.file.name, file: pending.file, book, queue, sent };
  }
  const [file, ...rest] = queue;
  if (!file || sent >= 10) return ready(book);
  const prior = book.entries.find(e => e.file.contentHash === file.contentHash);
  return { phase: 'checking', book, queue: rest, sent, file, failures: prior?.status === 'retry' ? prior.failures : 0 };
}

function candidates(files: readonly File[], book: Ledger): File[] {
  const versions = new Set<string>();
  const hashes = new Set<string>();
  const version = (f: File) => JSON.stringify([f.id, f.rev]);
  for (const e of book.entries) {
    if (e.status === 'retry') continue;
    versions.add(version(e.file));
    hashes.add(e.file.contentHash);
  }
  return files.filter(f => {
    if (!file.safeParse(f).success || versions.has(version(f)) || hashes.has(f.contentHash)) return false;
    versions.add(version(f));
    hashes.add(f.contentHash);
    return true;
  });
}

function matches(f: File, event: { id: string; rev: string }) {
  return f.id === event.id && f.rev === event.rev;
}

export function transition(state: InboxState, event: InboxEvent): InboxState {
  const stopped = { phase: 'stopped' } as const;
  if (state.phase === 'stopped' || event.type === 'off' || event.type === 'logout' || event.type === 'erase') return stopped;
  const { account, record, type } = event;
  const erase = eraseIdentityOf(record);
  if (!account) return stopped;
  if (state.phase !== 'off') {
    const consent = state.book;
    if (account !== consent.account || erase !== consent.erase) return stopped;
  }
  if (event.from !== state) return state;

  if (state.phase === 'off') {
    if (type === 'enable') return { phase: 'initial', book: { kind: 'unlisted', account, erase }, files: [] };
    if (type !== 'restore') return state;
    const parsed = ledger.safeParse(event.stored);
    if (!parsed.success || parsed.data.account !== account || parsed.data.erase !== erase) return stopped;
    const book = parsed.data;
    if (book.kind === 'unlisted') return { phase: 'initial', book, files: [] };
    const entries = book.entries.map(e => e.status === 'claimed' ? failed(e.file, e.failures) : e);
    return advance({ book: reconcile({ ...book, entries }, record), queue: [], sent: 0 });
  }

  if (state.phase === 'initial' || state.phase === 'listing') {
    if (type === 'failed') return state.phase === 'initial' ? { ...state, files: [] } : ready(state.book);
    if (type !== 'page') return state;
    const files = [...state.files, ...event.files];
    if (event.more) return { ...state, files };
    if (state.phase === 'initial') {
      const book: Ledger = { kind: 'listed', account, erase, entries: [] };
      const entries = candidates(files, book).map((file): Entry => ({ status: 'backlog', file }));
      return ready({ ...book, entries });
    }
    return advance({ book: state.book, queue: candidates(files, state.book), sent: 0 });
  }

  const { book } = state;
  if ((state.phase === 'idle' || state.phase === 'waiting') && type === 'open') {
    return { phase: 'listing', book: reconcile(book, record), files: [] };
  }
  if (state.phase === 'idle') {
    if (type !== 'press') return state;
    const queue = book.entries.filter(e => e.status === 'backlog').map(e => e.file);
    const entries = book.entries.map((e): Entry =>
      e.status === 'backlog' ? { status: 'retry', file: e.file, failures: 0 } : e);
    return advance({ book: { ...book, entries }, queue, sent: 0 });
  }

  if (state.phase === 'checking' || state.phase === 'sending') {
    const { file, failures } = state.phase === 'checking' ? state : state.claim;
    if (type === 'refused') return ready(state.phase === 'checking' ? book : state.previous);
    if (state.phase === 'checking' && type === 'failed') return advance(state);
    if (type === 'failed' || type === 'unreadable') {
      const next: Entry = type === 'failed' ? failed(file, failures) : { status: 'unreadablePending', file };
      return advance({ ...state, book: put(book, next) });
    }
    if (state.phase === 'checking') {
      if (type === 'uploading') return advance(state);
      if (type !== 'downloaded') return state;
      if (!matches(file, event) || !hash.safeParse(event.sha256).success) return advance(state);
      const { sha256 } = event;
      if (knownAs(knownIndex(record), sha256)) {
        return advance({ ...state, book: put(book, { status: 'done', file }) });
      }
      if (book.entries.some(e => 'sha256' in e && e.sha256 === sha256)) return advance(state);
      const claim = { status: 'claimed', file, failures, sha256 } as const;
      return { phase: 'claiming', claim, previous: book, book: put(book, claim), queue: state.queue, sent: state.sent };
    }
    if (type === 'results') {
      return advance({ ...state, book: put(book, { status: 'waiting', file, sha256: state.claim.sha256 }) });
    }
  }

  if (state.phase === 'claiming') {
    if (type === 'failed' || type === 'refused') return ready(state.previous);
    if (type !== 'claimed') return state;
    if (knownAs(knownIndex(record), state.claim.sha256)) {
      return advance({ ...state, book: put(book, { status: 'done', file: state.claim.file }) });
    }
    return { ...state, phase: 'sending', sent: state.sent + 1 };
  }
  if (state.phase === 'notice' && type === 'acknowledge') {
    return advance({ ...state, book: put(book, { status: 'done', file: state.file }) });
  }
  if (state.phase === 'reviewing' && type === 'close') return { ...state, phase: 'waiting' };
  if ((state.phase === 'waiting' && type === 'show') || (state.phase === 'reviewing' && type === 'save')) {
    const next = ready(reconcile(book, record));
    if (next.phase !== 'waiting' || next.review.sha256 !== state.review.sha256) return next;
    return { ...next, phase: type === 'show' ? 'reviewing' : 'saving' };
  }
  if (state.phase === 'saving') {
    if (type === 'missing') return { ...state, phase: 'keeping', original: false };
    if (type === 'verified') {
      const { file, sha256 } = state.review;
      if (event.id !== file.id) return state;
      if (event.sha256 === sha256) return { ...state, phase: 'keeping' };
      return advance({ book: put(book, { status: 'changedPending', file }), queue: [], sent: 0 });
    }
  }
  if ((state.phase === 'keeping' && type === 'landed') || (state.phase === 'reviewing' && type === 'decline')) {
    return ready(put(book, { status: 'done', file: state.review.file }));
  }
  if ((state.phase === 'keeping' || state.phase === 'saving') && type === 'failed') return ready(book);
  return state;
}
