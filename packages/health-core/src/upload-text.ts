import { IMPORT_LIMITS } from './import-hints';
import { METRIC_LABELS } from './mappings';
import { SHORT_MONTHS } from './record-time';
import { PRESSURE_NEEDS_BOTH } from './pressure-halves';
import type { MeasurementRefusal } from './record-edits-bulk';
import { INBOX_LIMIT_TEXT, type FailDetail } from './upload-failure';
import type { FailReason, RunRefusal } from './upload-flow';
import type { UploadPlatform, UploadReader } from './upload-rules';
import { PRESSURE_ORDER, type DocumentType } from './validation';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const KIND_WORDS: Record<DocumentType, [string, string]> = {
  scan_result: ['scan result', 'scan results'],
  clinic_letter: ['clinic letter', 'clinic letters'],
  discharge_summary: ['discharge summary', 'discharge summaries'],
  pathology_report: ['pathology report', 'pathology reports'],
  vaccination_record: ['vaccination record', 'vaccination records'],
  other: ['other document', 'other documents'],
};

export const IMPORT_REVIEW_TEXT = {
  checkTitle: (k: number) => (k === 1 ? 'Check this value' : `Check these ${plural(k, 'value')}`),
  checkFooter: 'We were not sure about these. Check each against the report.',
  conflictKept: 'Your record already has a different value for this day. It stays as it is.',
  willSave: (n: number) => `${plural(n, 'value')} will be saved`,
  showAll: (n: number) => `Show all ${n}`,
  hide: 'Hide',
  alreadySaved: (n: number) => `${n} already in your record`,
  save: (n: number) => `Save ${plural(n, 'value')}`,
  notSavedTitle: (n: number) => `${plural(n, 'value')} not saved`,
  notSavedFooter: 'To add one, use + Add a blood test after saving.',
} as const;

export const UPLOAD_LABS_LABEL = 'Upload labs';

export const UPLOAD_TEXT = {
  folder: 'Choose a folder',
  another: 'Another page',
  empty: 'There was nothing in this file the app can read.',
  zipTooLarge: 'The files inside this ZIP are too large to read. Choose fewer or smaller files.',
  locked: 'This PDF is locked. Choose an unlocked copy.',
  tooManyPages: 'This PDF has too many pages. Only the first part was read.',
  pageLimit: 'This report has reached the page limit. Start another report for the remaining pages.',
  unsupportedReview: 'This app can’t show every row in this review, so you can’t save it.',
  summaryFiles: (n: number, parts: readonly string[]) => `${plural(n, 'file')}${parts.length ? `: ${parts.join(', ')}` : ''}`,
  partKnown: (k: number) => IMPORT_REVIEW_TEXT.alreadySaved(k),
  partLabReports: (r: number) => plural(r, 'lab report'),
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
  documentDate: 'Document date',
  setDate: 'Set the date',
  removeDate: 'Remove the date',
  filesRow: (n: number) => `Files (${n})`,
  statusKnown: 'Already in your record',
  statusWaiting: 'Waiting',
  statusReading: 'Reading',
  statusRead: 'Read',
  // more counts unnamed ZIP members.
  statusRefused: (verdict: 'tooLarge' | 'unsupported' | 'tooMany', more?: number) =>
    (verdict === 'tooLarge' ? 'Too large to read' : verdict === 'tooMany' ? (more ? LEFT_OUT_TEXT.line(more) : OVER_LIMIT_TEXT) : 'Not a PDF, photo or ZIP'),
  saveBoth: (n: number, m: number) => (m === 0 ? IMPORT_REVIEW_TEXT.save(n) : n === 0 ? `Save ${plural(m, 'document')}` : `Save ${plural(n, 'value')} and ${plural(m, 'document')}`),
  saveWait: (k: number) => `Wait for ${plural(k, 'file')} to finish`,
  saveNothing: 'Nothing new to save',
  savedLine: (n: number, m: number) => `Saved ${[...(n || !m ? [plural(n, 'value')] : []), ...(m ? [plural(m, 'document')] : [])].join(' and ')}.`,
  archivedLine: (a: number) => `${plural(a, 'original file')} kept in your cloud.`,
  skippedLine: (n: number, lab: boolean) => `${n} ${lab ? 'additional blood test' : 'blood test'} value${n !== 1 ? 's were' : ' was'} not added. Check your blood test table: a value was already recorded for that date, or changed during review.`,
  unstoredAlone: "The original file couldn't be stored.",
  unstoredLine: "The original file couldn't be stored; its details are saved.",
  unconfirmedLine: 'The original file may not have been stored; its details are saved.',
  unconfirmedAlone: 'The original file may not have been stored.',
  done: 'Done',
  saveOriginals: (a: number) => `Save ${plural(a, 'original')}`,
  chooseDay: 'Choose the day of the test',
  replaces: 'Replaces the value in your record.',
  saving: 'Saving...',
  cancel: 'Cancel',
  declineInbox: "Don't add these",
  close: 'Close',
  preparing: 'Preparing upload...',
} as const;

export const declineLabel = (s: object): string => ('inbox' in s && s.inbox ? UPLOAD_TEXT.declineInbox : UPLOAD_TEXT.cancel);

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

export const REVIEW_CELL_TEXT = {
  printed: (value: string | number, unit: string) => `Printed: ${value} ${unit || '(no unit)'}`,
  replace: 'Replace',
  replaceLabel: (test: string, day: string) => `Replace the saved ${test} value from ${day}`,
  checkUnit: 'Check this value and its unit against the report',
  alreadyInRecord: 'Already in your record',
  rowName: (test: string, from: string, again: boolean) => `${test} ${ROW_NAME_PARTS.valueFrom} ${from}${again ? `, ${ROW_NAME_PARTS.again}` : ''}`,
} as const;

export const ROW_NAME_PARTS = { valueFrom: 'value from', again: 'another reading' } as const;

export const DAY_CONTROL_TEXT = {
  previous: 'Choose the date of the previous results',
  noDay: '—',
  // month is YYYY-MM and before is YYYY-MM-DD.
  pickDay: (month: string | null, before: string | null) => `Pick a day${month ? ` in ${longDate(month)}` : ''}${before ? ` before ${longDate(before)}` : ''}`,
} as const;

// Never echo a held value no reader can read.
export const UNREADABLE_VALUE_TEXT = 'a value this app cannot read';

export function longDate(day: string): string | null {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(day);
  const month = m ? SHORT_MONTHS[Number(m[2]) - 1] ?? m[2] : '';
  return m && `${m[3] ? `${Number(m[3])} ` : ''}${month} ${m[1]}`;
}

export const FILE_NOTICE_TEXT = {
  openFailed: 'Could not open it. It may be password-protected, damaged, or not a PDF, photo or .docx file.',
  heic: "This browser can't open HEIC photos. Save the photo as a JPEG and add it again, or use Safari on a Mac or iPhone.",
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
export const FIX_ERRORS_TEXT = 'Correct or clear the values with errors before saving.';
export const BUSY_NOTICE_TEXT = 'Not read. Our server was busy. Please try again later.';
export const OVER_LIMIT_TEXT = `Not read. It is over the ${IMPORT_LIMITS.websiteFiles}-file limit for one upload. Upload it separately.`;
export const LEFT_OUT_TEXT = {
  name: (n: number) => `${n} more file${n === 1 ? '' : 's'}`,
  line: (n: number) => `Not read. One upload takes at most ${IMPORT_LIMITS.websiteFiles} files. Upload ${n === 1 ? 'it' : 'them'} separately.`,
} as const;
export const KEY_TEXT = {
  refused: 'Anthropic refused your API key. Check the key in the "Ask about your health" panel.',
  noCredit: 'Your Anthropic account has no credit. Check its billing, then try again.',
  rateLimit: 'Not read. Your Anthropic key hit its rate limit. Wait a minute and try again.',
  missing: 'Connect your Anthropic API key (in the "Ask about your health" panel) to process documents on this page.',
  unread: 'Not read. Anthropic could not be reached or could not read it. Please try again.',
} as const;
export const REFUSED_TEXT: Record<RunRefusal, string> = {
  dailyLimit: 'Daily upload limit reached. You can upload more tomorrow.',
  noKey: KEY_TEXT.missing,
  server: 'An error occurred while processing files. Please try again.',
};
// Null for an out-of-range value. Its line needs the unit the cell shows.
export function measurementRefusalText({ metricType, reason, message }: Pick<MeasurementRefusal, 'metricType' | 'reason' | 'message'>): string | null {
  const label = Object.prototype.hasOwnProperty.call(METRIC_LABELS, metricType) ? METRIC_LABELS[metricType] : metricType;
  if (reason === 'unknown-metric') return `${label}: not a test the record knows, so it was not saved.`;
  if (message === PRESSURE_NEEDS_BOTH) return PRESSURE_NEEDS_BOTH;
  if (reason === 'invalid-value') return `${label}: the value was not a number the record can store, so it was not saved.`;
  if (message === PRESSURE_ORDER) return `Blood pressure not saved: ${PRESSURE_ORDER.charAt(0).toLowerCase()}${PRESSURE_ORDER.slice(1)} Check the report, then enter it again.`;
  return null;
}
export const EMPTY_ZIP_TEXT = 'No files we can read inside this ZIP.';

export type PhonePlatform = 'ios' | 'android';
const ANDROID_FAIL_TEXT = {
  attestFailed: 'This phone could not prove the app is genuine, so nothing was sent. Please try again.',
};

export const PHONE_FAIL_TEXT = {
  // A 422 means the reader declined the file or stopped short.
  declined: 'The AI could not read this file.',
  noAnswer: 'The server could not answer just now. Please try again later.',
  cannotAttest: 'Chat and lab upload need a device that can prove the app is genuine. This device cannot.',
  attestFailed: 'This iPhone could not prove the app is genuine, so nothing was sent. Please try again.',
  badAnswer: "The server's answer could not be read.",
  network: {
    timeout: 'The server took too long to answer. Please try again.',
    dropped: 'The connection dropped before the answer finished. Please try again.',
    unreachable: 'The server could not be reached. Check your connection, then try again.',
  },
} as const;

export const FAIL_TEXT: Record<FailReason, string> = {
  unreadable: FILE_NOTICE_TEXT.openFailed,
  bytesUnreadable: FILE_NOTICE_TEXT.openFailed,
  zipUnreadable: FILE_NOTICE_TEXT.openFailed,
  zipEmpty: EMPTY_ZIP_TEXT,
  timeout: FILE_NOTICE_TEXT.openFailed,
  busy: BUSY_NOTICE_TEXT,
  inboxLimit: INBOX_LIMIT_TEXT,
  dailyLimit: FILE_NOTICE_TEXT.limitError,
  declined: FILE_NOTICE_TEXT.refused,
  tooLong: FILE_NOTICE_TEXT.tooLong,
  server: FILE_NOTICE_TEXT.serverError,
  network: FILE_NOTICE_TEXT.serverError,
  keyRefused: `Not read. ${KEY_TEXT.refused}`,
  noCredit: `Not read. ${KEY_TEXT.noCredit}`,
  keyRateLimit: KEY_TEXT.rateLimit,
  noKey: KEY_TEXT.missing,
  appRefused: PHONE_FAIL_TEXT.noAnswer,
  tooLarge: PHONE_FAIL_TEXT.noAnswer,
  cannotAttest: PHONE_FAIL_TEXT.cannotAttest,
  attestFailed: PHONE_FAIL_TEXT.attestFailed,
};

const PHONE_LINE: Partial<Record<FailReason, string>> = {
  declined: PHONE_FAIL_TEXT.declined, tooLong: PHONE_FAIL_TEXT.declined, server: PHONE_FAIL_TEXT.noAnswer,
  network: PHONE_FAIL_TEXT.network.dropped,
};
// The person's own key read the file, so no server of ours failed.
const OWN_KEY_LINE: Partial<Record<FailReason, string>> = { server: KEY_TEXT.unread, network: KEY_TEXT.unread };

export function failLine(status: { reason: FailReason; detail?: FailDetail }, platform: UploadPlatform, reader?: UploadReader, phone: PhonePlatform = 'ios'): string {
  const { detail, reason } = status;
  if (detail && 'message' in detail) return detail.message;
  if (detail && 'network' in detail) return PHONE_FAIL_TEXT.network[detail.network];
  if (platform === 'phone' && phone === 'android' && reason === 'attestFailed') return ANDROID_FAIL_TEXT.attestFailed;
  if (detail) return `${PHONE_FAIL_TEXT.attestFailed} (App Attest ${detail.stage} ${detail.code})`;
  return (platform === 'phone' ? PHONE_LINE[reason] : reader === 'ownKey' ? OWN_KEY_LINE[reason] : undefined) ?? FAIL_TEXT[reason];
}
