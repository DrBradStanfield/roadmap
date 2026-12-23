import { choices, UPLOAD_EXTRACTION } from './upload-schema';
import type { ReviewedValue } from './upload-review';
import { choose, type ChoiceChange } from './upload-choices';
import { eraseIdentityOf } from './erase-identity';
import type { RoadmapFile } from './roadmap-file';
import { knownAs, knownIndex, readIsLegacy } from './upload-known';
import * as z from './zod';

const text = z.string().check(z.minLength(1));
const hash = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const topLevel = text.check(z.refine(name => !name.includes('/') && !name.toLowerCase().endsWith('.zip')));
const file = z.strictObject({ id: text, rev: text, contentHash: hash, name: topLevel });
const attempts = z.int().check(z.nonnegative(), z.lte(2));
const result = z.strictObject({
  extraction: UPLOAD_EXTRACTION, choices, bytes: z.int().check(z.nonnegative()), at: text,
  pages: z.nullable(z.strictObject({ count: z.int().check(z.nonnegative()), truncated: z.boolean() })),
});
const entry = z.discriminatedUnion('status', [
  z.strictObject({ status: z.enum(['backlog', 'done', 'unreadablePending', 'changedPending']), file }),
  z.strictObject({ status: z.literal('retry'), file, failures: attempts }),
  z.strictObject({ status: z.literal('claimed'), file, failures: attempts, sha256: hash }),
  z.strictObject({ status: z.literal('waiting'), file, sha256: hash, result }),
]);
const consent = { account: text, erase: text };
const unlisted = z.strictObject({ kind: z.literal('unlisted'), ...consent });
const listed = z.strictObject({
  kind: z.literal('listed'), ...consent, limitedDay: z.optional(text.check(z.regex(/^\d{4}-\d\d-\d\d$/))), entries: z.array(entry),
}).check(z.refine(({ entries }) => {
  const hashes = entries.flatMap(e => 'sha256' in e ? [e.sha256] : []);
  return new Set(entries.map(e => e.file.contentHash)).size === entries.length && new Set(hashes).size === hashes.length;
}));
const ledger = z.discriminatedUnion('kind', [unlisted, listed]);

export type Original = { id: string; rev: string; bytes: Uint8Array; mimeType: string };
type File = z.infer<typeof file>;
type Entry = z.infer<typeof entry>;
type Ledger = z.infer<typeof listed>;
type Review = Extract<Entry, { status: 'waiting' }>;
type Claim = Extract<Entry, { status: 'claimed' }>;
type Save = { book: Ledger; review: Review; originals: Readonly<Record<string, Original>>; reviewed?: ReviewedValue[] };
type Batch = { book: Ledger; queue: readonly File[]; sent: number };
export type Live = { day?: string; account: string; record: RoadmapFile };

export type InboxState =
  | { phase: 'off' }
  | { phase: 'stopped' }
  | { phase: 'storageError'; account: string; erase: string; landed: boolean }
  | { phase: 'initial'; book: z.infer<typeof unlisted>; cursor?: string; files: readonly File[] }
  | { phase: 'listing'; book: Ledger; cursor?: string; files: readonly File[] }
  | { phase: 'idle'; book: Ledger }
  | ({ phase: 'checking'; file: File; failures: number } & Batch)
  | ({ phase: 'claiming' | 'sending'; claim: Claim; previous: Ledger } & Batch)
  | ({ phase: 'notice'; reason: 'unreadable' | 'changed'; name: string; file: File } & Batch)
  | { phase: 'waiting' | 'reviewing'; book: Ledger; review: Review }
  | ({ phase: 'saving' } & Save)
  | ({ phase: 'keeping'; original?: false } & Save);

export type Action =
  | { type: 'storeFailed'; landed: boolean }
  | { type: 'save'; reviewed?: ReviewedValue[] }
  | { type: 'decline'; all?: true }
  | { type: 'chose'; id: string; change: ChoiceChange; now: string }
  | { type: 'refused'; limitedDay?: string }
  | { type: 'results'; result: z.infer<typeof result> }
  | { type: 'enable' }
  | { type: 'restore'; stored: unknown }
  | { type: 'open' }
  | { type: 'page'; cursor?: string; files: readonly File[]; more: boolean }
  | { type: 'press' }
  | { type: 'downloaded'; id: string; rev: string; sha256: string }
  | { type: 'verified'; original?: Original; id: string; rev: string; sha256: string }
  | { type: 'close' | 'uploading' | 'failed' | 'unreadable' | 'acknowledge' }
  | { type: 'claimed' | 'show' | 'missing' | 'landed' };

export type InboxEvent = { type: 'off' } | { type: 'logout' } | { type: 'erase' } | (Action & Live & { from: InboxState });

function put(book: Ledger, next: Entry): Ledger {
  const entries = book.entries.filter(e => e.file.contentHash !== next.file.contentHash);
  return { ...book, entries: [...entries, next] };
}

function reconcile(book: Ledger, record: RoadmapFile): Ledger {
  const index = knownIndex(record);
  const entries = book.entries.map((e): Entry =>
    e.status === 'waiting' && knownAs(index, e.sha256) ? { status: 'done', file: e.file } : e);
  return entries.every((e, i) => e === book.entries[i]) ? book : { ...book, entries };
}

function ready(book: Ledger): InboxState {
  const [review] = waiting(book);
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

export function waiting(book: Ledger) {
  return book.entries.filter((e): e is Review => e.status === 'waiting');
}

export function consentMatches(state: InboxState, { account, record }: Live) {
  const consent = 'book' in state ? state.book : state.phase === 'storageError' ? state : null;
  return !!account && consent?.account === account && consent.erase === eraseIdentityOf(record);
}

export function transition(state: InboxState, event: InboxEvent): InboxState {
  const stopped = { phase: 'stopped' } as const;
  if (state.phase === 'stopped' || event.type === 'off' || event.type === 'logout' || event.type === 'erase') return stopped;
  const { account, record, type } = event;
  const erase = eraseIdentityOf(record);
  if (!account) return stopped;
  if (state.phase !== 'off' && !consentMatches(state, event)) return stopped;
  if (event.from !== state || state.phase === 'storageError') return state;
  if (type === 'storeFailed' && state.phase !== 'off') return { phase: 'storageError', account, erase, landed: event.landed };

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
    if (type === 'failed') return state.phase === 'initial' ? { phase: 'initial', book: state.book, files: [] } : ready(state.book);
    if (type !== 'page') return state;
    const files = [...state.files, ...event.files];
    if (event.more) return { ...state, files, cursor: event.cursor };
    if (state.phase === 'initial') {
      const book: Ledger = { kind: 'listed', account, erase, entries: [] };
      const entries = candidates(files, book).map((file): Entry => ({ status: 'backlog', file }));
      return ready({ ...book, entries });
    }
    return advance({ book: state.book, queue: candidates(files, state.book), sent: 0 });
  }

  let { book } = state;
  if (book.limitedDay && ((type === 'open' && (state.phase === 'idle' || state.phase === 'waiting'))
    || (type === 'press' && state.phase === 'idle'))) {
    if (!event.day || event.day <= book.limitedDay) return ready(reconcile(book, record));
    const { limitedDay, ...rest } = book;
    book = rest;
  }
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
    if (type === 'refused') {
      const prior = state.phase === 'checking' ? book : state.previous;
      return ready(event.limitedDay ? { ...prior, limitedDay: event.limitedDay } : prior);
    }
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
      const { result } = event;
      if (readIsLegacy(record, file.name, result.extraction)) {
        return advance({ ...state, book: put(book, { status: 'done', file }) });
      }
      return advance({ ...state, book: put(book, { status: 'waiting', file, sha256: state.claim.sha256, result }) });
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
  if (state.phase === 'reviewing' && type === 'chose') {
    const entries = book.entries.map(e => {
      if (e.status !== 'waiting' || e.sha256 !== event.id) return e;
      const choices = choose(e.result.choices, event.change, event.now, e.result.extraction);
      return choices ? { ...e, result: { ...e.result, choices } } : e;
    });
    const next = ready({ ...book, entries });
    return next.phase === 'waiting' ? { ...next, phase: 'reviewing' } : next;
  }
  if (state.phase === 'reviewing' && type === 'close') return { ...state, phase: 'waiting' };
  if ((state.phase === 'waiting' && type === 'show') || (state.phase === 'reviewing' && type === 'save')) {
    const next = ready(reconcile(book, record));
    if (next.phase !== 'waiting' || next.review.sha256 !== state.review.sha256) return next;
    return type === 'save' ? { ...next, phase: 'saving', originals: {}, reviewed: event.reviewed }
      : { ...next, phase: 'reviewing' };
  }
  if (state.phase === 'saving' && (type === 'verified' || type === 'missing')) {
    const { file, sha256 } = state.review;
    const originals = { ...state.originals };
    if (type === 'verified') {
      if (event.id !== file.id) return state;
      if (event.sha256 !== sha256) {
        return advance({ book: put(book, { status: 'changedPending', file }), queue: [], sent: 0 });
      }
      if (event.original) originals[sha256] = event.original;
    }
    const reviews = waiting(book);
    const review = reviews[reviews.findIndex(r => r.sha256 === sha256) + 1];
    if (review) return { ...state, review, originals };
    const current = reconcile(book, record);
    if (current !== book) return ready(current);
    return { ...state, phase: 'keeping', originals, ...(type === 'missing' ? { original: false as const } : {}) };
  }
  if ((state.phase === 'keeping' && type === 'landed') || (state.phase === 'reviewing' && type === 'decline')) {
    if (type === 'decline' && !event.all) return ready(put(book, { status: 'done', file: state.review.file }));
    const entries = book.entries.map((e): Entry => e.status === 'waiting' ? { status: 'done', file: e.file } : e);
    return ready({ ...book, entries });
  }
  if ((state.phase === 'keeping' || state.phase === 'saving') && type === 'failed') return ready(book);
  return state;
}
