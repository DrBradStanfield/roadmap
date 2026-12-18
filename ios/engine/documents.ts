// My health's Documents (US-73 AC12, US-14 AC8): the clinic letters and scan
// results in the record, as the iPhone lists them. Web twin: MyHealth.tsx
// HealthRecordsSection, with its rules: live rows only, never a lab report's
// archive row (its values are the record), scan results apart from the rest.
import { documentBlocks, IPHONE_BLOCK_RULES, type DocumentBlock } from '../../packages/health-core/src/document-blocks';
import { DOCUMENT_TYPE_LABELS } from '../../packages/health-core/src/document-path';
import type { DocumentView } from '../../packages/health-core/src/document-save';
import { originalPreview } from '../../packages/health-core/src/file-kinds';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { documentShelf as selectDocuments } from '../../packages/health-core/src/record-documents';

/** One document as its row and its page show it. */
export interface ShownDocument {
  id: string;
  title: string;
  /** The web's label for its classification ("Clinic Letter"). */
  typeLabel: string;
  /** YYYY-MM-DD, or null when the document gave none. */
  day: string | null;
  /** The extracted markdown the page shows. */
  content: string;
  /** That markdown as health-core's blocks under the iPhone's rules, which the page draws
   *  (US-14 AC17); an older engine sends none and the page splits `content` itself. */
  blocks: DocumentBlock[];
  sourceFileName: string | null;
  /** The original in the person's cloud, by its file name and type, with the name Quick Look
   *  may open it under (health-core originalPreview, US-14 AC14; null: it may not open); null
   *  for a text-only row. */
  original: { name: string; mimeType: string; previewName: string | null } | null;
}

/** Scan results, then letters and every other document, each in health-core's order (`byNewestDocument`). */
export interface DocumentShelf {
  scans: ShownDocument[];
  others: ShownDocument[];
}

export function documentShelf(file: RoadmapFile): DocumentShelf {
  return selectDocuments(file, shownDocument);
}

function shownDocument(d: DocumentView): ShownDocument {
  return {
    id: d.id,
    title: d.title,
    typeLabel: DOCUMENT_TYPE_LABELS[d.documentType] ?? d.documentType,
    day: d.documentDate,
    content: d.contentMd,
    blocks: documentBlocks(d.contentMd, d.title, IPHONE_BLOCK_RULES),
    sourceFileName: d.sourceFileName,
    original: d.fileRef ? { name: d.fileRef.split('/').pop() || d.fileRef, mimeType: d.mimeType ?? '', previewName: originalPreview(d.fileRef, d.mimeType)?.name ?? null } : null,
  };
}
