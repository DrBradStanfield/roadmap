// Nothing here may log a file name, URL, value or extracted text.
import JSZip from 'jszip';
import { IMPORT_LIMITS } from '../../packages/health-core/src/import-hints';
import { isImportableEntryName, fileNameLine, inflateCapped } from '../../packages/health-core/src/lab-extraction';
import { MAX_IMPORT_FILES_PER_CALL } from '../../packages/health-core/src/mcp-tool-contract';

export const MAX_IMPORT_FILE_BYTES = IMPORT_LIMITS.fileMb * 1024 * 1024;
export const MAX_IMPORT_ZIP_BYTES = IMPORT_LIMITS.zipMb * 1024 * 1024;

export type SniffedType = 'application/pdf' | 'application/zip' | 'image/jpeg' | 'image/png';

// Never trust a declared MIME type or file name.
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

const MAX_SKIPPED_ROWS = 20;
// JSZip spends CPU per entry before inflation, regardless of the declared count.
export const MAX_ZIP_ENTRIES = IMPORT_LIMITS.zipEntries;

// Run before JSZip parses. Counting signatures can overcount but never undercount.
// A native search crawls on repeated 0x50 bytes.
export function zipRefusal(bytes: Uint8Array): 'too_many' | 'unreadable' | null {
  let entries = 0;
  let end = -1;
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] !== 0x50 || bytes[i + 1] !== 0x4b) continue;
    if (bytes[i + 2] === 0x01 && bytes[i + 3] === 0x02 && ++entries > MAX_ZIP_ENTRIES) return 'too_many';
    if (bytes[i + 2] === 0x05 && bytes[i + 3] === 0x06) end = i;
  }
  // Only the last end record can send JSZip into its ZIP64 extra-data loop.
  // Crafted bytes can keep that loop spinning.
  if (end < 0 || end + 22 > bytes.length) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset + end, 22);
  const zip64 = [4, 6, 8, 10].some((at) => view.getUint16(at, true) === 0xffff) || [12, 16].some((at) => view.getUint32(at, true) === 0xffffffff);
  return zip64 ? 'unreadable' : null;
}

// Share one budget across all ZIPs in a call. Return deferred ZIPs in remaining.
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
    // Names are untrusted labels. Never read from those paths.
    // Only zipMemberName cuts the full name, matching web upload.
    listed.push({ name: fileNameLine(relativePath), entry });
  });
  // Count every member opened, even oversized or unreadable ones.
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
    // Cap bytes as they inflate. A ZIP bomb can declare a small size.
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
