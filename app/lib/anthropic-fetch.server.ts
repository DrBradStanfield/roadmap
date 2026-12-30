import * as Sentry from '@sentry/react-router';
import { toRefusalCategory, type RefusalCategory } from '../../packages/health-core/src/models';
import { sleep } from './cron-helpers.server';
import { captureAllowListedWarning } from './sentry-allow-listed.server';

export interface AnthropicUsage {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
}

// Replay tool rounds with the original blocks unmodified.
export interface AnthropicContentBlock {
  type: string;
  text?: string;
  // The ID the tool_result answers.
  id?: string;
  name?: string;
  input?: unknown;
  // The API checks the thinking signature on replay.
  thinking?: string;
  signature?: string;
}

export interface AnthropicResult {
  content: string;
  usage: AnthropicUsage;
  contentBlocks: AnthropicContentBlock[];
  stopReason?: string;
  refusalCategory?: RefusalCategory;
}

export const RETRY_MAX_ATTEMPTS = 2;
export const RETRY_DELAY_MS = 1000;
// CHAT_TURN_TTL_MS in chat-dedup.server.ts depends on this per-attempt cap.
export const ANTHROPIC_TIMEOUT_MS = 60_000;
const RETRYABLE_STATUSES = new Set([502, 503, 504, 529]);
const TRANSIENT_CAPACITY_STATUSES = new Set([503, 529]); 
const RATE_LIMIT_DEFAULT_WAIT_MS = 2_000;
const RATE_LIMIT_MAX_WAIT_MS = 60_000;
const RATE_LIMIT_MIN_LEFT_MS = 6_000;
const RATE_LIMIT_MAX_JITTER_MS = 1_500;

// Treat `retry-after` as untrusted. Accept only plain non-negative seconds, capped at 60 s.
export function parseRetryAfterMs(header: string | null): number {
  const value = header?.trim() ?? '';
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(value)) return RATE_LIMIT_DEFAULT_WAIT_MS;
  return Math.min(Number(value) * 1000, RATE_LIMIT_MAX_WAIT_MS);
}

export function rateLimitWaitMs(header: string | null, random: () => number = Math.random): number {
  return parseRetryAfterMs(header) + Math.round(random() * RATE_LIMIT_MAX_JITTER_MS);
}

// Node fetch throws TypeError on connection failure and TimeoutError on signal timeout.
export function isNetworkOrTimeoutError(err: unknown): boolean {
  if (isTimeoutError(err)) return true;
  return err instanceof TypeError && err.message === 'fetch failed';
}

export function isTimeoutError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

// Node's JSON.parse can quote lab text in a SyntaxError. Never include the cause.
// Keep SyntaxError so classifyChatError still tags it as a parse failure.
async function parseJsonBody(response: Response): Promise<MessagesReply> {
  try {
    return await response.json();
  } catch (err) {
    // AbortSignal.timeout can interrupt a body read. Preserve TimeoutError for retries.
    if (err instanceof SyntaxError) throw new SyntaxError('Anthropic response was not JSON');
    throw err;
  }
}

export type TokenUsage = { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number };

// The body is never checked against this type.
interface MessagesReply { content?: unknown; usage?: TokenUsage; stop_reason?: string | null; stop_details?: { category?: unknown } }

// Anthropic can refuse with HTTP 200. Discard any text written before refusal.
export function toResult(
  blocks: AnthropicContentBlock[], usage: AnthropicUsage, stopReason: string | undefined, category: unknown,
): AnthropicResult {
  if (stopReason === 'refusal') {
    return { content: '', contentBlocks: [], usage, stopReason, refusalCategory: toRefusalCategory(category) };
  }
  const text = blocks
    .filter(b => b.type === 'text')
    .map(b => b.text ?? '')
    .join('');
  const hasToolUse = blocks.some(b => b.type === 'tool_use');
  // Tool-only replies are valid. A max_tokens stop can also have no text
  // when thinking used the budget.
  if (!text && !hasToolUse && stopReason !== 'max_tokens') throw new Error('No text in Anthropic response');

  return { content: text, contentBlocks: blocks, usage, stopReason };
}

export function toUsage(u: Record<string, number | undefined> | undefined): AnthropicUsage {
  return {
    inputTokens: u?.input_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
    cacheCreationTokens: u?.cache_creation_input_tokens ?? 0,
    cacheReadTokens: u?.cache_read_input_tokens ?? 0,
  };
}

export async function readJson(response: Response): Promise<AnthropicResult> {
  const data = await parseJsonBody(response);
  return toResult((data.content as AnthropicContentBlock[]) ?? [], toUsage(data.usage), data.stop_reason ?? undefined, data.stop_details?.category);
}

const ANTHROPIC_ERROR_TYPES = new Set([
  'invalid_request_error', 'authentication_error', 'billing_error', 'permission_error', 'not_found_error',
  'request_too_large', 'rate_limit_error', 'api_error', 'timeout_error', 'overloaded_error',
]);
const ERROR_BODY_MAX_BYTES = 4096;

// Never return the raw value. 'other' means unlisted and 'unknown' means missing.
export function toErrorType(type: unknown): string {
  if (typeof type !== 'string' || !type) return 'unknown';
  return ANTHROPIC_ERROR_TYPES.has(type) ? type : 'other';
}

// Keep only the allowlisted error type. The message may echo uploaded or chat content.
async function readErrorType(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return 'unknown';
  try {
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      bytes += chunk.value.byteLength;
      if (bytes > ERROR_BODY_MAX_BYTES) return 'unknown';
      text += decoder.decode(chunk.value, { stream: true });
    }
    return toErrorType(JSON.parse(text + decoder.decode())?.error?.type);
  } catch {
    return 'unknown';
  } finally {
    reader.cancel().catch(() => {});
  }
}

// Call began when stream consumption starts to prevent retries.
export interface ReadControl { began(): void; idle: AbortController }

// Text or bytes: both send the same bytes and headers.
const BYTES_FROM = 1024 * 1024;

export function requestBody(body: object, bytesFrom = BYTES_FROM): string | Blob {
  const text = JSON.stringify(body);
  return text.length < bytesFrom ? text : new Blob([text]);
}

// `deadline` is in epoch milliseconds. Share `rateLimit` across the file's requests
// so they get only one 429 retry.
export async function fetchAnthropicRaw(
  apiKey: string, payload: string | Blob, timeoutMs = ANTHROPIC_TIMEOUT_MS, maxAttempts = RETRY_MAX_ATTEMPTS,
  read: (response: Response, control: ReadControl) => Promise<AnthropicResult> = readJson, deadline?: number,
  onRetry?: () => void, rateLimit?: { until: number; spent: boolean },
): Promise<AnthropicResult> {
  let until = deadline;
  let rateLimitWait: number | undefined;
  const left = () => (until === undefined ? Infinity : until - Date.now());
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let began = false;
    const retry = () => attempt < maxAttempts && left() > RETRY_DELAY_MS + 5_000;
    const idle = new AbortController();
    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: payload,
        // The request goes to this address only.
        redirect: 'error',
        signal: AbortSignal.any([AbortSignal.timeout(Math.max(1, Math.min(timeoutMs, left()))), idle.signal]),
      });

      if (!response.ok) {
        let wait: number | undefined;
        if (RETRYABLE_STATUSES.has(response.status) && retry()) wait = RETRY_DELAY_MS;
        else if (response.status === 429 && rateLimit && !rateLimit.spent && attempt < maxAttempts) {
          const asked = rateLimitWaitMs(response.headers.get('retry-after'));
          if (rateLimit.until - Date.now() - asked > RATE_LIMIT_MIN_LEFT_MS) {
            rateLimit.spent = true;
            wait = rateLimitWait = asked;
            until = Math.min(until ?? Infinity, rateLimit.until);
          }
        }
        if (wait !== undefined) {
          // Discard provider bodies: errors may echo uploaded or chat content.
          await response.body?.cancel();
          console.warn(`Anthropic API ${response.status} on attempt ${attempt}/${maxAttempts}, retrying after ${wait}ms`);
          onRetry?.();
          await sleep(wait);
          continue;
        }

        const errorType = await readErrorType(response);
        const err = new Error(`Anthropic API error (status ${response.status}) (${errorType})`);
        console.error(err.message);
        if (!TRANSIENT_CAPACITY_STATUSES.has(response.status)) {
          Sentry.captureException(err, {
            tags: { anthropic_error_type: errorType },
            extra: { status: response.status, attempt, errorType },
          });
        }
        throw err;
      }

      const result = await read(response, { began: () => { began = true; }, idle });
      // Report only status and wait, nothing from the request.
      if (rateLimitWait !== undefined) {
        captureAllowListedWarning('Anthropic 429 retried', ['anthropic-429-retried'], { extra: { status: 429, waitMs: rateLimitWait } });
      }
      return result;
    } catch (err) {
      if (!began && isNetworkOrTimeoutError(err) && retry()) {
        const e = err as Error;
        console.warn(`Anthropic API ${e.name} on attempt ${attempt}/${maxAttempts}: ${e.message} — retrying after ${RETRY_DELAY_MS}ms`);
        onRetry?.();
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      throw err;
    }
  }

  throw new Error('fetchAnthropicRaw: retry loop exited unexpectedly');
}
