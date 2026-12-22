// Never log hashes or names or include them in analytics events.
import { dedupFileName, documentView, isLabArchiveDocument, listedRows, type DocumentFields } from './document-rows';
import { isActive } from './blood-tests';
import type { DocumentResult, UnifiedExtractionResult } from './lab-extraction';
import { dayOf, rootIdOf } from './merge';
import { isReadableRow } from './readable-rows';
import type { FileLabValue, RoadmapFile } from './roadmap-file';

export interface Known {
  as: 'document' | 'labReport';
  // No matching live row stores the original. A cloud upload files it behind the held row.
  archiveOnly: boolean;
}

// Check content hashes before any AI read. Count known files without showing or offering them again.
export type KnownIndex = ReadonlyMap<string, Known>;

// Keep links through unreadable rows so they do not break a correction chain.
function activeRoots(all: readonly unknown[], readable: readonly FileLabValue[]): Set<string> {
  const parent = new Map<string, string>();
  for (const r of all as Array<{ id?: unknown; correctsId?: unknown }>) {
    if (typeof r?.id === 'string' && typeof r.correctsId === 'string') parent.set(r.id, r.correctsId);
  }
  const seen = new Set<string>();
  for (const row of readable) {
    if (!isActive(row)) continue;
    for (let id: string | undefined = row.id; id !== undefined && !seen.has(id); id = parent.get(id)) seen.add(id);
  }
  return new Set([...seen].map(rootIdOf));
}


// Erased rows must already be gone from the record.
export function knownIndex(record: RoadmapFile): KnownIndex {
  const labRows = record.labValues.filter((r) => isReadableRow('labValues', r));
  const active = activeRoots(record.labValues, labRows);
  const activeDays = new Set(labRows.filter(isActive).map((r) => dayOf(r.recordedAt)));
  const index = new Map<string, Known>();
  const rank = (k: Known) => (k.archiveOnly ? 0 : 2) + (k.as === 'document' ? 1 : 0);
  for (const d of record.documents) {
    if (!isReadableRow('documents', d) || d.deleted || !d.contentHash) continue;
    const lab = isLabArchiveDocument(documentView(d));
    if (lab) {
      // Without a row list, any active value on the report date keeps the archive known.
      const rows = listedRows(d);
      if (rows ? !rows.some((id) => active.has(rootIdOf(id))) : !activeDays.has(d.date ?? '')) continue;
    }
    const next: Known = { as: lab ? 'labReport' : 'document', archiveOnly: !d.fileRef };
    const held = index.get(d.contentHash);
    if (!held || rank(next) > rank(held)) index.set(d.contentHash, next);
  }
  return index;
}

export function knownAs(index: KnownIndex, hash: string): Known | null {
  return index.get(hash) ?? null;
}

// Match before the person’s fixes. A guessed type can change on reread and save a duplicate.
// Never match lab reports by name and day. Different reports can share both.
export function legacyMatch(record: RoadmapFile, name: string, read: DocumentFields): boolean {
  if (isLabArchiveDocument(read)) return false;
  const base = dedupFileName(name);
  return record.documents.some((d) =>
    isReadableRow('documents', d) && !d.deleted && !d.contentHash && d.sourceFileName != null &&
    dedupFileName(d.sourceFileName) === base &&
    (d.date ?? null) === (read.documentDate ?? null) && !isLabArchiveDocument(documentView(d)));
}

export function readIsLegacy(record: RoadmapFile, name: string, extraction: Pick<UnifiedExtractionResult, 'classification' | 'document'>): boolean {
  const doc = extraction.classification === 'lab_report' ? null : extraction.document;
  return !!doc && legacyMatch(record, name, readDocumentFields(doc, name));
}

export const readDocumentFields = (doc: DocumentResult, sourceFileName: string): DocumentFields => ({
  documentType: doc.classification, title: doc.title, documentDate: doc.documentDate ?? null,
  contentMd: doc.contentMarkdown ?? '', metadata: doc.metadata ?? {}, sourceFileName,
});
