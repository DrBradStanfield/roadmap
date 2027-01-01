// Extra exports from a route module would pull server code into the client build.
import { isUtf8 } from 'node:buffer';
import * as Sentry from '@sentry/react-router';
import { labImportRequestSchema, type LabImportRequest } from '../../packages/health-core/src/validation';
import { UNDATED_PREVIOUS } from '../../packages/health-core/src/lab-extraction';
import { extractOrClassify, ExtractionStopError, reportExtractionStop } from './anthropic.server';
import { safeErrorFields } from './safe-error-fields.server';

export type LabOutcome = 'success' | ExtractionStopError['code'] | 'timeout' | 'failure';
const TOO_SLOW = 'The server took too long to read this report. Please try again.';

// A full request (100 pages of three fields) has about 400 brackets and commas.
const MAX_PARTS = 2_000;

// Counts brackets and commas outside strings in the raw bytes, because parsing a list costs far more memory than its text.
function fewParts(body: Buffer): boolean {
  let parts = 0;
  for (let i = 0; i < body.length; i++) {
    const byte = body[i];
    if (byte === 0x22) {
      for (i = body.indexOf(0x22, i + 1); i !== -1 && escaped(body, i); i = body.indexOf(0x22, i + 1));
      if (i === -1) return true; // an open string: JSON.parse refuses it
    } else if ((byte === 0x2c || byte === 0x5b || byte === 0x7b) && ++parts > MAX_PARTS) return false;
  }
  return true;
}

function escaped(body: Buffer, quote: number): boolean {
  let at = quote;
  while (body[at - 1] === 0x5c) at--;
  return (quote - at) % 2 === 1;
}

export function parseLabRequest(body: Buffer): LabImportRequest | null {
  if (!isUtf8(body) || !fewParts(body)) return null;
  try { return labImportRequestSchema.safeParse(JSON.parse(body.toString('utf8'))).data ?? null; }
  catch { return null; }
}

export async function extractOneFile(...args: Parameters<typeof extractOneFileResult>): Promise<Response> {
  return (await extractOneFileResult(...args)).response;
}

// The phone gives up after 120 s idle. Use one deadline so a timeout never starts a fresh window.
export async function extractOneFileResult(
  data: LabImportRequest, extra: () => object = () => ({}), opts: { timeoutMs?: number; oneDeadline?: true; onRetry?: () => void } = {},
): Promise<{ outcome: LabOutcome; response: Response }> {
  const { pages } = data;
  try {
    // Retry an Anthropic 429 only inside the deadline. Never retry our daily-limit 429.
    const result = await extractOrClassify(pages, { purpose: 'LABS', timeoutMs: 60_000, retryRateLimit: true, ...opts });
    return { outcome: 'success', response: Response.json({ success: true, data: forWidget(result, data), ...extra() }) };
  } catch (error) {
    // Report the code and category only, never document text.
    if (error instanceof ExtractionStopError) {
      reportExtractionStop(error.code, error.refusalCategory, 'single');
      const response = Response.json({ success: false, error: 'Not read', errorCode: error.code }, { status: 422 });
      return { outcome: error.code, response };
    }
    reportLabImportError(error, { errorName: true });
    // The phone shows error verbatim and offers Try again on a 5xx.
    const tooSlow = opts.oneDeadline && (error as Error)?.name === 'TimeoutError';
    const response = Response.json({ success: false, error: tooSlow ? TOO_SLOW : 'Failed to process request' }, { status: 500 });
    return { outcome: tooSlow ? 'timeout' : 'failure', response };
  }
}

// Never log the error message to the console.
export function reportLabImportError(error: unknown, { errorName }: { errorName?: true } = {}): void {
  console.error('Lab import error (v2):', safeErrorFields(error));
  Sentry.captureException(error, errorName
    ? { tags: { feature: 'lab_import_v2', errorName: (error as Error)?.name ?? 'unknown' } }
    : { tags: { feature: 'lab_import_v2' } });
}

export type DayFlags = { ownDates?: true; undatedPrev?: true };

// Older widgets file previous values on the report date or read "undated" as a date.
// Count refused rows as dropped only once for widgets that ignore refusedValues.
function forWidget<T>(result: T, { ownDates, undatedPrev, refusedRows }: DayFlags & { refusedRows?: true }): T {
  const reads = (v: { recordedAt?: string }) => !v.recordedAt || (!!ownDates && v.recordedAt !== UNDATED_PREVIOUS);
  const r = result as { values?: Array<{ recordedAt?: string }>; additionalValues?: Array<{ recordedAt?: string }>; refusedValues?: Array<{ recordedAt?: string }>; unreadValues?: Array<{ recordedAt?: string }>; droppedValueCount?: number };
  const unread = r.unreadValues?.filter(reads);
  const days = ownDates && undatedPrev ? r : {
    ...r,
    ...(r.values && { values: r.values.filter(reads) }),
    ...(r.additionalValues && { additionalValues: r.additionalValues.filter(reads) }),
    ...(r.refusedValues && { refusedValues: r.refusedValues.filter(reads) }),
    ...(unread && { unreadValues: unread, droppedValueCount: (r.droppedValueCount ?? 0) - (r.unreadValues!.length - unread.length) }),
  };
  if (refusedRows || !days.refusedValues?.length) return days as T;
  return { ...days, droppedValueCount: (days.droppedValueCount ?? 0) + days.refusedValues.length } as T;
}
