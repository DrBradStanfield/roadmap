import { badZip, inFlight, type FailReason, type UploadFile, type UploadState } from '@roadmap/health-core/upload-flow';
import { zipMemberName } from '@roadmap/health-core/lab-extraction';
import { UPLOAD_LIMITS } from '@roadmap/health-core/upload-rules';
import type { KnownIndex } from '@roadmap/health-core/upload-known';
import { BUSY_NOTICE_TEXT, EMPTY_ZIP_TEXT, FAIL_TEXT, LEFT_OUT_TEXT, OVER_LIMIT_TEXT, REFUSED_TEXT, UPLOAD_TEXT } from '@roadmap/health-core/upload-text';
import type { LabImportResult, PageContent } from './api-types';
import type { EndReview } from './inbox-review';
import { readResult, shortName, type FileNotice, type FileNoticeReason, type FileResult } from './upload-pipeline';

export const MAX_FILES = UPLOAD_LIMITS.web.filesPerPick; // Also the server's per-IP daily limit.

// entry is a ZIP member inflated when read, null when it is over the size limit. note explains why a file gave no pages.
export interface HeldFile {
  file?: File;
  entry?: { async(type: 'blob'): Promise<Blob | null> };
  pages?: PageContent[];
  note?: FileNotice;
}

// leftOut counts files past MAX_FILES. docx includes oversize files.
// known indexes the record's files by content, read once per pick.
// finish tells the Inbox how its review ended. The state's `inbox` says whether one is open.
export interface Held { run: number; leftOut: number; docx: number; known: KnownIndex | null; files: Map<string, HeldFile>; finish?: EndReview }

export const emptyHeld = (run = 0): Held => ({ run, leftOut: 0, docx: 0, known: null, files: new Map() });

// Reading and review share the core's open state.
export type UploadPhase = 'picking' | 'reading' | 'readFailed' | 'reviewing' | 'saving' | 'saveFailed' | 'done';
export type Progress = { current: number; total: number; fileName: string };

const NO_READABLE_TEXT = 'No readable files found.';
export const NO_FILES_TEXT = 'No readable files found. Please check your files and try again.';

export const fileNameOf = (f: UploadFile) => (f.zip !== undefined ? zipMemberName(f.zip, f.name) : f.name);

// The notice's reason is also its upload_outcome count.
const UNREAD: Record<FailReason, { reason: FileNoticeReason; text?: string } | undefined> = {
  unreadable: undefined, bytesUnreadable: undefined, zipUnreadable: undefined, zipEmpty: undefined, timeout: undefined, noKey: undefined,
  appRefused: undefined, tooLarge: undefined, cannotAttest: undefined, attestFailed: undefined,
  inboxLimit: { reason: 'limitError', text: FAIL_TEXT.inboxLimit },
  busy: { reason: 'serverError', text: BUSY_NOTICE_TEXT },
  dailyLimit: { reason: 'limitError' },
  declined: { reason: 'refused' },
  tooLong: { reason: 'tooLong' },
  server: { reason: 'serverError' },
  network: { reason: 'serverError' },
  keyRefused: { reason: 'serverError', text: FAIL_TEXT.keyRefused },
  noCredit: { reason: 'serverError', text: FAIL_TEXT.noCredit },
  keyRateLimit: { reason: 'limitError', text: FAIL_TEXT.keyRateLimit },
};
const reached = (f: UploadFile) => f.status.s === 'read' || (f.status.s === 'failed' && UNREAD[f.status.reason] !== undefined);
const filesOf = (s: UploadState) => (s.phase === 'choosing' ? [] : s.files);

export function phaseOf(s: UploadState): UploadPhase {
  switch (s.phase) {
    case 'choosing': case 'consent': return 'picking';
    case 'failed': return 'readFailed';
    case 'saving': case 'saveFailed': case 'done': return s.phase;
    case 'open':
      if (inFlight(s) > 0) return 'reading';
      // A file the person stopped is their choice. Keep it on the list.
      if (s.files.some((f) => reached(f) || f.status.s === 'known' || f.status.s === 'stopped')) return 'reviewing';
      return s.files.every((f) => f.status.s === 'refused') ? 'picking' : 'readFailed';
  }
}

export function readErrorOf(s: UploadState): string | null {
  if (phaseOf(s) !== 'readFailed') return null;
  if (s.phase === 'failed' && s.refused) return REFUSED_TEXT[s.refused];
  return filesOf(s).every((f) => f.status.s === 'refused' || badZip(f)) ? NO_READABLE_TEXT : NO_FILES_TEXT;
}

// Progress is a percentage. A listed ZIP counts by its members.
export function progressOf(s: UploadState): Progress {
  const files = filesOf(s).filter((f) => f.status.s !== 'refused');
  const total = files.length;
  const done = total - inFlight(s);
  const opening = files.find((f) => f.status.s === 'listing');
  const sending = files.find((f) => f.status.s === 'sending');
  const fileName = opening ? `Opening ${opening.name}...`
    : done > 0 ? `Processed ${done} of ${total}`
      : sending ? shortName(fileNameOf(sending)) : UPLOAD_TEXT.preparing;
  return { current: total ? Math.round((done / total) * 100) : 0, total: 100, fileName };
}

export const pickedFiles = (s: UploadState) => filesOf(s).filter((f) => f.status.s !== 'refused').map((f) => ({ name: fileNameOf(f), size: f.bytes }));

const leftOutNotice = (n: number): FileNotice => ({ name: LEFT_OUT_TEXT.name(n), reason: 'limitError', count: n, text: LEFT_OUT_TEXT.line(n) });

// A discarded pick's count must never outlive it.
const leftOutOf = (s: UploadState, held: Held): FileNotice[] => (s.phase !== 'choosing' && held.leftOut > 0 ? [leftOutNotice(held.leftOut)] : []);

export const hasResults = (s: UploadState) => filesOf(s).some(reached);

// A missing key refuses the whole run. Name and count no files.
export const refusedForKey = (s: UploadState) => s.phase === 'failed' && s.refused === 'noKey';

export function pickNotices(s: UploadState, held: Held): FileNotice[] {
  const large = filesOf(s).filter((f) => f.zip === undefined && f.status.s === 'refused' && f.status.verdict === 'tooLarge');
  return [...large.map((f): FileNotice => ({ name: f.name, reason: 'tooLarge' })), ...leftOutOf(s, held)];
}

export function heldNotices(s: UploadState, held: Held): FileNotice[] {
  if (held.run !== s.run) return [];
  const notes = filesOf(s).flatMap((f) => (f.status.s === 'failed' && held.files.get(f.id)?.note ? [held.files.get(f.id)!.note!] : []));
  return [...notes, ...leftOutOf(s, held)];
}

function outcomeOf(f: UploadFile, h: HeldFile | undefined): { result?: FileResult; notices: FileNotice[] } {
  const name = fileNameOf(f);
  const truncated: FileNotice[] = f.pages?.truncated ? [{ name, reason: 'truncated' }] : [];
  const st = f.status;
  switch (st.s) {
    case 'refused':
      if (st.verdict === 'tooMany' && st.more) return { notices: [leftOutNotice(st.more)] }; // A ZIP's unnamed members.
      return { notices: st.verdict === 'tooLarge' ? [{ name, reason: 'tooLarge' }] : st.verdict === 'tooMany' ? [{ name, reason: 'limitError', text: OVER_LIMIT_TEXT }] : [] };
    case 'read': {
      const { result, notice } = readResult(name, st.extraction as unknown as LabImportResult);
      return { result, notices: [...truncated, ...(notice ? [notice] : [])] };
    }
    case 'failed': {
      const unread = UNREAD[st.reason];
      if (unread) {
        const result: FileResult = { fileName: name, reportDate: null, values: [], additionalValues: [], error: FAIL_TEXT[st.reason] };
        return { result, notices: [...truncated, { name, ...unread }] };
      }
      if (st.reason === 'noKey') return { notices: [] };
      if (st.reason === 'zipEmpty') return { notices: [{ name, reason: 'openFailed', text: EMPTY_ZIP_TEXT }] };
      return { notices: [h?.note ?? { name, reason: 'openFailed', ...(st.detail && 'message' in st.detail ? { text: st.detail.message } : null) }] };
    }
    default: return { notices: [] };
  }
}

// Keep picked order. Files with only refused values belong under "Not saved".
export function readOutcome(s: UploadState, held: Held): { results: FileResult[]; notices: FileNotice[] } {
  const results: FileResult[] = [];
  const notices: FileNotice[] = [];
  for (const f of filesOf(s)) {
    const out = outcomeOf(f, held.files.get(f.id));
    if (out.result) results.push(out.result);
    notices.push(...out.notices);
  }
  notices.push(...leftOutOf(s, held));
  for (const r of results) {
    if (!r.error && r.values.length + r.additionalValues.length === 0 && !r.refusedValues?.length) notices.push({ name: r.fileName, reason: r.document ? 'documentOnly' : 'noValues' });
  }
  return { results, notices };
}
