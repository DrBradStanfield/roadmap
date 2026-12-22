// Keep this module free of save and I/O so the connector can import it.
import { LAB_ARCHIVE_TITLE } from './document-path';
import type { BulkRowOutcome } from './bulk-row-target';
import { rootIdOf } from './merge';
import type { FileDocument } from './roadmap-file';
import type { DocumentType } from './validation';

// Synthesized lab PDF entries must never appear in Documents.
// Real biopsy and histology reports are never flagged.
export const LAB_ARCHIVE_FLAG = 'labArchive';

// Ids of the lab rows this import wrote.
export const LAB_ARCHIVE_ROWS = 'rows';

export interface DocumentFields {
  documentType: string;
  title: string;
  documentDate: string | null;
  contentMd: string;
  metadata: Record<string, unknown>;
  sourceFileName: string | null;
}

// The caller hashes the original bytes to lowercase hex. JavaScriptCore has no crypto.subtle.
export const documentKey = (sha256Hex: string): string => `sha256-${sha256Hex}`;

export interface DocumentView {
  id: string;
  documentType: string;
  title: string;
  documentDate: string | null;
  contentMd: string;
  metadata: Record<string, unknown>;
  sourceFileName: string | null;
  createdAt: string;
  // Path of the archived original in the user's cloud.
  fileRef: string | null;
  // 'sha256-<hex>' of the original's bytes.
  contentHash: string | null;
  // Decides the preview when the ref has no extension.
  mimeType: string | null;
}

export function documentView(d: FileDocument): DocumentView {
  return {
    id: d.id,
    documentType: d.type,
    title: d.title,
    documentDate: d.date,
    contentMd: d.extractedText,
    metadata: d.metadata ?? {},
    sourceFileName: d.sourceFileName ?? null,
    createdAt: d.addedAt,
    fileRef: d.fileRef || null,
    contentHash: d.contentHash || null,
    mimeType: d.mimeType || null,
  };
}

// Unflagged archives have empty text. A real pathology report has extracted markdown.
export function isLabArchiveDocument(doc: {
  documentType: string;
  title: string;
  contentMd: string;
  metadata: Record<string, unknown>;
}): boolean {
  // Must handle any stored shape.
  if (typeof doc !== 'object' || doc === null) return false;
  const { metadata, contentMd } = doc as { metadata?: unknown; contentMd?: unknown };
  if (typeof metadata === 'object' && metadata !== null && (metadata as Record<string, unknown>)[LAB_ARCHIVE_FLAG] === true) return true;
  return (
    doc.documentType === 'pathology_report' &&
    doc.title === LAB_ARCHIVE_TITLE &&
    (contentMd == null || (typeof contentMd === 'string' && contentMd.trim() === '')) // A readable row's text may be null.
  );
}

// Without a list of written lab rows, upload-known judges the archive by date.
export function labArchiveFields(sourceFileName: string | null, reportDate: string | null, rows?: readonly string[]): DocumentFields {
  return {
    documentType: 'pathology_report',
    title: LAB_ARCHIVE_TITLE,
    documentDate: reportDate,
    contentMd: '',
    metadata: { [LAB_ARCHIVE_FLAG]: true, ...(rows?.length ? { [LAB_ARCHIVE_ROWS]: [...rows] } : null) },
    sourceFileName,
  };
}

// Outcomes follow submitted order. Saved rows must follow the written outcomes in order.
// Each result is a lab root id, or null for a skipped row, refusal or vital.
export function writtenLabRows(write: { saved: ReadonlyArray<{ id: string }>; outcomes: readonly BulkRowOutcome[] }): Array<string | null> {
  let next = 0;
  return write.outcomes.map((outcome) => {
    if (outcome !== 'written') return null;
    const row = write.saved[next++];
    return row && 'metricName' in row ? rootIdOf(row.id) : null;
  });
}

// Use a file identity unique in the pick, never a display name two files can share.
// Return a Map so a filename like __proto__ is only a key.
export function labRowsByFile(rows: ReadonlyArray<string | null>, files: ReadonlyArray<string | null | undefined>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  rows.forEach((id, i) => {
    const file = files[i];
    if (id && file) out.set(file, [...(out.get(file) ?? []), id]);
  });
  return out;
}

// A replacement must never lose the stored original.
export function withStoredOriginal<T extends Pick<FileDocument, 'fileRef' | 'mimeType'>>(row: T, from: Pick<FileDocument, 'fileRef' | 'mimeType'> | undefined): T {
  return from?.fileRef && !row.fileRef ? { ...row, fileRef: from.fileRef, mimeType: from.mimeType } : row;
}

export function listedRows(d: { metadata?: Record<string, unknown> | null }): string[] | null {
  const rows = d.metadata?.[LAB_ARCHIVE_ROWS];
  return Array.isArray(rows) ? rows.filter((id): id is string => typeof id === 'string') : null;
}

// ChatGPT renames re-dropped files labs(1).pdf or labs (2).pdf.
// Compare only. Keep sourceFileName as given.
export function dedupFileName(name: string): string {
  return name.replace(/ ?\(\d+\)(?=\.[^.]*$|$)/, '');
}

// An empty fileRef means no original is stored yet.
export function documentRow(d: DocumentFields, row: Pick<FileDocument, 'id' | 'contentHash' | 'mimeType' | 'addedAt'>): FileDocument {
  return {
    id: row.id, title: d.title, type: d.documentType as DocumentType, date: d.documentDate,
    fileRef: '', contentHash: row.contentHash, mimeType: row.mimeType, extractedText: d.contentMd,
    addedAt: row.addedAt, metadata: d.metadata, sourceFileName: d.sourceFileName,
  };
}
