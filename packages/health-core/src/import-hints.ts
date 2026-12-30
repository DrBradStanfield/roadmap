import { groupedNumber } from './english';
export const IMPORT_LIMITS = {
  fileMb: 5,
  zipMb: 20,
  /** Includes folders and ignored files. */
  zipEntries: 1000,
  // Per connection.
  filesPerDay: 30,
  websiteFileMb: 10,
  websitePdfPages: 20,
  websiteTextPageChars: 100_000,
  /** Cap per website upload, per batch, and per IP per day. */
  websiteFiles: 200,
} as const;

/** Dropbox app folder for new connections; older connections keep "Health Roadmap by Dr Brad". */
export const DROPBOX_APP_FOLDER = 'Apps/Health Plan by Dr Brad';

export const IMPORT_ACCEPTED_TYPES = 'PDF, JPEG, PNG or ZIP';

/** List of pairs because ChatGPT drops map-shaped parameters. */
const FILE_DATES_SHAPE = 'fileDates: [{ "file": "<name as listed>", "date": "YYYY-MM-DD" }]';

export const EXTRACTION_STOP_CODES = ['refused', 'too_long'] as const;
export type ExtractionStopCode = typeof EXTRACTION_STOP_CODES[number];
export const IMPORT_FILE_REASONS = ['unsupported', 'nested_zip', 'too_large', 'no_date', 'bad_date', 'quota', 'allowance', 'time', 'unreadable', 'too_many', ...EXTRACTION_STOP_CODES] as const;
export type ImportFileReason = (typeof IMPORT_FILE_REASONS)[number];

const FILE_HINTS: Record<ImportFileReason, string> = {
  unsupported:
    `Only ${IMPORT_ACCEPTED_TYPES} files are read. HEIC photos from an iPhone are not: share the photo as JPEG, or take a screenshot of it.`,
  nested_zip:
    'A ZIP inside a ZIP is not opened. Unzip it and import the files inside.',
  too_large:
    `Over ${IMPORT_LIMITS.fileMb} MB (${IMPORT_LIMITS.zipMb} MB for a ZIP). ` +
    `The website's upload takes files up to ${IMPORT_LIMITS.websiteFileMb} MB: drstanfield.com/pages/roadmap. The Dropbox folder has the same ${IMPORT_LIMITS.fileMb} MB limit.`,
  no_date:
    'No collection date was found in the file, so its values were not offered. Ask the user what date the test was taken, ' +
    `then call again with the same source and ${FILE_DATES_SHAPE}.`,
  bad_date:
    'The date given for this file was not accepted. Ask the user for the correct date the test was taken, ' +
    `then call again with the same source and ${FILE_DATES_SHAPE}.`,
  quota:
    `This connection has read its ${IMPORT_LIMITS.filesPerDay} files for today; the count resets a day after the first. ` +
    'The website’s upload still works.',
  allowance:
    'This connection has spent its write allowance for the hour (an import costs one per file). It comes back with the hour.',
  time:
    'Not reached inside this call’s time limit. Ask again once the current batch is committed: files already filed are skipped and cost nothing.',
  unreadable:
    'The file could not be read as a document. A clearer scan or the original PDF usually works; the website’s upload is another route.',
  too_many:
    'One call opens at most twenty files inside ZIPs, and a ZIP listing more than ' +
    `${groupedNumber(IMPORT_LIMITS.zipEntries)} entries (folders and ignored files included) is not opened at all. ` +
    'A ZIP named in `remaining` can be asked for again by name once this batch is committed; any other ZIP has to be split to import the rest.',
  too_long:
    'This file is too long to read in one go. Upload it on drstanfield.com/pages/roadmap, which reads longer reports, or split it into smaller files and import those.',
  refused:
    'This file could not be read, and trying again will not help. Ask the user for the values, or to enter them on drstanfield.com/pages/roadmap.',
};

export const SHARED_QUOTA_HINT =
  'The server has read as many files as it can for one day, counting everyone who uses it. This is not the user’s own limit. ' +
  'Try again tomorrow, or ask the user to drop the file into this chat: read it yourself and call file_results. ' +
  'The website’s upload has the same kind of limit and may refuse the file too.';

// `detail` is the record's own refusal for the date the user gave.
export function importHint(reason: string | undefined, detail?: string): string {
  const hint = FILE_HINTS[reason as ImportFileReason] ?? FILE_HINTS.unreadable;
  return detail ? `${detail}. ${hint}` : hint;
}

// `listed` counts the refused rows shown in unrecognized.
export const refusedNote = (refused: number, listed: number): string =>
  !refused ? '' : ` ${refused} value(s) could not be filed: show unrecognized` +
    (refused > listed ? `, which lists the first ${listed}. Tell the user the list leaves out ${refused - listed} more, and to check the reports for them.` : '.');

export const IMPORT_REFUSALS = {
  /** For clients with a cached tool list that still send `file`. */
  refresh:
    'This connector now reads dropped files through you: ask the user to refresh the connector in ChatGPT’s settings, ' +
    'then read the next dropped file yourself and call file_results.',
  fileResults:
    'The call was malformed: one file per call — sourceFileName, classification, collectedOn (YYYY-MM-DD, required for a lab report), ' +
    'values as a list of {metric, printedName, value, unit} rows, an optional document block; or commit on its own. Nothing was read.',
  emptyFolder:
    `There are no ${IMPORT_ACCEPTED_TYPES} files in the folder root (${DROPBOX_APP_FOLDER}). ` +
    'Put the files there and ask again, or drop them into the chat, from any device. Nothing was read.',
  commit:
    'The commit was malformed. Pass the receipt exactly as the extract returned it, with accept and replace as lists of candidate ids, ' +
    'and approval as the user’s own words, quoted. Nothing was written.',
  arguments:
    `The call was malformed: fileNames is a list of file names as listed, fileDates is a list of {file, date} pairs (${FILE_DATES_SHAPE}). Nothing was read.`,
} as const;
