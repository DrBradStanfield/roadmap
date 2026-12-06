/**
 * The bytes half of `import_documents` (US-35): what kind a file is, by magic
 * bytes alone, and what a ZIP holds, opened under the caps. Split from
 * `mcp-import.server.ts`, which reads, extracts and parks.
 *
 * NOTHING HERE MAY LOG A FILE NAME, A URL, A VALUE OR EXTRACTED TEXT (AC9).
 */
import JSZip from 'jszip';
import { IMPORT_LIMITS } from '../../packages/health-core/src/import-hints';
import { isImportableEntryName, fileNameLine, inflateCapped } from '../../packages/health-core/src/lab-extraction';
import { MAX_IMPORT_FILES_PER_CALL } from '../../packages/health-core/src/mcp-tool-contract';

/** One PDF or image. Pages reach the model as images, so 5 MB of scans is already many pages. The hint table names the number. */
export const MAX_IMPORT_FILE_BYTES = IMPORT_LIMITS.fileMb * 1024 * 1024;
/** One ZIP, as downloaded. */
export const MAX_IMPORT_ZIP_BYTES = IMPORT_LIMITS.zipMb * 1024 * 1024;

// ---------------------------------------------------------------------------
// Bytes: what kind, and what is inside
// ---------------------------------------------------------------------------

export type SniffedType = 'application/pdf' | 'application/zip' | 'image/jpeg' | 'image/png';

/** The type the bytes say they are. A declared mime type or a name is never consulted (AC4). */
export function sniff(bytes: Uint8Array): SniffedType | null {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) return 'application/pdf';
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return 'application/zip';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  return null;
}

export interface ZipEntryBytes {
  name: string;
  bytes: Uint8Array;
  mimeType: SniffedType;
}

/** Skipped members a ZIP names one by one; past these, one count per reason (AC5b). */
const MAX_SKIPPED_ROWS = 20;
/** Members a ZIP may list at all: parsing the directory costs CPU per entry, before any inflate (AC5b). */
export const MAX_ZIP_ENTRIES = IMPORT_LIMITS.zipEntries;

/**
 * Why JSZip must not parse these bytes, or null (AC5b), in one pass of plain
 * byte compares (a native search crawls on bytes like `PPPP…`). Over
 * `MAX_ZIP_ENTRIES` central-directory signatures is `too_many`: JSZip parses
 * every record it finds, whatever count the directory declares, and each starts
 * with the signature, so the count can run high but never low. An end record
 * that sends JSZip to its ZIP64 reader is `unreadable`: that reader's loop over
 * the record's extra data never advances, and crafted bytes keep it spinning
 * until the reader runs out. The check is JSZip's own, on the record it uses
 * (the last), so a ZIP64 signature inside compressed data refuses nothing.
 */
export function zipRefusal(bytes: Uint8Array): 'too_many' | 'unreadable' | null {
  let entries = 0;
  let end = -1;
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] !== 0x50 || bytes[i + 1] !== 0x4b) continue;
    if (bytes[i + 2] === 0x01 && bytes[i + 3] === 0x02 && ++entries > MAX_ZIP_ENTRIES) return 'too_many';
    if (bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) end = i;
  }
  if (end < 0 || end + 22 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + end, 22);
  const zip64 = [4, 6, 8, 10].some((at) => view.getUint16(at, true) === 0xffff) || [12, 16].some((at) => view.getUint32(at, true) === 0xffffffff);
  return zip64 ? 'unreadable' : null;
}

/**
 * Open a ZIP under the caps (AC5): it opens at most `MAX_IMPORT_FILES_PER_CALL`
 * importable entries, kept or skipped (AC5a), each at most `MAX_IMPORT_FILE_BYTES` INFLATED — the
 * bytes are counted as they inflate and the stream is stopped past the cap,
 * so a bomb declaring 1 MB never fills memory. `budget` is the CALL's: every
 * ZIP in one call draws on it, so a call inflates at most that many members
 * in all (AC5b). A ZIP the budget cut short before its own cap is `deferred`,
 * and the caller hands it back in `remaining`. Entries are taken by position;
 * a name is a label (the entry's path inside the ZIP), never a path anything
 * is read from. Nested zips and anything the junk filter drops are skipped by name.
 * A name is one line but NOT cut: `zipMemberName` does the only cut, from the
 * whole path, as the website's upload does, so both file it under one name.
 * Past `MAX_SKIPPED_ROWS` skipped members are counted by reason in `more`, not named.
 */
export async function unzip(bytes: Uint8Array, budget = { left: MAX_IMPORT_FILES_PER_CALL }): Promise<{
  entries: ZipEntryBytes[];
  skipped: Array<{ name: string; reason: string }>;
  more: Array<{ reason: string; count: number }>;
  deferred: boolean;
}> {
  const zip = await JSZip.loadAsync(bytes);
  const entries: ZipEntryBytes[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];
  const more: Array<{ reason: string; count: number }> = [];
  const skip = (name: string, reason: string) => {
    if (skipped.length < MAX_SKIPPED_ROWS) return void skipped.push({ name, reason });
    const counted = more.find((m) => m.reason === reason);
    if (counted) counted.count++;
    else more.push({ reason, count: 1 });
  };
  const listed: Array<{ name: string; entry: JSZip.JSZipObject }> = [];
  zip.forEach((relativePath, entry) => {
    if (entry.dir) return;
    listed.push({ name: fileNameLine(relativePath), entry });
  });
  // Every member opened counts, kept or skipped, so oversized or unreadable
  // members cannot keep it inflating (US-35 AC5a).
  let opened = 0;
  let deferred = false;
  for (const { name, entry } of listed) {
    if (!isImportableEntryName(name)) {
      if (name.toLowerCase().endsWith('.zip')) skip(name, 'nested_zip');
      continue;
    }
    if (opened >= MAX_IMPORT_FILES_PER_CALL || budget.left <= 0) {
      if (opened < MAX_IMPORT_FILES_PER_CALL) deferred = true;
      skip(name, 'too_many');
      continue;
    }
    opened++;
    budget.left--;
    const inflated = await inflateCapped(entry, MAX_IMPORT_FILE_BYTES);
    if (!inflated) {
      skip(name, 'too_large');
      continue;
    }
    const mimeType = sniff(inflated);
    if (!mimeType || mimeType === 'application/zip') {
      skip(name, mimeType ? 'nested_zip' : 'unsupported');
      continue;
    }
    entries.push({ name, bytes: inflated, mimeType });
  }
  return { entries, skipped, more, deferred };
}
