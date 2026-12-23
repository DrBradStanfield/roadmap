import type { Comparator } from '@roadmap/health-core/lab-limits';
import type { UnifiedExtractionResult } from '@roadmap/health-core/lab-extraction';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { NO_CHOICES, type FileChoices } from '@roadmap/health-core/upload-choices';
import type { UploadFile, UploadState } from '@roadmap/health-core/upload-flow';
import { reviewedWrites, uploadReview } from '@roadmap/health-core/upload-review';
import { uploadSave } from '@roadmap/health-core/upload-save';
import { sha256Blob } from '../lib/archive-payloads';
import { emptyHeld } from '../lib/upload-read';
import { webUploadIO } from '../lib/upload-save-io';
import type { RoadmapStore } from '../storage/roadmap-store';
import type { UploadSaveAnswer, WebSaving, WebUploadIO } from '../storage/upload-save-store';

export const ENGINE = { uploadSave, uploadReview };

// `file` is the original held by the page.
export interface PickedDocument {
  documentType: string; title: string; documentDate: string | null; contentMd?: string;
  metadata?: Record<string, unknown>; sourceFileName: string; file?: Blob; contentHash?: string;
}
// One day's values. `file` is the original held by the page.
export interface PickedReport {
  report: string; reportDate: string; file?: Blob; contentHash?: string;
  // `a<i>` names the i-th value in the review, e.g. `replace: { a0: heldRowId }`.
  choices?: Partial<FileChoices>;
  values: Array<{ name: string; value: number; unit: string; referenceLow?: number | null; referenceHigh?: number | null; comparator?: Comparator }>;
}
export type Picked = PickedDocument | PickedReport;

export interface PickOptions {
  now?: string;
  // The erase the page showed when the person pressed Save.
  erase?: string;
}

const extractionOf = (p: Picked): UnifiedExtractionResult => ('report' in p
  ? { classification: 'lab_report', reportDate: p.reportDate, values: [], unrecognized: [], document: null, additionalValues: p.values.map((v) => ({ ...v })) }
  : { classification: p.documentType, reportDate: null, values: [], additionalValues: [], unrecognized: [],
    document: { classification: p.documentType, title: p.title, documentDate: p.documentDate, contentMarkdown: p.contentMd ?? '', metadata: p.metadata ?? {} } });

export async function pickOf(record: RoadmapFile, picked: Picked[], { now = new Date().toISOString(), erase }: PickOptions = {}): Promise<{ s: UploadState; io: WebUploadIO }> {
  const held = emptyHeld(1);
  const files: UploadFile[] = [];
  for (const [i, p] of picked.entries()) {
    const id = `f${i}`;
    const name = 'report' in p ? p.report : p.sourceFileName;
    const hash = p.file ? await sha256Blob(p.file) : p.contentHash ?? null;
    if (p.file) held.files.set(id, { file: p.file instanceof File ? p.file : new File([p.file], name, { type: p.file.type }) });
    files.push({ id, name, bytes: p.file?.size ?? 1, hash, pages: { count: 1, truncated: false }, status: { s: 'read', extraction: extractionOf(p), choices: { ...NO_CHOICES, ...('report' in p ? p.choices : {}) } } });
  }
  const open: UploadState = { phase: 'open', platform: 'web', run: 1, files, started: now, firstRead: now };
  const s: UploadState = { ...open, phase: 'saving', attempt: 1, reviewed: reviewedWrites(uploadReview(open, record, now)), ...(erase !== undefined ? { erase } : {}) };
  return { s, io: webUploadIO(held) };
}

export function stamped(s: UploadState, shown: string): WebSaving {
  if (s.phase !== 'saving') throw new Error(`not a saving state: ${s.phase}`);
  return { ...s, erase: s.erase ?? shown };
}

export async function refusedLabs(record: RoadmapFile, picked: Picked[], now = new Date().toISOString()) {
  const { s } = await pickOf(record, picked, { now });
  return uploadReview(s, record, now).classification.values
    .flatMap((v) => (v.group === 'notSaved' && v.refusal && 'lab' in v.refusal ? [v.refusal.lab] : []));
}

// `cloud` means originals are kept.
export async function uploadThrough(store: RoadmapStore, picked: Picked[], opts: PickOptions & { cloud?: boolean } = {}): Promise<UploadSaveAnswer> {
  const now = opts.now ?? new Date().toISOString();
  const { s, io } = await pickOf(store.file, picked, { ...opts, now });
  return store.saveUpload(ENGINE, stamped(s, store.shownErase), now, opts.cloud ?? true, io);
}

export async function uploadOpen(picked: Picked[], opts: PickOptions = {}): Promise<UploadSaveAnswer> {
  const { getShownErase, recordFileSync, saveUpload } = await import('../lib/roadmap-data');
  const record = recordFileSync();
  if (!record) throw new Error('no record open');
  const now = opts.now ?? new Date().toISOString();
  const { s, io } = await pickOf(record, picked, { ...opts, now });
  return saveUpload(ENGINE, stamped(s, getShownErase()), now, io);
}
