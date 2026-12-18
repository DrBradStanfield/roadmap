// List live documents for the iPhone engine today and the web next (US-73 AC12, US-14 AC8).
// Web twin: MyHealth.tsx HealthRecordsSection, with its rules: live rows only,
// never a lab report's archive row (its values are the record), scan results apart from the rest.
import { byNewestDocument } from './document-path';
import { documentView, isLabArchiveDocument, type DocumentView } from './document-save';
import type { FileDocument, RoadmapFile } from './roadmap-file';

export function documentShelf<ShownDocument>(file: RoadmapFile, shownDocument: (d: DocumentView) => ShownDocument): { scans: ShownDocument[]; others: ShownDocument[] } {
  const live = file.documents
    .filter((d) => !d.deleted && typeof d.id === 'string')
    .map(complete)
    .map(documentView)
    .filter((d) => !isLabArchiveDocument(d))
    .sort(byNewestDocument);
  const scan = (d: { documentType: string }) => d.documentType === 'scan_result';
  return { scans: live.filter(scan).map(shownDocument), others: live.filter((d) => !scan(d)).map(shownDocument) };
}

/** A legacy row may lack fields the schema now names, or hold one of the wrong type (review
 *  R1): each reads as the web's default, so one old row never breaks the screen or blanks
 *  the list. The stored row is not changed. */
function complete(d: FileDocument): FileDocument {
  const text = (value: unknown, otherwise: string) => (typeof value === 'string' ? value : otherwise);
  return {
    ...d, title: text(d.title, ''), type: text(d.type, 'other') as FileDocument['type'], date: typeof d.date === 'string' ? d.date : null,
    extractedText: text(d.extractedText, ''), fileRef: text(d.fileRef, ''), mimeType: text(d.mimeType, ''), addedAt: text(d.addedAt, ''),
    sourceFileName: typeof d.sourceFileName === 'string' ? d.sourceFileName : null,
  };
}
