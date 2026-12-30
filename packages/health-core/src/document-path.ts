import type { DocumentType } from './validation';
import { isCalendarDay } from './measurement-history';
import { localDay } from './merge';
import { timeOf } from './record-time';
import { compareStored } from './english';

/** Matched by `isLabArchiveDocument` to hide archived lab PDF rows from the Documents list. */
export const LAB_ARCHIVE_TITLE = 'Blood test results';

export const DOCUMENT_FOLDERS: Record<DocumentType, string> = {
  pathology_report: 'Lab results',
  scan_result: 'Scans',
  clinic_letter: 'Clinic letters',
  discharge_summary: 'Clinic letters',
  vaccination_record: 'Other documents',
  other: 'Other documents',
};

export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  scan_result: 'Scan Result',
  clinic_letter: 'Clinic Letter',
  discharge_summary: 'Discharge Summary',
  pathology_report: 'Pathology Report',
  vaccination_record: 'Vaccination Record',
  other: 'Document',
};

/** Sort a copy so the record keeps its order. */
export function byNewestDocument(
  a: { documentDate?: string | null; createdAt?: string | null },
  b: { documentDate?: string | null; createdAt?: string | null },
): number {
  const [dayA, dayB] = [a.documentDate || null, b.documentDate || null];
  if (dayA !== dayB) {
    if (dayA === null) return 1;
    if (dayB === null) return -1;
    return compareStored(dayB, dayA);
  }
  const [filedA, filedB] = [timeOf(a.createdAt), timeOf(b.createdAt)];
  return filedA === filedB ? 0 : filedB > filedA ? 1 : -1;
}

/** UTF-16 code units including extension, excluding folder and collision suffix. */
const MAX_NAME_LENGTH = 80;

/** URLs cannot carry lone surrogates. Windows rejects trailing dots and spaces.
 *  Strip path separators and characters rejected by Windows, Drive or Dropbox. */
export function sanitizeTitle(title: string): string {
  const cleaned = title
    .replace(/[\uD800-\uDFFF]/gu, '') // with /u, matches only lone surrogates
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '');
  return cleaned || 'Document';
}

export function extensionOf(sourceFileName: string | null | undefined): string {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(sourceFileName ?? '');
  return match ? `.${match[1].toLowerCase()}` : '';
}

/** Drive maps the folder to a real subfolder. Dropbox, GitHub and WebDAV use the ref verbatim. */
export function splitDocumentRef(ref: string): { folder: string | null; name: string } {
  const i = ref.indexOf('/');
  return i === -1 ? { folder: null, name: ref } : { folder: ref.slice(0, i), name: ref.slice(i + 1) };
}

/** Use today’s local date for invalid dates so "../../x" cannot leave the folder.
 *  Include every existing ref to avoid overwriting an upload. The hash mark keeps
 *  different files apart on copies of the record that have not synced. */
export function buildDocumentRef(opts: {
  type: DocumentType;
  title: string;
  date: string | null | undefined; // Document date, YYYY-MM-DD
  sourceFileName?: string | null;
  contentHash: string; // 'sha256-<hex>'
  existingRefs: Iterable<string>;
}): string {
  const folder = DOCUMENT_FOLDERS[opts.type] ?? 'Other documents';
  const ext = extensionOf(opts.sourceFileName);
  const mark = ` ${opts.contentHash.replace('sha256-', '').slice(0, 8)}`;
  const room = MAX_NAME_LENGTH - mark.length - ext.length;
  const date = opts.date && isCalendarDay(opts.date) ? opts.date : localDay(new Date());
  let base = `${date} ${sanitizeTitle(opts.title)}`;
  if (base.length > room) {
    // A cut can leave a lone surrogate or expose trailing dots and spaces.
    base = base.slice(0, room).replace(/[\uD800-\uDBFF]$/, '').replace(/[.\s]+$/, '');
  }

  const taken = new Set<string>();
  for (const ref of opts.existingRefs) taken.add(ref.toLowerCase());

  base += mark;
  let candidate = `${folder}/${base}${ext}`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    candidate = `${folder}/${base} (${n})${ext}`;
  }
  return candidate;
}
