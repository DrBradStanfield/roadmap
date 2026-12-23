import { EXTRACTION_STOP_CODES } from './models';
import * as z from './zod';

export const INBOX_LIMIT = 'inbox_limit' as const;
export const INBOX_LIMIT_TEXT = 'Daily Inbox limit reached. Please try again tomorrow.';
const SERVER_FAILURES = ['rate_limit', INBOX_LIMIT, 'busy', 'server_error', 'network', ...EXTRACTION_STOP_CODES] as const;
export type ServerUploadFailure = (typeof SERVER_FAILURES)[number];

// Key failures come only from the Pages build's own Anthropic key, never a server answer.
const WEB_FAILURES = [...SERVER_FAILURES, 'key_refused', 'no_credit', 'key_rate_limit'] as const;
export type WebUploadFailure = (typeof WEB_FAILURES)[number];
export const UPLOAD_FAILURES = [...WEB_FAILURES,
  // iPhone only. App Attest can be unavailable or its proof can fail.
  'app_refused', 'too_large', 'cannot_attest', 'attest_failed'] as const;
export type UploadFailure = (typeof UPLOAD_FAILURES)[number];
export const isUploadFailure = (code: string | undefined): code is WebUploadFailure => (WEB_FAILURES as readonly string[]).includes(code ?? '');

export const tooManyAnswer = z.object({ code: z.enum(['daily_limit', INBOX_LIMIT, 'busy']) });
const stopAnswer = z.object({ errorCode: z.enum(EXTRACTION_STOP_CODES) });

/** Only for failed reads. A thrown fetch gives a null status.
 *  Pass parsed JSON, null for a missing or non-JSON body, undefined if JSON failed to parse. */
export function uploadFailure(status: number | null, body: unknown): ServerUploadFailure {
  if (status === null) return 'network';
  // A 429 without a recognized code means the daily limit.
  if (status === 429) {
    const code = tooManyAnswer.safeParse(body).data?.code;
    return !code || code === 'daily_limit' ? 'rate_limit' : code;
  }
  if ((status === 422 || (status >= 200 && status < 300)) && body === undefined) return 'network';
  if (status === 422) return stopAnswer.safeParse(body).data?.errorCode ?? 'server_error';
  return 'server_error';
}

function bodyOf(text: string | null, contentType: string | null): unknown {
  if (text === null || !(contentType ?? '').includes('application/json')) return null;
  try { return JSON.parse(text); } catch { return undefined; }
}

export const NETWORK_FAILURES = ['timeout', 'dropped', 'unreachable'] as const;
export type NetworkFailure = (typeof NETWORK_FAILURES)[number];
/** stage and code identify the failed App Attest step. */
export type FailDetail = { message: string } | { stage: string; code: string } | { network: NetworkFailure };
/** Show server words as plain text only. Count UTF-16 code units without splitting a pair. */
export const GATE_WORDS_MAX = 200;

export function boundedWords(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  let out = '';
  for (const point of text.trim()) {
    if (out.length + point.length > GATE_WORDS_MAX) break;
    out += point;
  }
  return out.trimEnd() || null;
}

/** A 401 here is final. The app already retried it.
 *  body_read_failed means the upload did not arrive whole and was not charged. */
export function appGateFailure(status: number | null, text: string | null, contentType: string | null): { failure: UploadFailure; detail?: FailDetail } {
  const body = bodyOf(text, contentType);
  const said = body !== null && typeof body === 'object' ? (body as { error?: unknown; reason?: unknown }) : {};
  const failure = status === 400 && said.reason === 'body_read_failed' ? 'network'
    : status !== null && status >= 400 && status < 500 && ![413, 422, 429].includes(status) ? 'app_refused'
      : status === 413 ? 'too_large' : uploadFailure(status, body);
  if (failure === INBOX_LIMIT) return { failure };
  const message = status !== null && status >= 400 && status !== 422 ? boundedWords(said.error) : null;
  return message ? { failure, detail: { message } } : { failure };
}
