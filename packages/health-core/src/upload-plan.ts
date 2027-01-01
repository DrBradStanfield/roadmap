import { documentView, pendingRowsFor } from './document-save';
import type { DocumentFields } from './document-rows';
import type { UnifiedExtractionResult } from './lab-extraction';
import type { BulkRow } from './record-edits-bulk';
import { isReadableRow } from './readable-rows';
import type { RoadmapFile } from './roadmap-file';
import { documentDate } from './upload-choices';
import { uploadFileName, type UploadState } from './upload-flow';
import { readDocumentFields } from './upload-known';
import type { UploadReview } from './upload-review';
import { fitReview, readyFit, letterStart, screeningBox, type ScreeningBox, type ScreeningPerson } from './upload-screening';

export interface UploadSavePlan {
  fits?: Array<{ fileId: string; title: string; printed?: string; screening?: ScreeningBox; line?: string | undefined }>;
  /** Lab rows in Save's order. */
  labRows: Array<{ fileId: string; rows: BulkRow[] }>;
  /** Save writes the screening key and date only when the box is ticked and dated. */
  documents: Array<{ fileId: string; fields: DocumentFields; screening?: ScreeningBox; line?: string }>;
  // Without a cloud, only ticked reports get a hash-only row.
  // With a cloud, a report can keep its original alone.
  labArchives: Array<{ fileId: string; sourceFileName: string; reportDate: string | null }>;
  /** Known files whose held row stores no original. Keep the kind the record holds. */
  archiveOnly: Array<{ fileId: string; fields: DocumentFields }>;
  /** `originals` counts lab archives and archive-only files stored in the cloud. */
  counts: { values: number; documents: number; archived: number; originals: number };
}

export const labReadFound = (x: UnifiedExtractionResult) => (x.values?.length ?? 0) + (x.additionalValues?.length ?? 0) + (x.refusedValues?.length ?? 0) > 0;

// `saveDocuments` files no second original for bytes a live row already stores.
export const storedHashes = (record: RoadmapFile) =>
  new Set(record.documents.flatMap((d) => (!d.deleted && d.fileRef && d.contentHash && isReadableRow('documents', d) ? [d.contentHash] : [])));

const fieldsOf = (d: ReturnType<typeof documentView>, sourceFileName: string): DocumentFields => ({
  documentType: d.documentType, title: d.title, documentDate: d.documentDate, contentMd: d.contentMd, metadata: d.metadata, sourceFileName,
});

export function fitRows(s: UploadState, record: RoadmapFile, now: string, person?: ScreeningPerson) {
  const fits: NonNullable<UploadSavePlan['fits']> = [];
  if ((s.platform !== 'web' && !person) || !('files' in s)) return fits;
  const offered = new Set<string>();
  for (const { id, hash, status } of s.files) {
    if (status.s !== 'read' || status.extraction.classification !== 'lab_report' || !status.extraction.stoolTests || offered.has(hash ?? id)) continue;
    const row = fitReview(status.extraction.stoolTests, status.choices.document, person ?? {}, record, now);
    if (!row) continue;
    fits.push({ fileId: id, ...row });
    offered.add(hash ?? id);
  }
  return fits;
}

// Pass the same review to uploadSavePlan and uploadView.
// The web passes the person's age and sex for screening. The phone does so only for an app that draws the FIT row, and `person.letters` only for one that draws a letter's.
export function uploadSavePlan(s: UploadState, record: RoadmapFile, now: string, review: UploadReview, cloudConnected: boolean, person?: ScreeningPerson): UploadSavePlan {
  // Match upload-known.ts: use only rows this build can read.
  const views = record.documents.filter((d) => !d.deleted && isReadableRow('documents', d)).map(documentView);
  const labs = new Map(review.labFiles.map((f) => [f.fileId, f]));
  const seen = new Set<string>();
  const documents: UploadSavePlan['documents'] = [];
  const labArchives: UploadSavePlan['labArchives'] = [];
  const archiveOnly: UploadSavePlan['archiveOnly'] = [];
  // An unticked report must never hide a letter or a ticked copy with the same bytes.
  const alone: Array<UploadSavePlan['labArchives'][number] & { hash: string }> = [];
  const stored = storedHashes(record);
  const fits = fitRows(s, record, now, person);
  for (const f of 'files' in s ? s.files : []) {
    if (f.hash && seen.has(f.hash)) continue;
    if (f.status.s === 'read' && f.status.extraction.classification !== 'lab_report' && f.status.extraction.document) {
      const doc = f.status.extraction.document;
      const fix = f.status.choices.document;
      const fixedDate = 'date' in fix ? documentDate(fix.date ?? null, now) : undefined;
      // Start from the reader's answer so Save matches the card even if another writer
      // adds a row for these bytes meanwhile.
      const start = letterStart(doc, now);
      const screening = person && (s.platform === 'web' || person.letters) ? screeningBox(doc.metadata, start, fixedDate, fix.screening, person, record, now, fix.result) : null;
      documents.push({ fileId: f.id, fields: {
        ...readDocumentFields(doc, uploadFileName(f)),
        documentType: fix.kind ?? doc.classification,
        title: fix.title ?? start.title,
        documentDate: fixedDate !== undefined ? fixedDate : start.day,
      }, ...(screening && 'line' in screening ? screening : screening ? { screening } : {}) });
    } else if (f.status.s === 'read') {
      // Photos and scans have no original, so they get no hidden archive row.
      const lab = labs.get(f.id);
      if (!lab || lab.needsDay || f.original === false) continue;
      const entry = { fileId: f.id, sourceFileName: uploadFileName(f), reportDate: lab.day };
      if (!lab.ticked.length) {
        if (cloudConnected && f.hash && labReadFound(f.status.extraction) && !stored.has(f.hash)) alone.push({ ...entry, hash: f.hash });
        continue;
      }
      labArchives.push(entry);
    } else if (cloudConnected && f.status.s === 'known' && f.status.archiveOnly && f.status.as !== 'legacy' && f.hash && f.original !== false) {
      const held = pendingRowsFor(views, f.hash, f.status.as === 'labReport')[0];
      if (!held) continue;
      archiveOnly.push({ fileId: f.id, fields: fieldsOf(held, uploadFileName(f)) });
    } else continue;
    if (f.hash) seen.add(f.hash);
  }
  for (const { hash, ...entry } of alone) if (!seen.has(hash)) { seen.add(hash); labArchives.push(entry); }
  const labRows = review.labFiles.flatMap(({ fileId }) => {
    const rows = review.rowsByFile.get(fileId);
    return rows ? [{ fileId, rows }] : [];
  });
  return {
    labRows, documents, labArchives, archiveOnly, ...(fits.length ? { fits } : {}),
    counts: {
      values: review.classification.rows.length + Number(fits.some(f => readyFit(f.screening))), documents: documents.length, archived: archiveOnly.length,
      originals: cloudConnected ? labArchives.length + archiveOnly.length : 0,
    },
  };
}

export const planIsEmpty = (p: UploadSavePlan) => !p.counts.values && !p.counts.documents && !p.counts.originals;
