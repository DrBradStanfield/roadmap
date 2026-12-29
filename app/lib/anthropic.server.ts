// Keep the system prompt server-side. The client sends only content.
import * as Sentry from '@sentry/react-router';
import {
  unifiedSystemPrompt,
  parseUnifiedResult,
  toUnifiedResult,
  parseExtractionJson,
  pagesToContentBlocks,
  type DocumentPromptMode,
  type PageContent,
  type UnifiedExtractionResult,
} from '../../packages/health-core/src/lab-extraction';
import {
  EXTRACTION_MODEL, extractionStopCode, modelParams, type ExtractionStopCode, type RefusalCategory,
} from '../../packages/health-core/src/models';
import {
  ANTHROPIC_TIMEOUT_MS, fetchAnthropicRaw, readJson, requestBody, toErrorType, toResult, toUsage,
  type AnthropicContentBlock, type AnthropicResult, type ReadControl, type TokenUsage,
} from './anthropic-fetch.server';
export { isNetworkOrTimeoutError, type AnthropicUsage, type AnthropicResult } from './anthropic-fetch.server';

export type AnthropicPurpose = 'CHAT' | 'YOUTUBE' | 'DISCORD' | 'PURGE' | 'LABS' | 'CONNECTOR';
// Use the same surface key for the classifier, router and answer.
export type ChatPurpose = Extract<AnthropicPurpose, 'CHAT' | 'YOUTUBE' | 'DISCORD'>;

export function anthropicKey(purpose: AnthropicPurpose): string {
  const apiKey = process.env[`ANTHROPIC_API_KEY_${purpose}`]?.trim() || process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured');
  return apiKey;
}

export {
  resolveUnit,
  resolveLabValues,
  parseUnifiedResult,
  stripCodeFences,
  extractJsonObject,
} from '../../packages/health-core/src/lab-extraction';
export type {
  ExtractedValue,
  PageContent,
  DocumentResult,
  AdditionalLabValue,
  UnifiedExtractionResult,
} from '../../packages/health-core/src/lab-extraction';


const METADATA_MAX_TOKENS = 3072;

// The non-streamed call has a default timeout of 60 s.
const SINGLE_FILE_MAX_TOKENS = 10000;

// Do not resend a refusal or max_tokens stop. The same request stops the same way again.
export class ExtractionStopError extends Error {
  constructor(readonly code: ExtractionStopCode, readonly refusalCategory?: RefusalCategory) {
    super(code === 'refused' ? 'Anthropic refusal' : 'Anthropic answer hit max_tokens');
    this.name = 'ExtractionStopError';
  }
}

// Never send document text.
export function reportExtractionStop(
  code: ExtractionStopCode, refusalCategory: RefusalCategory | undefined, path: 'single' | 'connector',
): void {
  Sentry.captureMessage(`Lab import: extraction ${code}`, {
    level: 'warning',
    tags: { feature: 'lab_import_v2', path, stopCode: code, ...(refusalCategory ? { refusalCategory } : {}) },
  });
}

// `undefined` means the answer will not parse.
function readExtraction(result: AnthropicResult, mode: DocumentPromptMode): UnifiedExtractionResult | undefined {
  const stop = extractionStopCode(result.stopReason);
  if (stop) throw new ExtractionStopError(stop, result.refusalCategory);
  try {
    return toUnifiedResult(parseUnifiedResult(parseExtractionJson(result.content)), mode);
  } catch {
    // Never log parse errors. SyntaxError and Zod messages can quote document text.
    return undefined;
  }
}

const LAB_BYTES_FROM = 16 * 1024;

// The body of a lab read's request.
function extractionBody(pages: PageContent[], documentMode: DocumentPromptMode): string | Blob {
  return requestBody({
    ...modelParams(EXTRACTION_MODEL, documentMode === 'metadata' ? METADATA_MAX_TOKENS : SINGLE_FILE_MAX_TOKENS),
    system: unifiedSystemPrompt(documentMode),
    messages: [{ role: 'user', content: pagesToContentBlocks(pages) }],
  }, LAB_BYTES_FROM);
}

// Takes the pages: `pages` is empty once the request is built. Pass a new array for each read.
// Haiku 5.5 rejects a `{` prefill. Resend the same request on a parse failure.
// `timeoutMs` spans both calls. Use `oneDeadline` to bound HTTP retries too.
export async function extractOrClassify(
  pages: PageContent[],
  opts: { purpose: AnthropicPurpose; timeoutMs?: number; httpAttempts?: number; oneDeadline?: true; retryRateLimit?: true; documentMode?: DocumentPromptMode; onRetry?: () => void },
): Promise<UnifiedExtractionResult> {
  const apiKey = anthropicKey(opts.purpose);

  const documentMode = opts.documentMode ?? 'full';
  const body = extractionBody(pages, documentMode);
  pages.length = 0;
  const until = opts.timeoutMs === undefined ? undefined : Date.now() + opts.timeoutMs;
  const rateLimit = opts.retryRateLimit && until !== undefined ? { until, spent: false } : undefined;
  const left = () => {
    if (until === undefined) return undefined;
    const ms = until - Date.now();
    if (ms <= 0) throw new DOMException('extraction deadline passed', 'TimeoutError');
    return ms;
  };

  for (let call = 1; ; call++) {
    const parsed = readExtraction(await fetchAnthropicRaw(apiKey, body, left(), opts.httpAttempts, readJson, opts.oneDeadline && until, opts.onRetry, rateLimit), documentMode);
    if (parsed) return parsed;
    // Fixed message and no `cause` because Sentry serialises it.
    if (call >= 2) throw new Error('extraction returned malformed JSON');
  }
}


export interface AnthropicStreamEvent { type: 'thinking' | 'text'; text: string }

const STREAM_IDLE_TIMEOUT_MS = 30_000;

type StreamDelta =
  | { type: 'text_delta'; text: string } | { type: 'thinking_delta'; thinking: string }
  | { type: 'signature_delta'; signature: string } | { type: 'input_json_delta'; partial_json: string }
  | { type?: undefined };

// Each `data:` line goes in as parsed. Nothing checks it against this type.
type StreamEvent =
  | { type: 'message_start'; message?: { usage?: TokenUsage } }
  | { type: 'content_block_start'; index: number; content_block: AnthropicContentBlock }
  | { type: 'content_block_delta'; index: number; delta?: StreamDelta }
  | { type: 'content_block_stop'; index: number }
  | { type: 'message_delta'; usage?: TokenUsage; delta?: { stop_reason?: string | null; stop_details?: { category?: unknown } } }
  | { type: 'message_stop' | 'ping' }
  | { type: 'error'; error?: { type?: unknown } };

// On refusal the client must replace text already sent to `onEvent` with the refusal line.
async function readEventStream(
  response: Response, onEvent: (event: AnthropicStreamEvent) => void, control: ReadControl,
): Promise<AnthropicResult> {
  const blocks: AnthropicContentBlock[] = [];
  const toolJson = new Map<number, string>();
  let rawUsage: TokenUsage = {};
  let stopReason: string | undefined;
  let category: unknown;
  let stopped = false;

  const handle = (event: StreamEvent) => {
    switch (event.type) {
      case 'message_start':
        rawUsage = { ...event.message?.usage };
        break;
      case 'content_block_start':
        blocks[event.index] = { ...event.content_block };
        // The reply is unvalidated despite the required `content_block` type.
        if (event.content_block?.type === 'tool_use') toolJson.set(event.index, '');
        break;
      case 'content_block_delta': {
        const block = blocks[event.index];
        const delta: StreamDelta = event.delta ?? {};
        if (!block) break;
        if (delta.type === 'text_delta') {
          block.text = (block.text ?? '') + delta.text;
          onEvent({ type: 'text', text: delta.text });
        } else if (delta.type === 'thinking_delta') {
          block.thinking = (block.thinking ?? '') + delta.thinking;
          onEvent({ type: 'thinking', text: delta.thinking });
        } else if (delta.type === 'signature_delta') {
          block.signature = (block.signature ?? '') + delta.signature;
        } else if (delta.type === 'input_json_delta') {
          toolJson.set(event.index, (toolJson.get(event.index) ?? '') + delta.partial_json);
        }
        break;
      }
      case 'content_block_stop': {
        const json = toolJson.get(event.index);
        if (json === undefined || !blocks[event.index]) break;
        // max_tokens can cut a tool's input mid-JSON.
        try { blocks[event.index].input = json ? JSON.parse(json) : {}; } catch { delete blocks[event.index]; }
        break;
      }
      case 'message_delta':
        Object.assign(rawUsage, event.usage);
        stopReason = event.delta?.stop_reason ?? undefined;
        category = event.delta?.stop_details?.category;
        break;
      case 'message_stop':
        stopped = true;
        break;
      case 'error': {
        // Keep only the type from the closed set. The message can echo the conversation.
        throw new Error(`Anthropic stream error (${toErrorType(event.error?.type)})`);
      }
    }
  };

  if (!response.body) throw new Error('Anthropic stream ended early');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const armIdle = () => {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => control.idle.abort(new DOMException('Anthropic stream idle', 'TimeoutError')), STREAM_IDLE_TIMEOUT_MS);
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      control.began();
      armIdle();
      buffer += decoder.decode(value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '');
        buffer = buffer.slice(newline + 1);
        // One JSON object per `data:` line. `event:` names repeat its type.
        if (!line.startsWith('data:')) continue;
        handle(JSON.parse(line.slice(5)));
      }
    }
  } catch (err) {
    await reader.cancel().catch(() => {});
    // Replace SyntaxError with a fixed message so malformed provider text is never quoted.
    if (err instanceof SyntaxError) throw new SyntaxError('Anthropic response was not JSON');
    throw err;
  } finally {
    clearTimeout(idleTimer);
  }
  if (!stopped) throw new Error('Anthropic stream ended early');

  return toResult(blocks.filter(Boolean), toUsage(rawUsage), stopReason, category);
}

export async function callAnthropicWithUsage(
  body: Record<string, unknown>, purpose: AnthropicPurpose, timeoutMs = ANTHROPIC_TIMEOUT_MS, maxAttempts?: number,
): Promise<AnthropicResult> {
  return fetchAnthropicRaw(anthropicKey(purpose), requestBody(body), timeoutMs, maxAttempts);
}

export async function streamAnthropicWithUsage(
  body: Record<string, unknown>, onEvent: (event: AnthropicStreamEvent) => void, purpose: ChatPurpose, timeoutMs = ANTHROPIC_TIMEOUT_MS,
): Promise<AnthropicResult> {
  return fetchAnthropicRaw(anthropicKey(purpose), requestBody({ ...body, stream: true }), timeoutMs, undefined,
    (response, control) => readEventStream(response, onEvent, control));
}

