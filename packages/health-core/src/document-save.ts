import { compareStored } from './record-time';
// Write blobs first so interrupted saves never leave a dangling ref.
// Documents are immutable under merge. Tombstone replaced rows.
import { busyWait } from './adapter';
import { buildDocumentRef, extensionOf, splitDocumentRef } from './document-path';
import { documentRow, documentView, isLabArchiveDocument, LAB_ARCHIVE_ROWS, labArchiveFields, listedRows, withStoredOriginal, type DocumentFields, type DocumentView } from './document-rows';
import { isReadableRow } from './readable-rows';
import { newId as freshId } from './record-edits';
import { stableStringify, type FileDocument, type RoadmapFile } from './roadmap-file';
import { knownIndex } from './upload-known';

export { documentView, isLabArchiveDocument, writtenLabRows, type DocumentView } from './document-rows';

/** `contentHash` is used only when `file` is omitted; with `file`, `io.hash` supplies it. */
export interface DocumentPayload<F> extends DocumentFields {
  file?: F;
  contentHash?: string;
}

// `rows` lists the lab rows written from this report.
export function labArchivePayload<F>(
  sourceFileName: string | null, reportDate: string | null, file: F | undefined,
  { rows, contentHash }: { rows?: readonly string[]; contentHash?: string } = {},
): DocumentPayload<F> {
  return { ...labArchiveFields(sourceFileName, reportDate, rows), file, ...(contentHash ? { contentHash } : null) };
}

export type ExistingDoc = Pick<DocumentView, 'documentType' | 'title' | 'contentMd' | 'metadata'> & {
  contentHash?: string | null;
  fileRef?: string | null;
  createdAt?: string;
};

// Pass only live rows. The review card starts from the newest match.
export function pendingRowsFor<T extends ExistingDoc>(existing: readonly T[], hash: string | null | undefined, lab: boolean): T[] {
  return existing.filter((d) => !!hash && d.contentHash === hash && !d.fileRef && isLabArchiveDocument(d) === lab)
    .sort((a, b) => compareStored(b.createdAt ?? '', a.createdAt ?? ''));
}

// Dropbox creates parent folders. Concurrent first writes can create duplicate folders on Drive.
// Keep the first write alone for unknown backends too.
export const writeMakesFolders = (backend: string): boolean => backend === 'dropbox';

const BUSY_BUDGET_MS = 5000;

const STOPPED = new Error('The save was stopped.');

async function writeBusyRetried<F>(io: DocumentSaveIO<F>, ref: string, file: F): Promise<void> {
  const random = io.random ?? Math.random;
  const sleep = io.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let waited = 0;
  for (let attempt = 1; ; attempt++) {
    if (io.stopped()) throw STOPPED;
    try {
      return await io.write(ref, file);
    } catch (error) {
      const named = busyWait(error);
      if (named === null || attempt === 3) throw error;
      const ms = (named || 500 * 2 ** (attempt - 1)) * (1 + random() / 2);
      // Never shorten the provider's wait to fit the retry budget.
      if (waited + ms > BUSY_BUDGET_MS) throw error;
      waited += ms;
      await sleep(ms);
    }
  }
}

export interface DocumentSaveIO<F> {
  /** 'sha256-<hex>' of the bytes. Caller hashes because JavaScriptCore has no crypto.subtle. */
  hash(file: F): Promise<string>;
  // Reject on failure or the row will point to an unstored original.
  write(ref: string, file: F): Promise<void>;
  /** Checked before every write attempt; true stops further writes (erase moved or session closed). */
  stopped(): boolean;
  /** The bytes' MIME type, '' when unknown. */
  mimeType(file: F): string;
  /** True when upload creates parent folders itself (skips solo first write per folder). */
  makesFolders?: boolean;
  random?(): number;
  sleep?(ms: number): Promise<void>;
  onWriteError?(error: unknown): void;
  /** Called when `ref` finishes (stored, failed, or stopped) so retry state can be released. */
  settled?(ref: string): void;
  // ISO instant for addedAt.
  now?(): string;
  // Fresh on every call. The id may also name the original.
  newId?(): string;
}

export interface DocumentSavePlan {
  saved: FileDocument[];
  // Counts failed and stopped writes, even when the held row stays.
  unstored: number;
  // Commit in place on the current file so rows merged during upload are replaced too.
  commit(file: RoadmapFile): void;
}

export async function saveDocuments<F>(
  current: RoadmapFile,
  payloads: ReadonlyArray<DocumentPayload<F>>,
  io: DocumentSaveIO<F>,
): Promise<DocumentSavePlan> {
  const now = io.now ?? (() => new Date().toISOString());
  const newId = io.newId ?? freshId;
  const out: FileDocument[] = [];
  // Reserve deleted rows' names too. A non-text ref may name any stored file.
  const refs: unknown[] = current.documents.map((d) => d.fileRef).filter(Boolean);
  const tagged = refs.some((ref) => typeof ref !== 'string');
  const existingRefs = new Set(refs.filter((ref): ref is string => typeof ref === 'string'));
  const known = knownIndex(current);
  const archived = new Set([...known].filter(([, k]) => !k.archiveOnly).map(([hash]) => hash));
  const hashed = current.documents.filter((d) => !d.deleted && d.contentHash && isReadableRow('documents', d));
  // Replace only within the same kind (lab archive or shown document).
  // Merge ORs deleted, so tombstoning a letter on a lab reread loses it for good.
  const metadataOnly = hashed.filter((d) => !d.fileRef).map(documentView);
  const labRowsOf = (hash: string) => hashed.filter((d) => d.contentHash === hash && isLabArchiveDocument(documentView(d)));

  // `failed` is the held row behind a failed write.
  const writes: Array<{ doc: FileDocument; ref: string; file: F; lab: boolean; held?: DocumentView; failed?: DocumentView }> = [];
  const filed: Array<{ doc: FileDocument; lab: boolean; replaces: string[] }> = [];
  const seen = new Set<string>();
  for (const d of payloads) {
    const hash = d.file ? await io.hash(d.file) : d.contentHash || null;
    if (hash) {
      if (seen.has(hash)) continue;
      seen.add(hash);
    }
    // Keep the hash even on failure so a later upload can replace the metadata-only row.
    const doc = documentRow(d, { id: newId(), contentHash: hash ?? '', mimeType: '', addedAt: now() });
    const lab = isLabArchiveDocument(d);
    const labRows = lab && hash ? labRowsOf(hash) : [];
    if (labRows.length) {
      const before = new Set(labRows.flatMap((r) => listedRows(r) ?? []));
      const list = [...new Set([...before, ...(listedRows(doc) ?? [])])];
      const stored = labRows.find((r) => r.fileRef);
      if ((stored || !d.file) && list.length === before.size) continue;
      if (list.length) doc.metadata = { ...doc.metadata, [LAB_ARCHIVE_ROWS]: list };
      if (stored) {
        const copy = withStoredOriginal(doc, stored);
        filed.push({ doc: copy, lab, replaces: labRows.map((r) => r.id) });
        out.push(copy);
        continue;
      }
    } else if (hash && archived.has(hash)) {
      continue;
    }
    const held = pendingRowsFor(metadataOnly, hash, lab)[0];
    if (d.file) {
      const built = buildDocumentRef({
        type: doc.type,
        title: doc.title,
        date: doc.date,
        sourceFileName: d.sourceFileName,
        contentHash: doc.contentHash,
        existingRefs,
      });
      const ext = extensionOf(d.sourceFileName);
      const ref = tagged ? `${built.slice(0, built.length - ext.length)} (${doc.id})${ext}` : built;
      existingRefs.add(ref);
      writes.push({ doc, ref, file: d.file, lab, held });
    } else if (hash) {
      if (!labRows.length && known.has(hash) && (!held || sameRow(doc, held))) continue;
      filed.push({ doc, lab, replaces: [] });
    }
    out.push(doc);
  }

  let unstored = 0;
  const writeOne = async (w: (typeof writes)[number]) => {
    try {
      await writeBusyRetried(io, w.ref, w.file);
      w.doc.fileRef = w.ref;
      w.doc.mimeType = io.mimeType(w.file);
    } catch (error) {
      if (error !== STOPPED) io.onWriteError?.(error);
      unstored += 1;
      w.failed = w.held;
    } finally {
      io.settled?.(w.ref);
    }
  };
  const seenFolders = new Set<string>();
  const pooled: typeof writes = [];
  for (const w of writes) {
    const folder = splitDocumentRef(w.ref).folder ?? '';
    if (io.makesFolders || seenFolders.has(folder)) {
      pooled.push(w);
    } else {
      seenFolders.add(folder);
      await writeOne(w);
    }
  }
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(3, pooled.length) }, async () => {
      while (next < pooled.length) await writeOne(pooled[next++]);
    }),
  );

  // Keep unchanged held details on failure. A second row would list the letter twice.
  const settled = writes.flatMap(({ doc, failed }) => (failed ? [{ doc, held: failed }] : []));
  const unchanged = new Set(settled.filter(({ doc, held }) => sameRow(doc, held)).map((u) => u.doc));
  const saved = out.filter((d) => !unchanged.has(d));
  return {
    saved,
    unstored,
    commit(file) {
      const readable = file.documents.filter((d) => !d.deleted && d.contentHash && isReadableRow('documents', d));
      const pending = readable.filter((d) => !d.fileRef).map(documentView);
      const landing = new Map<FileDocument, { lab: boolean; replaces: string[] }>(
        [...writes.filter((w) => !unchanged.has(w.doc)), ...filed].map((w) => [w.doc, { lab: w.lab, replaces: 'replaces' in w ? w.replaces : [] }]),
      );
      const replaced = new Set<string>();
      const rows = saved.map((doc) => {
        const entry = landing.get(doc);
        if (!entry) return doc;
        const old = [
          ...pendingRowsFor(pending, doc.contentHash, entry.lab).map((d) => d.id), ...entry.replaces,
          ...(entry.lab ? readable.filter((d) => d.contentHash === doc.contentHash && isLabArchiveDocument(documentView(d))).map((d) => d.id) : []),
        ];
        old.forEach((id) => replaced.add(id));
        if (!entry.lab) return doc;
        // Keep the lab list and stored original even from rows merged during upload.
        const olds = file.documents.filter((d) => old.includes(d.id));
        const list = [...new Set([...olds.flatMap((d) => listedRows(d) ?? []), ...(listedRows(doc) ?? [])])];
        return withStoredOriginal(list.length ? { ...doc, metadata: { ...doc.metadata, [LAB_ARCHIVE_ROWS]: list } } : doc, olds.find((d) => d.fileRef));
      });
      for (const d of file.documents) if (replaced.has(d.id)) d.deleted = true;
      file.documents.push(...rows);
    },
  };
}

// Commit mutates rows, so shared records need copies of the rows too.
export function committedFile(file: RoadmapFile, plan: DocumentSavePlan): RoadmapFile {
  const next = { ...file, documents: file.documents.map((d) => ({ ...d })) };
  plan.commit(next);
  return next;
}

function sameRow(doc: FileDocument, held: DocumentView): boolean {
  return doc.title === held.title && doc.type === held.documentType && doc.date === held.documentDate
    && stableStringify(listedRows(doc)) === stableStringify(listedRows(held));
}
