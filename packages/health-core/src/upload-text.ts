/**
 * Every upload word both clients show (US-52 AC8c, US-13 AC13, AC14; design
 * docs/drafts/upload-shared-engine.md section 5, the owner's exact texts). Words the review
 * already has are reused from import-review.ts, never restated. The file notices below moved
 * here from the web (UploadNotices.tsx, upload-pipeline.ts, useUploadFlow.ts) unchanged, so a
 * failed file reads the same on both clients.
 */
import { IMPORT_LIMITS } from './import-hints';
import { IMPORT_REVIEW_TEXT, KIND_WORDS, plural } from './import-review';
import { METRIC_LABELS } from './mappings';
import { SHORT_MONTHS } from './record-time';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { MeasurementRefusal } from './record-edits-bulk';
import type { FailDetail } from './upload-failure';
import type { FailReason, RunRefusal } from './upload-flow';
import type { UploadPlatform, UploadReader } from './upload-rules';
import { PRESSURE_ORDER, type DocumentType } from './validation';

export const UPLOAD_LABS_LABEL = 'Upload labs';

/** Section 5, rows 1 to 27, by key, with the words added since; all approved by Brad 2026-11-20. */
export const UPLOAD_TEXT = {
  /** 1. `parts` already joined; with none, the count alone. */
  summaryFiles: (n: number, parts: readonly string[]) => `${plural(n, 'file')}${parts.length ? `: ${parts.join(', ')}` : ''}`,
  /** 2. Reuses the review's "already in your record". */
  partKnown: (k: number) => IMPORT_REVIEW_TEXT.alreadySaved(k),
  partLabReports: (r: number) => plural(r, 'lab report'),
  /** 4. The review's kind words ("8 clinic letters"). */
  partDocuments: (kind: DocumentType, m: number) => plural(m, ...KIND_WORDS[kind]),
  allKnown: 'Everything here is already in your record.',
  progressFiles: (d: number, n: number) => `Reading ${d} of ${n} files`,
  progressZip: (zip: string, m: number, total: number) => `${zip}: ${m} of ${total} inside`,
  stop: 'Stop',
  undatedTitle: 'This report has no date',
  dayOfTest: 'Day of the test',
  failedTitle: (k: number) => `${plural(k, 'file')} not read`,
  retryAll: 'Try again',
  stoppedLine: 'Not read: you stopped the upload.',
  documentsLine: (m: number) => (m === 1 ? '1 letter or document will be saved' : `${m} letters and documents will be saved`),
  noDate: 'No date',
  setDate: 'Set the date',
  removeDate: 'Remove the date',
  filesRow: (n: number) => `Files (${n})`,
  statusKnown: 'Already in your record',
  statusWaiting: 'Waiting',
  statusReading: 'Reading',
  statusRead: 'Read',
  /** `more`: a ZIP's members past those named, on one line (US-12 AC39). */
  statusRefused: (verdict: 'tooLarge' | 'unsupported' | 'tooMany', more?: number) =>
    (verdict === 'tooLarge' ? 'Too large to read' : verdict === 'tooMany' ? (more ? LEFT_OUT_TEXT.line(more) : OVER_LIMIT_TEXT) : 'Not a PDF, photo or ZIP'),
  /** 23. Each part dropped at zero; values alone are the review's own Save. */
  saveBoth: (n: number, m: number) => (m === 0 ? IMPORT_REVIEW_TEXT.save(n) : n === 0 ? `Save ${plural(m, 'document')}` : `Save ${plural(n, 'value')} and ${plural(m, 'document')}`),
  saveWait: (k: number) => `Wait for ${plural(k, 'file')} to finish`,
  saveNothing: 'Nothing new to save',
  /** 26. Each part dropped at zero, as 23. */
  savedLine: (n: number, m: number) => `Saved ${[...(n || !m ? [plural(n, 'value')] : []), ...(m ? [plural(m, 'document')] : [])].join(' and ')}.`,
  archivedLine: (a: number) => `${plural(a, 'original file')} kept in your cloud.`,
  /** The web's done lines for reviewed values another writer beat to their slot (US-12 AC6a; UploadModal.tsx), byte for byte. */
  skippedLine: (n: number, lab: boolean) => `${n} ${lab ? 'additional blood test' : 'blood test'} value${n !== 1 ? 's were' : ' was'} not added. Check your blood test table: a value was already recorded for that date, or changed during review.`,
  /** The web's done line for originals it could not store (UploadModal.tsx), byte for byte: no count. */
  unstoredLine: "The original file couldn't be stored; its details are saved.",
  /** The same, for a Save that saved no details (a lab report with nothing ticked): Brad's words, 2026-11-23. */
  unstoredAlone: "The original file couldn't be stored.",
  /** The iPhone's own word for the done screen's button and a picker's confirm (section 5 reuses "Done"). */
  done: 'Done',
  /** The Save label when Save files only originals (moved from the web's old review, ReviewOverview.tsx `saveLabel`). */
  saveOriginals: (a: number) => `Save ${plural(a, 'original')}`,
  /** Why Save waits while a report needs its day. */
  chooseDay: 'Choose the day of the test',
  /** A conflict whose Replace is on (the web shows only the ticked box). */
  replaces: 'Replaces the value in your record.',
  /** The Save button's words while it saves, and the close button's two words, moved byte for byte from the web's old
   *  review (ReviewTable.tsx) and UploadModal.tsx's Cancel while files are read. */
  saving: 'Saving...',
  cancel: 'Cancel',
  close: 'Close',
  /** The web's reading line before any file is sent, and its window's frame while the window's code loads (US-12
   *  AC34); moved byte for byte from lib/upload-read.ts. */
  preparing: 'Preparing upload...',
} as const;

/**
 * What the upload is, said before anything is picked (US-12 AC32, US-52 AC13b): the web's sentences, the
 * drawing's words, which LabUploadExplainer.swift also draws (pinned by ios/engine/upload-explainer-wording.test.ts),
 * and the web's connect panel. Brad approved the words 2026-11-23 ('Do it'); three sentences corrected for truth
 * after review the same day. The reader sentences follow the "our server" copy rule (storage-notice.test.tsx).
 */
export const UPLOAD_EXPLAINER_TEXT = {
  what: 'Add your medical records: a ZIP, PDFs or photos. We read the test results in your lab reports and clinic letters. You review them before anything is saved.',
  reader: {
    server: 'Claude reads them through our server, which keeps no copy.',
    ownKey: 'Claude reads them with your own Anthropic key. No server of ours sees them.',
  } satisfies Record<UploadReader, string>,
  letter: 'Letter',
  labReport: 'Lab report',
  record: 'Your record',
  /** Names only, never a value. */
  results: ['LDL', 'HbA1c', 'ApoB'],
  connectTitle: 'Keep the original files too?',
  connectText: 'Connect your own Dropbox or Google Drive and your original files are kept there, in folders such as Lab results, Clinic letters and Scans. Without it, what we read from each file is saved, but the file itself is not kept.',
  connectButton: 'Choose where to keep it',
  connectSkip: 'Continue without keeping the files ›',
} as const;

/**
 * A read value's words as the web's old review said them, moved here byte for byte so both clients say
 * the same: what the report printed when the unit was guessed (review-matrix.ts), and the Replace
 * control on a value whose day the record already holds (ReviewMatrix.tsx).
 */
export const REVIEW_CELL_TEXT = {
  printed: (value: string | number, unit: string) => `Printed: ${value} ${unit || '(no unit)'}`,
  replace: 'Replace',
  /** The Replace box's spoken name: the test and the day it would correct (the old ReviewMatrix.tsx aria-label). */
  replaceLabel: (test: string, day: string) => `Replace the saved ${test} value from ${day}`,
  /** A value whose unit the read guessed, in the iPhone's old review's words (LabReviewView.swift, gone), byte for byte. */
  checkUnit: 'Check this value and its unit against the report',
  /** A row whose value the record already holds, equal, on its day: the web list's caption (Brad 2026-11-21, US-13 AC26). */
  alreadyInRecord: 'Already in your record',
  /** A row's accessible name (the pattern Brad approved 2026-11-21): the Replace label's "<test> value from", then where it
   *  was read; a later reading of the test there adds "another reading" (NOT_SAVED_TEXT.sameDay's words). */
  rowName: (test: string, from: string, again: boolean) => `${test} ${ROW_NAME_PARTS.valueFrom} ${from}${again ? `, ${ROW_NAME_PARTS.again}` : ''}`,
} as const;

/** `rowName`'s own words, which the web's list names each value with beside the test, file and day it shows (US-13 AC10). */
export const ROW_NAME_PARTS = { valueFrom: 'value from', again: 'another reading' } as const;

/** A previous column's day control, moved from the web's old grid byte for byte: its names (ReviewMatrix.tsx aria-label) and,
 *  while an undated one has no day, its limits: a day in its printed month, before its report's day (ReviewTable.tsx). */
export const DAY_CONTROL_TEXT = {
  /** Both previous columns' name on the list (owner ruling 2026-11-21); a dated one adds the day it printed. */
  previous: 'Choose the date of the previous results',
  /** A date button's day while none is picked: the grid's date cell's (DraftDateCell.tsx), moved byte for byte. */
  noDay: '—',
  /** `month` YYYY-MM, `before` YYYY-MM-DD; either unknown, left out. */
  pickDay: (month: string | null, before: string | null) => `Pick a day${month ? ` in ${longDate(month)}` : ''}${before ? ` before ${longDate(before)}` : ''}`,
} as const;

/** A held value no reader can read is never echoed (US-65 AC3): the agent tools' words for it (mcp-refusals.ts), shared. */
export const UNREADABLE_VALUE_TEXT = 'a value this app cannot read';

/** "5 Jan 2019" for 2019-01-05, "Jun 2025" for 2025-06; null for anything else (moved from the web's
 *  review-dates.ts, byte for byte, so both clients write a day the same way). */
export function longDate(day: string): string | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(day);
  const month = m ? SHORT_MONTHS[Number(m[2]) - 1] ?? m[2] : '';
  return m && `${m[3] ? `${Number(m[3])} ` : ''}${month} ${m[1]}`;
}

/** A file not fully read, as the web's notices word it (US-12 AC9); moved from UploadNotices.tsx. */
export const FILE_NOTICE_TEXT = {
  openFailed: 'Could not open it. It may be password-protected, damaged, or not a PDF, photo or .docx file.',
  tooLarge: `Too large to read. The limit is ${IMPORT_LIMITS.websiteFileMb} MB per file.`,
  truncated: 'This file is long, so only its first part was read.',
  documentOnly: 'Filed as a document. No blood test values found.',
  noValues: 'No blood test values found.',
  serverError: 'Our server could not read it. Please try again.',
  limitError: 'Not read. The daily upload limit was reached.',
  refused: 'Not read. Claude declined to read this file, so trying again will not help.',
  tooLong: 'Not read. The file is too long to read in one go.',
  picturesOnly: 'This Word file holds pictures, not text. Save it as a PDF, or upload a photo of the page.',
} as const;
/** Why Save waits while a selected value has an error (US-13 AC5); moved from ReviewTable.tsx. */
export const FIX_ERRORS_TEXT = 'Correct or clear the values with errors before saving.';
/** A busy server's notice; moved from upload-pipeline.ts. */
export const BUSY_NOTICE_TEXT = 'Not read. Our server was busy. Please try again later.';
/** A file past the pick's cap once its ZIPs are opened (US-12 AC17); moved from useUploadFlow.ts. */
export const OVER_LIMIT_TEXT = `Not read. It is over the ${IMPORT_LIMITS.websiteFiles}-file limit for one upload. Upload it separately.`;
/** Files past the cap counted on one line, not named: a pick's past MAX_FILES (US-12 AC9), and a ZIP's past those
 *  the listing names (US-12 AC39); moved from widget-src upload-read.ts. */
export const LEFT_OUT_TEXT = {
  name: (n: number) => `${n} more file${n === 1 ? '' : 's'}`,
  line: (n: number) => `Not read. One upload takes at most ${IMPORT_LIMITS.websiteFiles} files. Upload ${n === 1 ? 'it' : 'them'} separately.`,
} as const;
/** The Pages build's own key or its account, not the file, so "try again" never helps: each says what
 *  to check (US-12 AC9); moved from widget-src upload-pipeline.ts, UploadNotices.tsx and byok-upload.ts. */
export const KEY_TEXT = {
  refused: 'Anthropic refused your API key. Check the key in the "Ask about your health" panel.',
  noCredit: 'Your Anthropic account has no credit. Check its billing, then try again.',
  rateLimit: 'Not read. Your Anthropic key hit its rate limit. Wait a minute and try again.',
  missing: 'Connect your Anthropic API key (in the "Ask about your health" panel) to process documents on this page.',
  /** A file the key's read failed: no server of ours was asked (US-12 AC9); moved from UploadNotices.tsx. */
  unread: 'Not read. Anthropic could not be reached or could not read it. Please try again.',
} as const;
/** A whole run's refusal (upload-flow.ts runRefused), as the web's read-failed screen says it; moved from useUploadFlow.ts. */
export const REFUSED_TEXT: Record<RunRefusal, string> = {
  dailyLimit: 'Daily upload limit reached. You can upload more tomorrow.',
  noKey: KEY_TEXT.missing,
  server: 'An error occurred while processing files. Please try again.',
};
/**
 * The line for a blood test value the record refused (US-12 AC6, US-35 AC17): the cases that name no unit, as the web's
 * old `measurementRefusalLine` said them (gone with the grid, mount 3b).
 * Null for a value out of range, whose line names the end it missed in the unit the cell shows.
 */
export function measurementRefusalText({ metricType, reason, message }: Pick<MeasurementRefusal, 'metricType' | 'reason' | 'message'>): string | null {
  const label = Object.prototype.hasOwnProperty.call(METRIC_LABELS, metricType) ? METRIC_LABELS[metricType] : metricType;
  if (reason === 'unknown-metric') return `${label}: not a test the record knows, so it was not saved.`;
  // Half a blood pressure (US-02 AC16): the approved words, alone.
  if (message === PRESSURE_NEEDS_BOTH) return PRESSURE_NEEDS_BOTH;
  if (reason === 'invalid-value') return `${label}: the value was not a number the record can store, so it was not saved.`;
  // A blood pressure the wrong way up (US-02 AC8): no end of a range was missed.
  if (message === PRESSURE_ORDER) return `Blood pressure not saved: ${PRESSURE_ORDER[0].toLowerCase()}${PRESSURE_ORDER.slice(1)} Check the report, then enter it again.`;
  return null;
}
/** An empty ZIP, or one of unsupported files, named itself (US-12 AC9); moved from useUploadFlow.ts. */
export const EMPTY_ZIP_TEXT = 'No files we can read inside this ZIP.';

/** The iPhone's lines, moved byte for byte from LabUploadSheet.swift and AppAttestClient.swift. */
export const PHONE_FAIL_TEXT = {
  /** A 422 from the reader: it declined the file or stopped short. */
  declined: 'The AI could not read this file.',
  /** A server refusal that gave no words of its own. */
  noAnswer: 'The server could not answer just now. Please try again later.',
  cannotAttest: 'Chat and lab upload need a device that can prove the app is genuine (Apple App Attest). This device cannot.',
  /** Followed by " (App Attest <stage> <code>)" when the step and code are known. */
  attestFailed: 'This iPhone could not prove the app is genuine, so nothing was sent. Please try again.',
  /** A server answer the app could not read (AppAttestClient.Failure.badResponse). */
  badAnswer: "The server's answer could not be read.",
  /** How a request failed on the way (AppAttestClient.words, its subject "The server"). */
  network: {
    timeout: 'The server took too long to answer. Please try again.',
    dropped: 'The connection dropped before the answer finished. Please try again.',
    unreachable: 'The server could not be reached. Check your connection, then try again.',
  },
} as const;

/**
 * Each failed file's line, from the words the web shows today for the same failure: a pdf.js
 * throw, a timeout and a ZIP that will not open are all "could not open" (US-12 AC9), and a
 * dropped connection is a server error, as upload-pipeline.ts files it.
 */
export const FAIL_TEXT: Record<FailReason, string> = {
  unreadable: FILE_NOTICE_TEXT.openFailed,
  bytesUnreadable: FILE_NOTICE_TEXT.openFailed,
  zipUnreadable: FILE_NOTICE_TEXT.openFailed,
  zipEmpty: EMPTY_ZIP_TEXT,
  timeout: FILE_NOTICE_TEXT.openFailed,
  busy: BUSY_NOTICE_TEXT,
  dailyLimit: FILE_NOTICE_TEXT.limitError,
  declined: FILE_NOTICE_TEXT.refused,
  tooLong: FILE_NOTICE_TEXT.tooLong,
  server: FILE_NOTICE_TEXT.serverError,
  network: FILE_NOTICE_TEXT.serverError,
  keyRefused: `Not read. ${KEY_TEXT.refused}`,
  noCredit: `Not read. ${KEY_TEXT.noCredit}`,
  keyRateLimit: KEY_TEXT.rateLimit,
  noKey: KEY_TEXT.missing,
  // The iPhone's alone; with no words of the gate's own, its fallback.
  appRefused: PHONE_FAIL_TEXT.noAnswer,
  tooLarge: PHONE_FAIL_TEXT.noAnswer,
  cannotAttest: PHONE_FAIL_TEXT.cannotAttest,
  attestFailed: PHONE_FAIL_TEXT.attestFailed,
};

/** Where the iPhone's line differs from the web's for the same reason: an AI that declined or stopped short, a server failure with no words. */
const PHONE_LINE: Partial<Record<FailReason, string>> = {
  declined: PHONE_FAIL_TEXT.declined, tooLong: PHONE_FAIL_TEXT.declined, server: PHONE_FAIL_TEXT.noAnswer,
  // A stream that ended with no last line: the connection's failure, in today's words for one.
  network: PHONE_FAIL_TEXT.network.dropped,
};
/** Where the Pages build's line differs from the server's: its own key read the file, so no server of ours failed. */
const OWN_KEY_LINE: Partial<Record<FailReason, string>> = { server: KEY_TEXT.unread, network: KEY_TEXT.unread };

/**
 * A failed file's line (US-52 AC7e): the send's own words first, the gate's `error` text or the App
 * Attest step and code, as today's iPhone shows them; then the iPhone's words where they differ from
 * the web's (PHONE_LINE), or the Pages build's (OWN_KEY_LINE, its `reader`); then FAIL_TEXT.
 */
export function failLine(status: { reason: FailReason; detail?: FailDetail }, platform: UploadPlatform, reader?: UploadReader): string {
  const { detail, reason } = status;
  if (detail && 'message' in detail) return detail.message;
  if (detail && 'network' in detail) return PHONE_FAIL_TEXT.network[detail.network];
  if (detail) return `${PHONE_FAIL_TEXT.attestFailed} (App Attest ${detail.stage} ${detail.code})`;
  return (platform === 'phone' ? PHONE_LINE[reason] : reader === 'ownKey' ? OWN_KEY_LINE[reason] : undefined) ?? FAIL_TEXT[reason];
}
