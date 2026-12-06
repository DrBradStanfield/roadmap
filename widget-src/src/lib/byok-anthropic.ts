/**
 * Shared browser→Anthropic transport for the BYOK (bring-your-own-key)
 * standalone build. Both byok-chat.ts and byok-upload.ts call api.anthropic.com
 * directly with the user's own key; this module owns the one copy of the fetch,
 * the header block, the status→message mapping, and the response-text join so
 * the two callers can't drift (they previously carried five byte-identical
 * error strings each).
 *
 * Throw-based: `callAnthropicDirectRaw` returns the assistant content or throws a
 * `ByokAnthropicError` carrying a stable `code` + a user-facing `message`.
 * Each caller maps that into its own return shape (chat's `{error}` object /
 * upload's `{ error, errorCode }`).
 */

import { extractionStopCode, refusalLine, toRefusalCategory, type ExtractionStopCode } from '@roadmap/health-core/models';

export type ByokErrorCode = 'unauthorized' | 'rate_limit' | 'bad_request' | 'network' | 'empty' | 'server_error' | ExtractionStopCode;

export class ByokAnthropicError extends Error {
  constructor(readonly code: ByokErrorCode, message: string) {
    super(message);
    this.name = 'ByokAnthropicError';
  }
}

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';

/** One block of an Anthropic Messages `content` array (text or tool_use). */
export interface AnthropicContentBlock {
  type: string;
  text?: string;
  /** tool_use: the id its tool_result answers (US-15 AC33). */
  id?: string;
  name?: string;
  input?: unknown;
}

/** Pull the `content` block array out of a raw Messages response. */
function extractContentBlocks(data: unknown): AnthropicContentBlock[] {
  return (data as { content?: AnthropicContentBlock[] })?.content ?? [];
}

/** Join the text blocks of an Anthropic Messages response into one string. */
function extractResponseText(data: unknown): string {
  return extractContentBlocks(data)
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('')
    .trim();
}

/**
 * POST a Messages request with the user's key and return the raw assistant
 * content blocks (text + tool_use), and the stop reason: chat keeps an answer
 * cut off at max_tokens, extraction does not. Throws ByokAnthropicError on
 * transport/auth/empty failures and on a refusal.
 *
 * "Empty" means no usable content at all — a response carrying ONLY tool_use
 * blocks (the model proposed a form edit without prose) is NOT empty.
 */
export async function callAnthropicDirectRaw(
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal, // the upload's Cancel (US-12 AC28)
): Promise<{ text: string; blocks: AnthropicContentBlock[]; stopReason?: string }> {
  let response: Response;
  try {
    response = await fetch(ANTHROPIC_MESSAGES_URL, {
      signal,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ByokAnthropicError('network', 'Network error reaching Anthropic. Check your connection.');
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw new ByokAnthropicError(
        'unauthorized',
        'Anthropic rejected your API key. Disconnect it (link below the chat box) and reconnect with a valid key.',
      );
    }
    if (response.status === 429) {
      throw new ByokAnthropicError(
        'rate_limit',
        'Your Anthropic account is rate-limited right now. Wait a minute and try again.',
      );
    }
    if (response.status === 400) {
      // Most common 400 on fresh keys: no credit balance on the account.
      const errBody = await response.json().catch(() => null);
      const detail = (errBody as { error?: { message?: string } })?.error?.message;
      throw new ByokAnthropicError('bad_request', detail ? `Anthropic error: ${detail}` : 'Anthropic rejected the request.');
    }
    throw new ByokAnthropicError('server_error', `Anthropic error (${response.status}). Try again shortly.`);
  }

  const data = await response.json();
  // A refusal is HTTP 200 and can carry partial text: it is never an answer
  // or a set of lab values (US-15 AC14, AC34; Haiku 5.5 runs safety classifiers).
  const { stop_reason: stopReason, stop_details: stopDetails } = data as { stop_reason?: string; stop_details?: { category?: string | null } };
  if (extractionStopCode(stopReason) === 'refused') throw new ByokAnthropicError('refused', refusalLine(toRefusalCategory(stopDetails?.category)));
  const blocks = extractContentBlocks(data);
  const text = extractResponseText(data);
  const hasToolUse = blocks.some((b) => b.type === 'tool_use');
  // A max_tokens stop is the caller's to judge (upload: too_long), even with no text.
  if (!text && !hasToolUse && stopReason !== 'max_tokens') throw new ByokAnthropicError('empty', 'Empty response from Anthropic. Try again.');
  return { text, blocks, stopReason };
}
