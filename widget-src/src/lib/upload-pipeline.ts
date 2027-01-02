import { resolveLabValues, type RefusedLabValue, type UnreadLabValue } from '@roadmap/health-core/lab-extraction';
import { UNIT_DEFS } from '@roadmap/health-core/units';
import { reportedToCanonical } from '@roadmap/health-core/units-reported';
import { comparatorOf } from '@roadmap/health-core/lab-limits';
import { bloodTestKeyOf } from '@roadmap/health-core/blood-tests';
import { fileVerdict, UPLOAD_LIMITS } from '@roadmap/health-core/upload-rules';
import type { UploadOutcomeKey } from '@roadmap/health-core/product-events';
import type { ExtractedValue, AdditionalLabValue, DocumentResult, LabImportResult, PageContent, UploadErrorCode } from './api-types';
import { isDocx, isLegacyDoc } from './file-kinds';
// Type only. Load the engine through lib/upload-bundle.ts.
import type { HealthUploadAPI } from '../upload-entry';

export interface FileResult {
  fileName: string;
  reportDate: string | null;
  values: ExtractedValue[];
  additionalValues: AdditionalLabValue[];
  error?: string;
  /** Present for non-lab documents. */
  document?: DocumentResult;
  /** Values the extractor refused rather than guessed. */
  refusedValues?: RefusedLabValue[];
  /** `unreadValues` are the dropped rows that name their test. */
  droppedValueCount?: number;
  unreadValues?: UnreadLabValue[];
}

export function offerCoreExtras(result: Pick<FileResult, 'values' | 'additionalValues' | 'refusedValues'>): Pick<FileResult, 'values' | 'additionalValues' | 'refusedValues'> {
  const values = [...result.values];
  const additionalValues: FileResult['additionalValues'] = [];
  const refusedValues = [...(result.refusedValues ?? [])];
  for (const v of result.additionalValues ?? []) {
    const metric = bloodTestKeyOf(v.name);
    if (!metric || metric === 'creatinine') { additionalValues.push(v); continue; }
    const day = { ...(v.recordedAt ? { recordedAt: v.recordedAt } : null), ...(v.printedMonth ? { printedMonth: v.printedMonth } : null) };
    if (reportedToCanonical(metric, v.value, v.unit)) {
      values.push(...resolveLabValues([{ metric, value: v.value, unit: v.unit, confidence: v.confidence ?? 'high', question: v.question, printedName: v.printedName, ...day, ...comparatorOf(v) }]));
    } else {
      const { si, conventional } = UNIT_DEFS[metric].label;
      refusedValues.push({ metric, value: v.value, unit: v.unit, reason: `This test is measured in ${si === conventional ? si : `${si} or ${conventional}`}.`, ...day });
    }
  }
  return { values, additionalValues, ...(refusedValues.length ? { refusedValues } : null) };
}

export class UploadError extends Error {
  constructor(message: string, public code: UploadErrorCode) {
    super(message);
  }
}

const EXTRACT_TIMEOUT = 30_000;

export type FileNoticeReason = Extract<UploadOutcomeKey, 'documentOnly' | 'noValues' | 'openFailed' | 'tooLarge' | 'truncated' | 'serverError' | 'limitError' | 'refused' | 'tooLong' | 'valuesDropped' | 'picturesOnly'>;
/** `name` is the file's whole path, its identity. `count` is how many values the notice represents.
 *  `text` overrides the reason's text. */
export interface FileNotice { name: string; reason: FileNoticeReason; count?: number; text?: string }

const LEGACY_DOC_TEXT = 'Word .doc files cannot be read. Save it as a PDF or .docx, then upload that.';

export const shortName = (fileName: string) => fileName.split('/').pop() || fileName;

export const hasValues = (r: FileResult) => r.values.length + r.additionalValues.length > 0;
function withTimeout<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { stop.abort(); reject(new Error('timeout')); }, EXTRACT_TIMEOUT); });
  return Promise.race([read(stop.signal), timeout]).finally(() => clearTimeout(timer));
}

/** `failed` is for the shared upload state. `note` gives a file-specific notice. */
export interface Converted { pages: PageContent[]; truncated: boolean; failed?: 'unreadable' | 'timeout' | 'heic'; note?: FileNotice }

// The file's own brands, not its name. AVIF shares mif1 and lists no HEIC brand.
// Safari has no ImageDecoder before 27.3 and decodes HEIC itself, so no answer is not a no.
async function cannotOpenHeic(file: File): Promise<boolean> {
  return /^ftyp.*hei[cxms]/s.test(await file.slice(4, 64).text()) && !await ImageDecoder.isTypeSupported('image/heic');
}

// Pass the whole path as `name`. Check size again because a ZIP member's listed size can be missing.
// Never silently drop a file that will not open or has no pages.
export async function readPages(upload: HealthUploadAPI, name: string, file: File): Promise<Converted> {
  const none = (note?: FileNotice, failed: Converted['failed'] = 'unreadable'): Converted => ({ pages: [], truncated: false, failed, ...(note ? { note } : null) });
  try {
    if (fileVerdict({ name, bytes: file.size, kind: 'file', platform: 'web' }) === 'tooLarge') return none({ name, reason: 'tooLarge' });
    if (upload.isPdf(file)) {
      const { pages, truncated } = await withTimeout((signal) => upload.extractFromPdf(file, signal));
      if (pages.length > 0) return { pages, truncated };
    } else if (upload.isImage(file)) {
      return { pages: [{ type: 'image', content: await withTimeout(() => upload.resizeImage(file, UPLOAD_LIMITS.web.photoPx)), mimeType: 'image/jpeg' }], truncated: false };
    } else if (isDocx(file)) {
      const data = await file.arrayBuffer();
      const { text, truncated, picturesOnly } = await withTimeout((signal) => upload.docxToText(data, signal));
      if (text) return { pages: [{ type: 'text', content: text }], truncated };
      if (picturesOnly) return none({ name, reason: 'picturesOnly' });
    } else if (isLegacyDoc(file)) {
      return none({ name, reason: 'openFailed', text: LEGACY_DOC_TEXT });
    }
  } catch (err) {
    if (err instanceof Error && err.message === 'timeout') return none(undefined, 'timeout');
    if (await withTimeout(() => cannotOpenHeic(file)).catch(() => false)) return none(undefined, 'heic');
  }
  return none();
}

export function readResult(fileName: string, result: LabImportResult): { result: FileResult; notice?: FileNotice } {
  return {
    result: {
      fileName, reportDate: result.reportDate, ...offerCoreExtras(result), document: result.document ?? undefined,
      ...(result.droppedValueCount ? { droppedValueCount: result.droppedValueCount, unreadValues: result.unreadValues } : null),
    },
    ...(result.droppedValueCount ? { notice: { name: fileName, reason: 'valuesDropped' as const, count: result.droppedValueCount } } : null),
  };
}
