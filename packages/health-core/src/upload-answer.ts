import type { UnifiedExtractionResult } from './lab-extraction';
import { boundedWords, uploadFailure, type FailDetail, type UploadFailure } from './upload-failure';
import { UPLOAD_EXTRACTION } from './upload-schema';
import * as z from './zod';

export type LabAnswer = { extraction: UnifiedExtractionResult } | { failure: UploadFailure; detail?: FailDetail };

const read = z.object({ success: z.literal(true), data: z.unknown() });

export function labAnswer(status: number | null, body: unknown): LabAnswer {
  const ok = status !== null && status >= 200 && status < 300 ? read.safeParse(body) : null;
  if (ok?.success) {
    // Even on 2xx, malformed data must never reach a save.
    const extraction = UPLOAD_EXTRACTION.safeParse(ok.data.data);
    return extraction.success ? { extraction: extraction.data } : { failure: 'server_error' };
  }
  const failure = uploadFailure(status, body);
  const message = status !== null && status >= 500 ? boundedWords((body as { error?: unknown } | null)?.error) : null;
  return message ? { failure, detail: { message } } : { failure };
}

const lastLine = z.object({ status: z.number().check(z.int()), body: z.unknown() });

/** The final NDJSON line carries the plain response’s status and body. Null means no final line. */
export function labStreamAnswer(line: string | null): LabAnswer {
  let raw: unknown;
  try { raw = line === null ? undefined : JSON.parse(line); } catch { raw = undefined; }
  const last = lastLine.safeParse(raw);
  return last.success ? labAnswer(last.data.status, last.data.body) : { failure: 'network' };
}
