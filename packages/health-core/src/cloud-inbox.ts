import { UPLOAD_EXTRACTION } from './upload-schema';
import type { SaveOutcome } from './upload-flow';
import { eraseIdentityOf } from './erase-identity';
import type { RoadmapFile } from './roadmap-file';
import { knownAs, knownIndex, readIsLegacy } from './upload-known';
import { fileVerdict, type UploadPlatform } from './upload-rules';
import * as z from './zod';

const text = z.string().check(z.minLength(1));
const hash = z.string().check(z.regex(/^[a-f0-9]{64}$/));
const desktopFile = /^(?:\.|~\$|thumbs\.db$|desktop\.ini$)/i;
const fileName = text.check(z.refine(name => !name.includes('/') && !name.toLowerCase().endsWith('.zip')));
const key = z.string().check(z.regex(/^sha256-[a-f0-9]{64}$/));
const identity = { id: text, rev: text, contentHash: hash };
const file = z.strictObject({ ...identity, name: fileName, size: z.int().check(z.nonnegative()) });
const attempts = z.int().check(z.nonnegative(), z.lte(2));
const result = z.strictObject({
  extraction: UPLOAD_EXTRACTION, bytes: z.int().check(z.nonnegative()), at: text,
  pages: z.nullable(z.strictObject({ count: z.int().check(z.nonnegative()), truncated: z.boolean() })),
});
const entry = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('done'), file: z.strictObject(identity) }),
  z.strictObject({ status: z.literal('unreadablePending'), file }),
  z.strictObject({ status: z.literal('changedPending'), file }),
  z.strictObject({ status: z.literal('retry'), file, failures: attempts }),
  z.strictObject({ status: z.literal('waiting'), file, sha256: key, result }),
]);
export const ledger = z.strictObject({
  kind: z.literal('listed'), revision: text, account: text, erase: text,
  limitedDay: z.optional(text.check(z.regex(/^\d{4}-\d\d-\d\d$/))), entries: z.array(entry),
}).check(z.refine(({ entries }) => {
  const hashes = entries.flatMap(e => 'sha256' in e ? [e.sha256] : []);
  return new Set(entries.map(e => e.file.contentHash)).size === entries.length && new Set(hashes).size === hashes.length;
}));

export type Stored = z.infer<typeof ledger>;
export type Original = { id: string; rev: string; bytes: Uint8Array; mimeType: string };
type File = z.infer<typeof file>;
type Entry = z.infer<typeof entry>;
type Review = Extract<Entry, { status: 'waiting' }>;
export type Originals = Record<string, Original | false>;
type Batch = { book: Stored; queue: readonly File[]; refused?: readonly File[] | undefined; sent: number; originals?: Originals | undefined };
export type Consent = { account: string; erase: string };
export type Live = { day?: string; account: string; record: RoadmapFile };

export type InboxState =
  | { phase: 'loading' | 'loadFailed' | 'stopped' | 'storageError' }
  | ({ phase: 'loading' | 'storageError' } & Consent)
  | { phase: 'clearFailed'; consent: Consent | null }
  | ({ phase: 'off' | 'quiet' } & Consent)
  | ({ phase: 'asking'; files: readonly File[]; manual?: true } & Consent)
  | ({ phase: 'looking'; cursor?: string; files: readonly File[] } & Consent)
  | { phase: 'listing'; book: Stored; cursor?: string; files: readonly File[] }
  | { phase: 'idle' | 'preparing'; book: Stored }
  | ({ phase: 'checking'; file: File; failures: number } & Batch)
  | ({ phase: 'sending'; file: File; failures: number; sha256: string } & Batch)
  | ({ phase: 'notice'; reason: 'unreadable' | 'changed'; name: string; hashes: ReadonlySet<string> } & Batch)
  | { phase: 'waiting'; book: Stored; unavailable?: true }
  | { phase: 'reviewing'; book: Stored; originals: Originals };

export type Action =
  | { type: 'storeFailed' | 'closed' | 'declined' }
  | { type: 'saved'; outcome: SaveOutcome }
  | { type: 'prepared'; originals: Originals; changed: string[] }
  | { type: 'refused'; limitedDay?: string; attempted?: true }
  | { type: 'results'; result: z.infer<typeof result> }
  | { type: 'restore'; stored: unknown }
  | { type: 'page'; platform?: UploadPlatform; cursor?: string | undefined; files: readonly File[]; more: boolean }
  | { type: 'downloaded'; id: string; rev: string; sha256: string }
  | { type: 'uploading' | 'failed' | 'unreadable' | 'acknowledge' }
  | { type: 'switch' | 'open' | 'show' };

export type InboxEvent = { type: 'off' } | { type: 'logout' } | { type: 'erase' } | (Action & Live & { from: InboxState });

function put(book: Stored, next: Entry): Stored {
  const entries = book.entries.filter(e => e.file.contentHash !== next.file.contentHash);
  return { ...book, entries: [...entries, next] };
}

function done({ id, rev, contentHash }: File): Entry {
  return { status: 'done', file: { id, rev, contentHash } };
}

function reconcile(book: Stored, record: RoadmapFile): Stored {
  const index = knownIndex(record);
  const entries = book.entries
    .filter(e => e.status !== 'unreadablePending' || !desktopFile.test(e.file.name))
    .map((e): Entry => e.status === 'waiting' && knownAs(index, e.sha256) ? done(e.file) : e);
  return entries.length === book.entries.length && entries.every((e, i) => e === book.entries[i]) ? book : { ...book, entries };
}

function ready(book: Stored): InboxState {
  return waiting(book).length ? { phase: 'waiting', book } : { phase: 'idle', book };
}

function advance({ book, queue, sent, originals, refused }: Batch): InboxState {
  const pending = book.entries.find(e => e.status === 'unreadablePending' || e.status === 'changedPending');
  if (pending) {
    const reason = pending.status === 'changedPending' ? 'changed' : 'unreadable';
    const hashes = new Set([pending.file.contentHash]);
    if (reason === 'unreadable') {
      for (const e of book.entries) if (e.status === 'unreadablePending') hashes.add(e.file.contentHash);
    }
    return { phase: 'notice', reason, name: pending.file.name, hashes, book, queue, refused, sent, originals };
  }
  if (originals && waiting(book).length) return waiting(book).some(e => e.sha256 in originals)
    ? { phase: 'reviewing', book, originals } : { phase: 'waiting', book, unavailable: true };
  const [file, ...rest] = queue;
  if (!file || sent >= 10) {
    if (!refused?.length) return ready(book);
    const files = candidates(refused, book);
    const hashes = new Set(files.map(f => f.contentHash));
    const entries = book.entries.filter(e => !hashes.has(e.file.contentHash));
    for (const file of files) entries.push({ status: 'unreadablePending', file });
    return advance({ book: { ...book, entries }, queue: [], sent });
  }
  const prior = book.entries.find(e => e.file.contentHash === file.contentHash);
  return { phase: 'checking', book, queue: rest, refused, sent, file, failures: prior?.status === 'retry' ? prior.failures : 0 };
}

function candidates(files: readonly File[], book: Stored): File[] {
  const seen = book.entries.filter(e => e.status !== 'retry');
  const version = (f: { id: string; rev: string }) => JSON.stringify([f.id, f.rev]);
  const versions = new Set(seen.map(e => version(e.file)));
  const hashes = new Set(seen.map(e => e.file.contentHash));
  return files.filter(f => {
    if (versions.has(version(f)) || hashes.has(f.contentHash)) return false;
    versions.add(version(f));
    hashes.add(f.contentHash);
    return true;
  });
}

export function waiting(book: Stored) {
  return book.entries.filter((e): e is Review => e.status === 'waiting');
}

export function consentMatches(pin: Consent, { account, record }: Live) {
  return !!account && pin.account === account && pin.erase === eraseIdentityOf(record);
}

export function transition(state: InboxState, event: InboxEvent): InboxState {
  const stopped = { phase: 'stopped' } as const;
  if (state.phase === 'stopped' || event.type === 'off' || event.type === 'logout' || event.type === 'erase') return stopped;
  const { account, record, type } = event;
  const erase = eraseIdentityOf(record);
  if (!account) return stopped;
  if (('book' in state || 'account' in state) && !consentMatches('book' in state ? state.book : state, event)) return stopped;
  if ('book' in state && record.profile.inbox !== true) return stopped;
  if (event.from !== state || state.phase === 'storageError') return state;
  if (type === 'storeFailed' && 'book' in state) return { phase: 'storageError', account, erase };

  if (state.phase === 'loading' && type === 'restore') {
    if (record.profile.inbox !== true) return { phase: record.profile.inbox === false ? 'off' : 'quiet', account, erase };
    const book = event.stored == null ? { kind: 'listed' as const, account, erase, revision: '', entries: [] } : ledger.safeParse(event.stored).data;
    return book && consentMatches(book, event) ? advance({ book: reconcile(book, record), queue: [], sent: 0 }) : stopped;
  }
  if (state.phase === 'off' && type === 'switch') return { ...state, phase: 'asking', manual: true, files: [] };
  if (state.phase === 'quiet' && type === 'open') return { phase: 'looking', account, erase, files: [] };
  if (state.phase === 'looking' || state.phase === 'listing') {
    if (type === 'failed') return 'book' in state ? ready(state.book) : { phase: 'quiet', account, erase };
    if (type !== 'page') return state;
    const keep = (f: File) => fileVerdict({ name: f.name, bytes: f.size, platform: event.platform ?? 'web' }) === 'keep';
    const files = [...state.files, ...event.files.filter(f => file.safeParse(f).success && !desktopFile.test(f.name)
      && (state.phase === 'listing' || keep(f)))];
    if (event.more) return { ...state, files, cursor: event.cursor };
    if (state.phase === 'looking') return files.length ? { phase: 'asking', account, erase, files } : { phase: 'quiet', account, erase };
    const failures = new Map(state.book.entries.map(e => [e.file.contentHash, 'failures' in e ? e.failures : 0]));
    const queue: File[] = [], refused: File[] = [];
    for (const f of candidates(files, state.book)) (keep(f) ? queue : refused).push(f);
    queue.sort((a, b) => (failures.get(a.contentHash) ?? 0) - (failures.get(b.contentHash) ?? 0));
    return advance({ book: state.book, queue, refused, sent: 0 });
  }

  if (!('book' in state)) return state;
  let { book } = state;
  if (type === 'open' && (state.phase === 'idle' || state.phase === 'waiting')) {
    const { limitedDay, ...rest } = book;
    if (limitedDay && (!event.day || event.day <= limitedDay)) return ready(reconcile(book, record));
    return { phase: 'listing', book: reconcile(limitedDay ? rest : book, record), files: [] };
  }
  if (state.phase === 'checking' || state.phase === 'sending') {
    const { file, failures } = state;
    if (type === 'refused' && !event.attempted) return advance({
      ...state, queue: [], book: event.limitedDay ? { ...book, limitedDay: event.limitedDay } : book,
    });
    if (!candidates([file], book).length) return advance(state);
    if (state.phase === 'checking' && type === 'failed') return advance(state);
    if (type === 'failed' || type === 'unreadable' || type === 'refused') {
      const next: Entry = type !== 'unreadable' && failures < 2 ? { status: 'retry', file, failures: failures + 1 } : { status: 'unreadablePending', file };
      return advance({ ...state, book: put(book, next), queue: type === 'refused' ? [] : state.queue });
    }
    if (state.phase === 'checking') {
      if (type === 'uploading') return advance(state);
      if (type !== 'downloaded') return state;
      if (file.id !== event.id || file.rev !== event.rev || !key.safeParse(event.sha256).success) return advance(state);
      const { sha256 } = event;
      if (knownAs(knownIndex(record), sha256)) return advance({ ...state, book: put(book, done(file)) });
      if (book.entries.some(e => 'sha256' in e && e.sha256 === sha256)) return advance(state);
      return { ...state, phase: 'sending', sha256, sent: state.sent + 1 };
    }
    if (type === 'results') {
      const { result } = event;
      const next: Entry = readIsLegacy(record, file.name, result.extraction) ? done(file)
        : { status: 'waiting', file, sha256: state.sha256, result };
      return advance({ ...state, book: put(book, next) });
    }
  }

  if (state.phase === 'notice' && type === 'acknowledge') {
    const status = state.reason === 'changed' ? 'changedPending' : 'unreadablePending';
    const entries = book.entries.map(e => e.status === status && state.hashes.has(e.file.contentHash) ? done(e.file) : e);
    return advance({ ...state, book: { ...book, entries } });
  }
  if (state.phase === 'waiting' && type === 'show') {
    book = reconcile(book, record);
    return waiting(book).length ? { phase: 'preparing', book } : ready(book);
  }
  if (state.phase === 'preparing' && type === 'prepared') {
    book = reconcile(book, record);
    const entries = book.entries.map((e): Entry => e.status === 'waiting' && event.changed.includes(e.sha256)
      ? { status: 'changedPending', file: e.file } : e);
    const originals: Originals = {};
    for (const e of entries) if (e.status === 'waiting' && e.sha256 in event.originals) Object.assign(originals, { [e.sha256]: event.originals[e.sha256] });
    return advance({ book: event.changed.length ? { ...book, entries } : book, originals, sent: 0, queue: [] });
  }
  if (state.phase === 'reviewing') {
    if (type === 'closed') return ready(book);
    if (type !== 'saved' && type !== 'declined') return state;
    const settled = event.type !== 'saved' || !(event.outcome.refused?.length || event.outcome.unstored);
    const index = knownIndex(record);
    const entries = book.entries.map(e => e.status === 'waiting' && e.sha256 in state.originals &&
      (settled || knownAs(index, e.sha256)) ? done(e.file) : e);
    return ready({ ...book, entries });
  }
  return state;
}
