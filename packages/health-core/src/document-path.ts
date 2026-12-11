/**
 * Document file paths — the organised-archive scheme (Brad's design, 2026-06-10).
 *
 * Raw uploads live in the USER's own cloud, next to the JSON record, sorted
 * into human folders by the AI's classification and named date-first so every
 * cloud UI lists them chronologically:
 *
 *   Lab results/2024-05-10 Lipid panel.pdf
 *   Scans/2025-01-22 Chest X-ray.jpg
 *
 * The returned path IS the FileDocument.fileRef — adapters map it to storage
 * (Dropbox/GitHub/WebDAV use it verbatim; Drive maps each top folder to a real
 * subfolder of 'Health Plan by Dr Brad').
 */
import type { DocumentType } from './validation';
import { isCalendarDay } from './measurement-history';
import { localDay, stampInstant } from './merge';

/**
 * Title of the row the website's upload writes for a lab PDF it archives
 * (`labArchiveFields`, document-rows.ts), which its Documents list hides: the values
 * are the record, the row is the file. The connector writes the same row
 * without the blob, and the widget's `isLabArchiveDocument` recognises it.
 */
export const LAB_ARCHIVE_TITLE = 'Blood test results';

/** AI classification → human folder. Few folders, deliberately. */
export const DOCUMENT_FOLDERS: Record<DocumentType, string> = {
  pathology_report: 'Lab results',
  scan_result: 'Scans',
  clinic_letter: 'Clinic letters',
  discharge_summary: 'Clinic letters',
  vaccination_record: 'Other documents',
  other: 'Other documents',
};

/** Each classification as the Documents list and viewer name it: the web and the iPhone app. */
export const DOCUMENT_TYPE_LABELS: Record<string, string> = {
  scan_result: 'Scan Result',
  clinic_letter: 'Clinic Letter',
  discharge_summary: 'Discharge Summary',
  pathology_report: 'Pathology Report',
  vaccination_record: 'Vaccination Record',
  other: 'Document',
};

/**
 * The Documents list's order, on the web and the iPhone (Brad 2026-11-09; US-14 AC8,
 * US-73 AC12): the newest document date first, an undated one last, and on one date
 * the later filed first, by instant (`stampInstant`: offsets and precision never reorder
 * them); a filing stamp that is absent or unreadable counts as the oldest. A legacy row's
 * missing date is undated. A comparator for `sort` on a copy.
 */
export function byNewestDocument(
  a: { documentDate?: string | null; createdAt?: string | null },
  b: { documentDate?: string | null; createdAt?: string | null },
): number {
  const [dayA, dayB] = [a.documentDate || null, b.documentDate || null];
  if (dayA !== dayB) {
    if (dayA === null) return 1;
    if (dayB === null) return -1;
    return dayB.localeCompare(dayA);
  }
  const [filedA, filedB] = [filedAt(a.createdAt), filedAt(b.createdAt)];
  return filedA === filedB ? 0 : filedB > filedA ? 1 : -1;
}

function filedAt(stamp: string | null | undefined): number {
  const at = stampInstant(stamp);
  return Number.isNaN(at) ? -Infinity : at;
}

/** Longest file name we'll generate (excluding folder), extension included. */
const MAX_NAME_LENGTH = 80;

/**
 * Make a title safe as a file name on every backend: drop half of an emoji
 * left without its other half (no URL can carry it; US-14 AC6b), strip path
 * separators and characters Windows/Drive/Dropbox reject, collapse whitespace,
 * trim trailing dots and spaces, mixed too (Windows). Falls back to 'Document'
 * when nothing survives.
 */
export function sanitizeTitle(title: string): string {
  const cleaned = title
    .replace(/[\uD800-\uDFFF]/gu, '') // with `u`, matches only a half without its pair
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '');
  return cleaned || 'Document';
}

/** Lowercased extension (with dot) from a source file name, '' if none. */
export function extensionOf(sourceFileName: string | null | undefined): string {
  const match = /\.([A-Za-z0-9]{1,8})$/.exec(sourceFileName ?? '');
  return match ? `.${match[1].toLowerCase()}` : '';
}

/**
 * Decompose a fileRef built by buildDocumentRef. Compose + decompose live in
 * this one module so the "<folder>/<name>" contract has a single home (the
 * Drive adapter maps the folder to a real Drive subfolder; the path-native
 * backends use the string verbatim).
 */
export function splitDocumentRef(ref: string): { folder: string | null; name: string } {
  const i = ref.indexOf('/');
  return i === -1 ? { folder: null, name: ref } : { folder: ref.slice(0, i), name: ref.slice(i + 1) };
}

/**
 * Build the fileRef for an upload: `<folder>/<YYYY-MM-DD> <title><ext>`.
 *
 * - `date`: the DOCUMENT's own date (AI-extracted, user-corrected in review).
 *   Anything but a real calendar day (none, or a crafted file's "../../x")
 *   becomes today's local date, so the ref never leaves its folder (US-14 AC2).
 * - `existingRefs`: the refs already in the user's file — name collisions get
 *   a " (2)" / " (3)" suffix so nothing is ever overwritten.
 */
export function buildDocumentRef(opts: {
  type: DocumentType;
  title: string;
  date: string | null | undefined; // YYYY-MM-DD
  sourceFileName?: string | null;
  existingRefs: Iterable<string>;
}): string {
  const folder = DOCUMENT_FOLDERS[opts.type] ?? 'Other documents';
  const ext = extensionOf(opts.sourceFileName);
  const date = opts.date && isCalendarDay(opts.date) ? opts.date : localDay(new Date());
  let base = `${date} ${sanitizeTitle(opts.title)}`;
  if (base.length + ext.length > MAX_NAME_LENGTH) {
    // A cut between the two halves of an emoji keeps half a character, which
    // no URL can carry: drop the half (US-14 AC6).
    // Then no dot or space at the end, as sanitizeTitle leaves none (US-14 AC6a).
    base = base.slice(0, MAX_NAME_LENGTH - ext.length).replace(/[\uD800-\uDBFF]$/, '').replace(/[.\s]+$/, '');
  }

  const taken = new Set<string>();
  for (const ref of opts.existingRefs) taken.add(ref.toLowerCase());

  let candidate = `${folder}/${base}${ext}`;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    candidate = `${folder}/${base} (${n})${ext}`;
  }
  return candidate;
}
