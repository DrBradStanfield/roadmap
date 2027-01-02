import type { UnifiedExtractionResult } from './lab-extraction';
import type { FailDetail, UploadFailure } from './upload-failure';
import type { NotSavedReason } from './import-review';
import type { MeasurementRefusal } from './record-edits-bulk';
import type { MetricTypeValue } from './validation';
import type { ChoiceChange, FileChoices } from './upload-choices';
import type { Known } from './upload-known';
import type { ReviewedValue } from './upload-review';
import type { RequestFlags, UploadPlatform, UploadReader } from './upload-rules';

// unreadable means no pages. bytesUnreadable means the device could not read the bytes to hash them.
// keyRateLimit is the key's per-minute limit. It never stops the run.
export type FailReason = 'unreadable' | 'bytesUnreadable' | 'zipUnreadable' | 'zipEmpty' | 'timeout' | 'busy' | 'inboxLimit' | 'dailyLimit' | 'declined' | 'tooLong' | 'server' | 'network'
  | 'keyRefused' | 'noCredit' | 'keyRateLimit' | 'noKey'
  // On iPhone, cannotAttest means the phone cannot prove the app at all. attestFailed means proof failed this time.
  | 'appRefused' | 'tooLarge' | 'cannotAttest' | 'attestFailed';

// A whole run refused before any send.
export type RunRefusal = Extract<FailReason, 'dailyLimit' | 'noKey' | 'server'>;

export type FileStatus =
  | { s: 'unlisted' }
  | { s: 'listing' }
  | { s: 'waiting' }                                       // Waiting for a hash slot.
  | { s: 'hashing' }
  | { s: 'hashed' }                                        // New file waiting for a convert slot.
  | { s: 'known'; as: Known['as'] | 'legacy'; archiveOnly: boolean } // legacy means matched after the read.
  | { s: 'refused'; verdict: 'tooLarge' | 'unsupported' | 'tooMany'; more?: number } // more counts unnamed ZIP members.
  | { s: 'converting' }
  | { s: 'ready'; attempt: number }                        // Pages held for a send slot.
  | { s: 'sending'; attempt: number }
  | { s: 'read'; extraction: UnifiedExtractionResult; choices: FileChoices }
  | { s: 'failed'; reason: FailReason; attempt: number; detail?: FailDetail }
  | { s: 'stopped' };
export type FileStage = FileStatus['s'];

// zip is the ZIP's name for a member. The platform holds the pages by file id.
// original: false means a photo or scan. Never store, count or archive it as an original.
export interface UploadFile {
  id: string; name: string; zip?: string; bytes: number; hash: string | null; original?: false;
  pages: { count: number; truncated: boolean; pageCut?: boolean } | null; status: FileStatus;
}
// unstored counts originals missing from the cloud. Skips count reviewed rows another writer took.
// refused includes review and commit refusals. refusedCodes covers only the commit.
export interface SaveOutcome {
  values: number; documents: number; archived: number; unstored?: number; unconfirmed?: number; skippedValues?: number; skippedLabValues?: number; screenings?: number; labScreenings?: number; screeningsOffered?: number;
  refused?: Array<{ label: string; reason: NotSavedReason } | { line: string }>;
  refusedCodes?: RefusedCode[];
}
// Never include the value or an unknown metric's free text in usage events.
export type RefusedCode =
  | { kind: 'measurement'; reason: MeasurementRefusal['reason']; metricType?: MetricTypeValue }
  | { kind: 'lab'; key: string; reason: 'unit' | 'value'; unit?: string };

// started and firstRead are ISO times.
// The web sets reader once at upload start to word a failed read.
// shownFits explains lost rows on Done. Only reviewedFits authorizes writes.
export interface Pick { shownFits?: string[]; inbox?: { account: string; erase: string }; platform: UploadPlatform; reader?: UploadReader; run: number; files: UploadFile[]; started: string; firstRead: string | null }
export type UploadState =
  | { phase: 'choosing'; platform: UploadPlatform; reader?: UploadReader; run: number }
  | (Pick & { phase: 'consent' })
  | (Pick & { phase: 'open' })                                      // Reading and review at once.
  // reviewed is what the page would write when Save was pressed.
  // Inbox keeps the erase shown at review. Other web uploads use the Save press. The phone uses its session's stamp.
  | (Pick & { phase: 'saving'; attempt: number; reviewed?: ReviewedValue[]; reviewedFits?: string[]; reviewedLetters?: string[]; erase?: string })
  | (Pick & { phase: 'saveFailed'; attempt: number; message: string })
  | (Pick & { phase: 'done'; outcome: SaveOutcome })
  | (Pick & { phase: 'failed'; refused: RunRefusal | null });      // null means only unreadable or empty ZIPs.
export type Open = Extract<UploadState, { phase: 'open' }>;

export interface PickedFile { id: string; name: string; bytes: number; kind: 'file' | 'zip'; original?: false }
// name is the member's path inside the ZIP.
export interface ZipMember { id: string; name: string; bytes: number }

export type UploadEvent =
  | { type: 'alreadyRead'; account: string; erase: string; files: UploadFile[]; now: string }
  | { type: 'picked'; files: PickedFile[]; needsConsent: boolean; now: string }
  | { type: 'consented' }
  | { type: 'listed'; run: number; zip: string; members: ZipMember[] }
  | { type: 'zipFailed'; run: number; zip: string; reason?: 'tooLarge' }
  | { type: 'hashed'; run: number; id: string; hash: string; known: Known | null }
  | { type: 'hashFailed'; run: number; id: string; reason?: 'empty' }
  | { type: 'converted'; run: number; id: string; pages: number; truncated: boolean; pageCut?: boolean }
  | { type: 'convertFailed'; run: number; id: string; reason: 'unreadable' | 'timeout' | 'locked' | 'empty' | 'tooLarge' }
  | { type: 'convertFailed'; run: number; id: string; reason: 'heic' } // Website only. No phone may send it.
  | { type: 'answered'; run: number; id: string; extraction: UnifiedExtractionResult; legacy: boolean; now: string } // legacy means legacyMatch said known.
  | { type: 'sendFailed'; run: number; id: string; failure: UploadFailure; detail?: FailDetail }
  | { type: 'runRefused'; run: number; reason: RunRefusal }
  | { type: 'retry'; id: string | 'all' }
  | { type: 'stop' }
  | { type: 'chose'; id: string; change: ChoiceChange; now: string }
  | { type: 'fitsShown'; ids: string[] }
  | { type: 'replacesLost'; lost: Array<{ id: string; ref: string }> }
  | { type: 'saveStarted'; reviewed?: ReviewedValue[]; reviewedFits?: string[]; reviewedLetters?: string[]; erase?: string }
  | { type: 'saved'; run: number; attempt: number; outcome: SaveOutcome }
  | { type: 'saveFailed'; run: number; attempt: number; message: string }
  | { type: 'close' }    // leaves only when nothing read would be lost
  | { type: 'discard' };

// Answer with the effect's run. For forget, drop the held bytes and pages.
export type UploadEffect =
  | { type: 'list'; run: number; id: string }
  | { type: 'hash'; run: number; id: string }
  | { type: 'convert'; run: number; id: string }
  | { type: 'send'; run: number; id: string; attempt: number; flags: RequestFlags }
  | { type: 'abort'; run: number; ids: string[] }
  | { type: 'forget'; run: number; ids: string[] }
  | { type: 'save'; run: number; attempt: number };

export interface UploadStep { state: UploadState; effects: UploadEffect[] }
