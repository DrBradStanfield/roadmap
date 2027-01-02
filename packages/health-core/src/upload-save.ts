import { mayHaveLanded } from './write-refusal';
// Commit on the current record after upload to keep edits that landed meanwhile.
// Save screening dates in the same commit so one erase stamp covers the letter and its date.
import { LAB_ARCHIVE_ROWS, labRowsByFile, listedRows, writtenLabRows } from './document-rows';
import { committedFile, labArchivePayload, saveDocuments, type DocumentPayload, type DocumentSaveIO } from './document-save';
import { bulkAppendValues, type BulkAppendResult } from './record-edits-bulk';
import { labReason } from './import-review';
import { labTestLabel, labUnitTaken, resolveLabCatalogEntry } from './lab-catalog';
import { METRIC_LABELS } from './mappings';
import { labUnitForEvent } from './product-events';
import type { RoadmapFile } from './roadmap-file';
import type { MetricTypeValue } from './validation';
import type { RefusedCode, SaveOutcome, UploadState } from './upload-flow';
import { fitRows, storedHashes, uploadSavePlan } from './upload-plan';
import { reviewAt, reviewedWrites, uploadReview } from './upload-review';
import { answersBlockFit, readyFit, writeScreeningDates, type ScreeningPerson } from './upload-screening';
import { candidates } from './upload-candidates';
import { measurementRefusalText } from './upload-text';
import { saveBlocked } from './upload-view';

export interface UploadSaveIO<F> {
  holds(fileId: string): boolean;
  // Read bytes only as the original is written. Return null if unreadable.
  original(fileId: string): F | null;
  mimeType(fileId: string): string;
  write(ref: string, bytes: F, fileId: string): Promise<void>;
  stopped: DocumentSaveIO<F>['stopped'];
  makesFolders?: DocumentSaveIO<F>['makesFolders'];
  onWriteError?: DocumentSaveIO<F>['onWriteError'];
  settled?: DocumentSaveIO<F>['settled'];
  now?(): string;
  newId?(): string;
}

// An unstored original keeps its hash so a later upload can still store it.
export type UploadSaveResult =
  | { ok: true; commit(file: RoadmapFile): { file: RoadmapFile; outcome: SavedOutcome } }
  | { ok: false; reason: 'not-saving' | 'not-ready'; message: string };

export type SavedOutcome = Required<Omit<SaveOutcome, 'unconfirmed' | 'skippedValues' | 'skippedLabValues' | 'refused' | 'refusedCodes' | 'screenings' | 'labScreenings' | 'screeningsOffered'>> & SaveOutcome;

export function refusalCodes(written: Pick<BulkAppendResult, 'refused' | 'measurementRefusals'>): RefusedCode[] {
  return [
    ...written.refused.map((r): RefusedCode => {
      if (labUnitTaken(resolveLabCatalogEntry(r.key), r.unit)) return { kind: 'lab', key: r.key, reason: 'value' };
      const unit = labUnitForEvent(r.unit);
      return { kind: 'lab', key: r.key, reason: 'unit', ...(unit !== undefined ? { unit } : {}) };
    }),
    ...written.measurementRefusals.map((r): RefusedCode => (r.reason === 'unknown-metric' ? { kind: 'measurement', reason: r.reason }
      : { kind: 'measurement', reason: r.reason, metricType: r.metricType as MetricTypeValue })),
  ];
}

interface Held { fileId: string; hash: string }

export async function uploadSave<F>(s: UploadState, record: RoadmapFile, now: string, cloudConnected: boolean, io: UploadSaveIO<F>, person?: ScreeningPerson): Promise<UploadSaveResult> {
  if (s.phase !== 'saving') return { ok: false, reason: 'not-saving', message: 'The upload is not saving.' };
  const review = uploadReview(s, record, now);
  const blocked = saveBlocked(review, s);
  if (blocked) return { ok: false, reason: 'not-ready', message: blocked };
  const plan = uploadSavePlan(s, record, now, review, cloudConnected, person);
  const refusedRows = candidates(review, s).filter((c) => c.refused);
  const listRefused = refusedRows.flatMap((c) => (c.v.refusal && 'measurement' in c.v.refusal ? [c.v.refusal.measurement] : []));

  // Keep file:ref keys in plan order, with each file's rows in rowsByFile order.
  const writes = reviewedWrites(review);
  const planKeys = plan.labRows.flatMap((f) => writes.filter((v) => v.file === f.fileId).map((v) => `${v.file}:${v.ref}`));
  // Never write a value the reviewed page did not promise, even if its slot is now free.
  const promised = s.reviewed && new Set(s.reviewed.map((v) => `${v.file}:${v.ref}`));
  const keep = planKeys.map((k) => !promised || promised.has(k));
  const rows = plan.labRows.flatMap((f) => f.rows).filter((_, i) => keep[i]);
  const rowFiles = plan.labRows.flatMap((f) => f.rows.map(() => f.fileId)).filter((_, i) => keep[i]);
  const rowKeys = planKeys.filter((_, i) => keep[i]);
  const onRecord = bulkAppendValues(record, rows, now);
  const planned = writtenLabRows(onRecord);
  const hashOf = new Map(s.files.map((f) => [f.id, f.hash ?? undefined]));
  // Two copies of one report share one archive row listing every value either wrote.
  const bytesOf = (fileId: string) => hashOf.get(fileId) ?? fileId;
  const rowsOf = labRowsByFile(planned, rowFiles.map(bytesOf));
  // Never store a photo or scan as an original, even for a letter.
  const noOriginal = new Set(s.files.filter((f) => f.original === false).map((f) => f.id));
  const held = (fileId: string): Held | undefined => {
    const hash = hashOf.get(fileId);
    return cloudConnected && hash && !noOriginal.has(fileId) && io.holds(fileId) ? { fileId, hash } : undefined;
  };
  const payloads: DocumentPayload<Held>[] = [
    ...plan.documents.map((d) => ({ ...d.fields, file: held(d.fileId), contentHash: hashOf.get(d.fileId) })),
    ...plan.labArchives.map((a) => labArchivePayload(a.sourceFileName, a.reportDate, held(a.fileId), { rows: rowsOf.get(bytesOf(a.fileId)), contentHash: hashOf.get(a.fileId) })),
    ...plan.archiveOnly.map((d) => ({ ...d.fields, file: held(d.fileId), contentHash: hashOf.get(d.fileId) })),
  ];
  const uncertain = new Set<string>();
  const wrote = new Set<string>();
  const docs = await saveDocuments(record, payloads, {
    hash: async (f) => f.hash,
    write: async (ref, f) => {
      const bytes = io.original(f.fileId);
      if (bytes === null) throw new Error('The original could not be read.');
      try { await io.write(ref, bytes, f.fileId); } catch (error) {
        if (error && typeof error === 'object' && mayHaveLanded(error)) uncertain.add(f.hash);
        throw error;
      }
      wrote.add(ref);
    },
    mimeType: (f) => io.mimeType(f.fileId), stopped: () => io.stopped(), makesFolders: io.makesFolders, onWriteError: io.onWriteError, settled: io.settled, now: io.now, newId: io.newId,
  });
  // documents counts shown letters and documents, excluding hidden archives and originals behind held rows.
  const shown = new Set(plan.documents.map((d) => hashOf.get(d.fileId) ?? d.fields.sourceFileName));
  const documents = new Set(docs.saved.filter((d) => shown.has(d.contentHash ?? d.sourceFileName)).map((d) => d.contentHash ?? d.sourceFileName ?? d.id)).size;
  const nominated = new Set([...plan.documents, ...plan.labArchives, ...plan.archiveOnly].flatMap(({ fileId }) => {
    const hash = hashOf.get(fileId);
    return cloudConnected && hash && !noOriginal.has(fileId) ? [hash] : [];
  }));

  return {
    ok: true,
    // Call only once per Save. This changes the archive rows' lists in place.
    commit(file) {
      const written = file === record ? onRecord : bulkAppendValues(file, rows, now);
      if (written !== onRecord) {
        const ids = writtenLabRows(written);
        const swap = new Map(planned.flatMap((id, i) => (id ? [[id, ids[i]] as const] : [])));
        for (const d of docs.saved) {
          const list = listedRows(d);
          if (list) d.metadata = { ...d.metadata, [LAB_ARCHIVE_ROWS]: list.flatMap((id) => { const to = swap.has(id) ? swap.get(id) : id; return to ? [to] : []; }) };
        }
      }
      const values = written.saved.length;
      // archived counts newly stored originals with no shown document and no value written now.
      const valued = new Set(rowFiles.flatMap((id, i) => (written.outcomes[i] === 'written' ? [bytesOf(id)] : [])));
      const archived = docs.saved.filter((d) => d.fileRef && wrote.has(d.fileRef) && !shown.has(d.contentHash ?? d.sourceFileName) && !valued.has(d.contentHash ?? '')).length;
      // Count each reviewed value left unwritten as skipped unless it was named as refused.
      const settled = new Set([...written.outcomes.flatMap((o, i) => (o === 'skipped' ? [] : [rowKeys[i]])), ...refusedRows.map((c) => `${c.fileId}:${c.ref}`)]);
      const notWritten = s.reviewed?.filter((v) => !settled.has(`${v.file}:${v.ref}`))
        ?? written.outcomes.flatMap((o, i) => (o === 'skipped' ? [{ lab: reviewAt(rows, i).kind === 'lab' }] : []));
      const [sv, sl] = [notWritten.filter((v) => !v.lab).length, notWritten.filter((v) => v.lab).length];
      // Never silently drop a value the commit refused after the record changed.
      const refused = [
        ...written.refused.map((r) => ({ label: labTestLabel(r.key), reason: labReason(r) })),
        ...[...listRefused, ...written.measurementRefusals].map((r) => { const line = measurementRefusalText(r); return line !== null ? { line } : { label: METRIC_LABELS[r.metricType] ?? labTestLabel(r.metricType), reason: 'misread' as const }; }),
      ];
      const codes = refusalCodes(written);
      const filed = values || docs.saved.length ? committedFile(written.file, docs) : file;
      // Never replace a screening date with an earlier one.
      const letters = plan.documents.flatMap(({ fileId, screening }) => (screening && (s.platform === 'web' || s.reviewedLetters?.includes(fileId)) ? [screening] : []));
      const boxes = [...letters];
      for (const { fileId, screening } of plan.fits ?? []) {
        if (screening && s.reviewedFits?.includes(fileId)) boxes.push(screening);
      }
      const { file: out, written: screenings, labScreenings } = writeScreeningDates(filed, boxes, now);
      const screeningsOffered = s.inbox && plan.fits?.filter(row => row.screening).length;
      if (s.reviewedFits?.length || s.shownFits?.length) {
        // A redraw can remove a ticked row from the save request. Never add it back to the writes.
        const lost = s.files.some(({ id, status }) => s.shownFits?.includes(id) && !s.reviewedFits?.includes(id)
          && status.s === 'read' && status.extraction.stoolTests && answersBlockFit(status.extraction.stoolTests, status.choices.document, record, now));
        // Compare with the record before this batch's letters and other FITs compete for the same date.
        const blockedFit = (rows: ReturnType<typeof fitRows>) => {
          const ready = new Set(rows.filter(row => readyFit(row.screening)).map(row => row.fileId));
          return s.reviewedFits?.some(id => !ready.has(id));
        };
        if (lost || blockedFit(plan.fits ?? []) || (file !== record && blockedFit(fitRows(s, file, now, person)))) {
          refused.push({ line: 'Your screening answers changed during review, so the FIT was not saved.' });
        }
      }
      const stored = storedHashes(out);
      const missing = [...nominated].filter((h) => !stored.has(h));
      const unconfirmed = missing.filter(h => uncertain.has(h)).length;
      return { file: out, outcome: { values, documents, archived, unstored: missing.length, ...(unconfirmed && { unconfirmed }), ...(sv ? { skippedValues: sv } : {}), ...(sl ? { skippedLabValues: sl } : {}), ...(refused.length ? { refused } : {}), ...(codes.length ? { refusedCodes: codes } : {}), ...(screenings ? { screenings } : {}), ...(labScreenings ? { labScreenings } : {}), ...(screeningsOffered && { screeningsOffered }) } };
    },
  };
}
