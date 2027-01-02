import { documentBlocks, IPHONE_BLOCK_RULES, type DocumentBlock } from '../../packages/health-core/src/document-blocks';
import { DOCUMENT_TYPE_LABELS } from '../../packages/health-core/src/document-path';
import type { DocumentView } from '../../packages/health-core/src/document-save';
import { originalPreview } from '../../packages/health-core/src/file-kinds';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { documentShelf as selectDocuments } from '../../packages/health-core/src/record-documents';

export interface ShownDocument {
  id: string;
  title: string;
  typeLabel: string;
  /** YYYY-MM-DD, or null when the document gave none. */
  day: string | null;
  /** The extracted markdown. */
  content: string;
  /** An older engine sends no blocks and the page splits `content` itself. */
  blocks: DocumentBlock[];
  sourceFileName: string | null;
  /** Null for a text-only row. A null previewName means Quick Look may not open the original. */
  original: { name: string; mimeType: string; previewName: string | null } | null;
}

/** Each group is in `byNewestDocument` order. */
export interface DocumentShelf {
  scans: ShownDocument[];
  others: ShownDocument[];
}

export function documentShelf(file: RoadmapFile): DocumentShelf {
  return selectDocuments(file, shownDocument);
}

/** A star between two digits is a lab unit (10*3/uL), never emphasis, and so are the two stars of 10**9/L: escaped for the phones' own markdown, and left alone in code, where an escape would show. */
const keepUnitStars = (text: string) => text.replace(/(?<!`)(`+)(?!`)[^]*?(?<!`)\1(?!`)|\d\*(?=\d)|10\*\*(?=\d+ ?\/)/g, (all, marks?: string) => (marks ? all : all.replace(/\*/g, '\\*')));

/** After the split, so a stray mark in one line or cell cannot reach the next. */
function withUnitStars(block: DocumentBlock): DocumentBlock {
  switch (block.kind) {
    case 'heading': case 'paragraph': return { ...block, text: keepUnitStars(block.text) };
    case 'bullets': return { ...block, items: block.items.map(keepUnitStars) };
    case 'numbered': return { ...block, items: block.items.map((item) => ({ ...item, text: keepUnitStars(item.text) })) };
    case 'table': return { ...block, rows: block.rows.map((row) => row.map(keepUnitStars)) };
  }
}

export function letterBlocks(content: string, title: string) {
  return documentBlocks(content, title, IPHONE_BLOCK_RULES).map(withUnitStars);
}

function shownDocument(d: DocumentView): ShownDocument {
  return {
    id: d.id,
    title: d.title,
    typeLabel: DOCUMENT_TYPE_LABELS[d.documentType] ?? d.documentType,
    day: d.documentDate,
    content: d.contentMd,
    blocks: letterBlocks(d.contentMd, d.title),
    sourceFileName: d.sourceFileName,
    original: d.fileRef ? { name: d.fileRef.split('/').pop() || d.fileRef, mimeType: d.mimeType ?? '', previewName: originalPreview(d.fileRef, d.mimeType)?.name ?? null } : null,
  };
}
