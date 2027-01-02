import { VIEWABLE_KINDS } from './file-kinds';
import { IMPORT_LIMITS } from './import-hints';
import { isImportableEntryName } from './lab-extraction';

const MB = 1024 * 1024;

export type UploadPlatform = 'web' | 'phone';
// The web build can use the person’s own Anthropic key. An omitted reader means server.
export const UPLOAD_READERS = ['server', 'ownKey'] as const;
export type UploadReader = (typeof UPLOAD_READERS)[number];

const IN_FLIGHT = { sendsInFlight: 5, convertsInFlight: 3, listsInFlight: 2 } as const;

const SHARED = {
  fileBytes: IMPORT_LIMITS.websiteFileMb * MB,
  zipBytes: IMPORT_LIMITS.zipMb * MB,
  filesPerPick: IMPORT_LIMITS.websiteFiles,
  zipMembers: IMPORT_LIMITS.websiteFiles,
  pdfPages: IMPORT_LIMITS.websitePdfPages,
  textPageChars: IMPORT_LIMITS.websiteTextPageChars,
  // Read a page as text only above this character count. The web joins runs with spaces.
  // The phone counts the page’s text.
  textPageThreshold: 50,
  pdfRenderScale: 1.5,
  pdfMaxRenderSide: 2000,
  pdfJpegQuality: 0.8,
} as const;

// Half a page wide and a fifth high can hold a table. Count each raster separately.
export const PDF_TABLE_SHARE = 0.10;
export const PDF_PICTURE_NOTE = 'The picture shows the same page as the text above. Return each result once.';
export type PdfPageMode = 'text' | 'image' | 'both';

export function pdfPageMode(textLength: number, pictureShare: number): PdfPageMode {
  if (textLength <= SHARED.textPageThreshold) return 'image';
  return pictureShare >= PDF_TABLE_SHARE ? 'both' : 'text';
}

// Bound the scan before allocating a canvas or thumbnail.
export function pdfRenderScaleFor({ width, height }: { width: number; height: number }): number {
  return Math.min(SHARED.pdfRenderScale, SHARED.pdfMaxRenderSide / Math.max(width, height));
}

export const UPLOAD_LIMITS = {
  web: {
    ...SHARED,
    // Long side of a picked photo as sent, in pixels.
    photoPx: 1200,
    ...IN_FLIGHT,
  },
  phone: {
    ...SHARED,
    /** Total byte cap for a folder's reports or a ZIP's members. */
    folderBytes: 200 * MB,
    // Long side of a picture or scanned page as sent, in pixels.
    photoPx: 2000,
    ...IN_FLIGHT,
  },
} as const;

// Use each value’s printed day and list refused rows under “Not saved” when requested.
// Without `undatedPrev`, the server leaves out previous values with no full date.
export interface RequestFlags { ownDates: boolean; undatedPrev: boolean; refusedRows: boolean }
export function requestFlags(platform: UploadPlatform): RequestFlags {
  return { ownDates: true, undatedPrev: platform === 'web', refusedRows: true };
}

// `previewEdits` includes edits in the preview even for values that are not sent.
export interface ReviewFlags { previewEdits: boolean }
export function reviewFlags(platform: UploadPlatform): ReviewFlags {
  return { previewEdits: platform === 'web' };
}

/** `hidden`: archive junk or a dotfile (ZIP members only). */
export type FileVerdict = 'keep' | 'tooLarge' | 'unsupported' | 'hidden';

const PHONE_FILE_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'heic'];
export const PHONE_FILE_TYPES: Readonly<Record<string, string>> = Object.fromEntries(
  PHONE_FILE_EXTENSIONS.map((e) => [e, VIEWABLE_KINDS.find((k) => (k.extensions as readonly string[]).includes(e))?.type ?? '']),
);
const PHONE_MEMBER_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'];

// A leading dot alone gives no extension, as in Swift’s pathExtension.
function extensionOf(path: string): string {
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  return dot > 0 ? last.slice(dot + 1).toLowerCase() : '';
}

// On the web, keep only means the size passed. Readers check the name and MIME type.
export function fileVerdict({ name, bytes, kind, platform }: { name: string; bytes: number; kind?: 'file' | 'zip'; platform: UploadPlatform }): FileVerdict {
  const limits = UPLOAD_LIMITS[platform];
  const zip = (kind ?? (extensionOf(name) === 'zip' ? 'zip' : 'file')) === 'zip';
  if (bytes > (zip ? limits.zipBytes : limits.fileBytes)) return 'tooLarge';
  if (zip || platform === 'web') return 'keep';
  return PHONE_FILE_EXTENSIONS.includes(extensionOf(name)) ? 'keep' : 'unsupported';
}

export function zipMemberVerdict(path: string, platform: UploadPlatform): FileVerdict {
  if (platform === 'web') {
    if (isImportableEntryName(path)) return 'keep';
    return isImportableEntryName(`${path}.pdf`) ? 'unsupported' : 'hidden';
  }
  const last = path.slice(path.lastIndexOf('/') + 1);
  if (path.includes('__MACOSX') || last.startsWith('.')) return 'hidden';
  return PHONE_MEMBER_EXTENSIONS.includes(extensionOf(path)) ? 'keep' : 'unsupported';
}
