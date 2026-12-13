/**
 * The upload's limits and its verdict on each file (US-12, US-52 AC7): one home for
 * both clients. The web imports these; the iPhone app asks them through the optional
 * engine door `uploadVerdictsJson` (ios/engine/entry.ts) and keeps nothing without an
 * answer (UploadRules.swift `Rules.none`, lead U14). Today's values and rules per platform, where the two still differ
 * (survey D8, D9, D10: later decisions; pinned in __fixtures__/upload-decisions.json).
 * The shared numbers come from IMPORT_LIMITS, which the connector's hints name.
 */
import { VIEWABLE_KINDS } from './file-kinds';
import { IMPORT_LIMITS } from './import-hints';
import { isImportableEntryName } from './lab-extraction';

const MB = 1024 * 1024;

export type UploadPlatform = 'web' | 'phone';
/** Who reads a file: our server, or the web's GitHub Pages build's own Anthropic key (US-12 AC9). Absent: the server. */
export const UPLOAD_READERS = ['server', 'ownKey'] as const;
export type UploadReader = (typeof UPLOAD_READERS)[number];

/** Files read by the server at once, turned into pages at once, and ZIPs opened at once, on both clients (upload-flow.ts, US-12 AC26). */
const IN_FLIGHT = { sendsInFlight: 5, convertsInFlight: 3, listsInFlight: 2 } as const;

/** The caps both clients share, in this key order on each. */
const SHARED = {
  fileBytes: IMPORT_LIMITS.websiteFileMb * MB,
  /** One ZIP cap on both clients (owner ruling Q7, US-12 AC29). */
  zipBytes: IMPORT_LIMITS.zipMb * MB,
  filesPerPick: IMPORT_LIMITS.websiteFiles,
  zipMembers: IMPORT_LIMITS.websiteFiles,
  pdfPages: IMPORT_LIMITS.websitePdfPages,
  textPageChars: IMPORT_LIMITS.websiteTextPageChars,
  /** A PDF page with more characters than this is read as text; one with this many or fewer, as a scan (US-52 AC24).
   *  Each client counts by its own rule: the web its runs joined by spaces, the phone the page's text. */
  textPageThreshold: 50,
  pdfRenderScale: 1.5,
  pdfMaxRenderSide: 2000,
  pdfJpegQuality: 0.8,
} as const;

/** Bound the scan before allocating a canvas or thumbnail (US-12 AC22). */
export function pdfRenderScaleFor({ width, height }: { width: number; height: number }): number {
  return Math.min(SHARED.pdfRenderScale, SHARED.pdfMaxRenderSide / Math.max(width, height));
}

export const UPLOAD_LIMITS = {
  web: {
    ...SHARED,
    /** D10: a picked photo's long side as sent. */
    photoPx: 1200,
    ...IN_FLIGHT,
  },
  phone: {
    ...SHARED,
    /** The most a ZIP's members, or a folder's reports, may hold in all. */
    folderBytes: 200 * MB,
    /** D10: a picture or a scanned page's long side as sent. */
    photoPx: 2000,
    ...IN_FLIGHT,
  },
} as const;

/**
 * What a lab read asks the server for (US-12 AC12, AC14, AC15), as each client sends it today.
 * `ownDates`: file a value on its own printed day. `undatedPrev`: send a previous column with no
 * full day and ask its day (the web's matrix asks it; widget-src upload-api.ts). `refusedRows`:
 * list refused rows under "Not saved". The phone sends no `undatedPrev`, so the server leaves
 * those values out (ios LabReadSender.swift): a known platform difference, to unify later.
 */
export interface RequestFlags { ownDates: boolean; undatedPrev: boolean; refusedRows: boolean }
export function requestFlags(platform: UploadPlatform): RequestFlags {
  return { ownDates: true, undatedPrev: platform === 'web', refusedRows: true };
}

/**
 * What each platform's review does with the person's choices (owner ruling 2026-11-21, web list PR 1b): `previewEdits`, a
 * value not sent is previewed with its edit (`ImportFile.options`). The web's list edits any row; the phone's page has no
 * value-edit control, so its preview stays on the number read (KNOWN phoneEditPreview: when it gets one, this turns on).
 */
export interface ReviewFlags { previewEdits: boolean }
export function reviewFlags(platform: UploadPlatform): ReviewFlags {
  return { previewEdits: platform === 'web' };
}

/** keep: read it. tooLarge: over its cap. unsupported: no reader for its kind. hidden: archive junk or a dotfile. */
export type FileVerdict = 'keep' | 'tooLarge' | 'unsupported' | 'hidden';

/** The phone's readers by extension (LabFileReader.document): PDF and pictures. */
const PHONE_FILE_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png', 'heic'];
/** Each kind a picked file is read as, with its type (file-kinds.ts): a folder's walk keeps these, so it keeps what a direct pick keeps (US-52 AC19). */
export const PHONE_FILE_TYPES: Readonly<Record<string, string>> = Object.fromEntries(
  PHONE_FILE_EXTENSIONS.map((e) => [e, VIEWABLE_KINDS.find((k) => (k.extensions as readonly string[]).includes(e))?.type ?? '']),
);
/** What the phone reads inside a ZIP (UploadReaderKit's old Swift member rule): no .heic. */
const PHONE_MEMBER_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'];

/** The last path component's extension, lowercased, as Swift's `pathExtension` reads it: '' for none or a leading dot alone. */
function extensionOf(path: string): string {
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  return dot > 0 ? last.slice(dot + 1).toLowerCase() : '';
}

/**
 * One picked file (or one ZIP member once inflated) by its name and size. `kind`: 'zip'
 * for a ZIP as picked, 'file' otherwise; left out, the name's extension says (the phone's rule).
 * The size comes first, as both clients check it before they read. Kind by name is the
 * phone's rule: the web's readers decide by name and MIME type (upload-pipeline readPages),
 * so on the web this verdict is keep or tooLarge. Neither client hides a dot name picked
 * on its own, so 'hidden' is a ZIP member's verdict only (zipMemberVerdict).
 */
export function fileVerdict({ name, bytes, kind, platform }: { name: string; bytes: number; kind?: 'file' | 'zip'; platform: UploadPlatform }): FileVerdict {
  const limits = UPLOAD_LIMITS[platform];
  const zip = (kind ?? (extensionOf(name) === 'zip' ? 'zip' : 'file')) === 'zip';
  if (bytes > (zip ? limits.zipBytes : limits.fileBytes)) return 'tooLarge';
  if (zip || platform === 'web') return 'keep';
  return PHONE_FILE_EXTENSIONS.includes(extensionOf(name)) ? 'keep' : 'unsupported';
}

/**
 * A ZIP member by its path. web: health-core's isImportableEntryName (any dot segment,
 * junk lowercased). phone: a dot last component or a case-sensitive `__MACOSX` hides it
 * (LabFileReader's rule, D9: kept as it is until a decision changes it).
 */
export function zipMemberVerdict(path: string, platform: UploadPlatform): FileVerdict {
  if (platform === 'web') {
    if (isImportableEntryName(path)) return 'keep';
    // With a readable extension added, only the junk and dotfile rules can still refuse it.
    return isImportableEntryName(`${path}.pdf`) ? 'unsupported' : 'hidden';
  }
  const last = path.slice(path.lastIndexOf('/') + 1);
  if (path.includes('__MACOSX') || last.startsWith('.')) return 'hidden';
  return PHONE_MEMBER_EXTENSIONS.includes(extensionOf(path)) ? 'keep' : 'unsupported';
}
