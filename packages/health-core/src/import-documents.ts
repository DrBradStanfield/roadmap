import { dedupFileName, documentRow, documentView, isLabArchiveDocument, labArchiveFields, listedRows, withStoredOriginal, type DocumentFields } from './document-rows';
import { LAB_ARCHIVE_TITLE } from './document-path';
import type { ImportDocument } from './mcp-import';
import { isReadableRow } from './readable-rows';
import type { FileDocument, RoadmapFile } from './roadmap-file';
import { knownIndex } from './upload-known';

export interface ImportedMatch {
  row: FileDocument;
  by: 'hash' | 'name' | 'name_date';
}

// A portal may name every download Results.pdf. Name alone counts only against a hashless row.
// A deliberately deleted document must never count as a duplicate.
export function isAlreadyImported(file: RoadmapFile, name: string, contentHash: string, date?: string | null): ImportedMatch | null {
  // Only check rows this build reads. An unreadable row's fields may be anything.
  const dead = deadLabRow(file);
  const live = file.documents.filter((d) => isReadableRow('documents', d) && !d.deleted && !dead(d));
  const byHash = contentHash === '' ? undefined : live.find((d) => d.contentHash === contentHash);
  if (byHash) return { row: byHash, by: 'hash' };
  const sameName = (d: FileDocument) => d.sourceFileName != null && dedupFileName(d.sourceFileName) === dedupFileName(name);
  const byNameDate = contentHash === '' && date ? live.find((d) => sameName(d) && d.date === date) : undefined;
  if (byNameDate) return { row: byNameDate, by: 'name_date' };
  // Different dates can mean two reports from the same portal.
  const byName = live.find((d) => d.contentHash === '' && sameName(d) && (!date || !d.date || d.date === date));
  return byName ? { row: byName, by: 'name' } : null;
}

// Once all listed values are gone, allow re-import.
// A declined report has no list and must stay imported.
function deadLabRow(file: RoadmapFile): (d: FileDocument) => boolean {
  const known = knownIndex(file);
  return (d) => isReadableRow('documents', d) && !!d.contentHash && listedRows(d) !== null && isLabArchiveDocument(documentView(d)) && !known.has(d.contentHash);
}

// Each name must identify one file in the payload.
// Tombstone replaced archives, never edit them, and carry forward their lists and original.
export function importDocumentRows(
  file: RoadmapFile, filing: readonly ImportDocument[], labRows: ReadonlyMap<string, string[]>, metadata: Record<string, unknown>, now: string,
): { rows: FileDocument[]; documents: FileDocument[] } {
  const oldLabRows = (hash: string) => (hash ? file.documents.filter((x) => isReadableRow('documents', x) && !x.deleted && x.contentHash === hash && isLabArchiveDocument(documentView(x))) : []);
  const replaced = new Set<string>();
  const rows = filing.map((d) => {
    const lab = d.type === 'pathology_report' && d.title === LAB_ARCHIVE_TITLE;
    const old = lab ? oldLabRows(d.contentHash) : [];
    old.forEach((x) => replaced.add(x.id));
    const list = [...new Set([...old.flatMap((x) => listedRows(x) ?? []), ...(labRows.get(d.sourceFileName) ?? [])])];
    const fields: DocumentFields = lab
      ? labArchiveFields(d.sourceFileName, d.date, list)
      : { documentType: d.type, title: d.title, documentDate: d.date, contentMd: '', metadata: {}, sourceFileName: d.sourceFileName };
    const row = documentRow({ ...fields, metadata: { ...fields.metadata, ...metadata } }, { id: crypto.randomUUID(), contentHash: d.contentHash, mimeType: d.mimeType, addedAt: now });
    return withStoredOriginal(row, old.find((x) => x.fileRef));
  });
  return { rows, documents: file.documents.map((d) => (replaced.has(d.id) ? { ...d, deleted: true } : d)) };
}
