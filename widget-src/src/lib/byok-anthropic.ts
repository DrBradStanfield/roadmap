import { extractionStopCode, refusalLine, toRefusalCategory, type ExtractionStopCode } from '@roadmap/health-core/models';

export type ByokErrorCode = 'unauthorized' | 'rate_limit' | 'bad_request' | 'network' | 'empty' | 'server_error' | ExtractionStopCode;

export class ByokAnthropicError extends Error {
  constructor(readonly code: ByokErrorCode, message: string, readonly status?: number) {
    super(message);
    this.name = 'ByokAnthropicError';
  }
}

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';

export interface AnthropicContentBlock {
  type: string;
  text?: string;
  /** For tool_use, the id its tool_result answers. */
  id?: string;
  name?: string;
  input?: unknown;
}

function extractContentBlocks(data: unknown): AnthropicContentBlock[] {
  return (data as { content?: AnthropicContentBlock[] })?.content ?? [];
}

function extractResponseText(data: unknown): string {
  return extractContentBlocks(data)
    .filter((b) => b.type === 'text')
    .map((b) => b.text ?? '')
    .join('')
    .trim();
}

export async function callAnthropicDirectRaw(
  apiKey: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<{ text: string; blocks: AnthropicContentBlock[]; stopReason?: string }> {
  let response: Response;
  const payload = JSON.stringify(body);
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
      body: payload,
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
      // Anthropic can return 400 when a fresh key's account has no credit balance.
      const errBody = await response.json().catch(() => null);
      const detail = (errBody as { error?: { message?: string } })?.error?.message;
      throw new ByokAnthropicError('bad_request', detail ? `Anthropic error: ${detail}` : 'Anthropic rejected the request.');
    }
    throw new ByokAnthropicError('server_error', `Anthropic error (${response.status}). Try again shortly.`, response.status);
  }

  const data = await response.json();
  // Anthropic returns HTTP 200 and may include partial text on a refusal.
  // Never use that text as an answer or as lab values.
  const { stop_reason: stopReason, stop_details: stopDetails } = data as { stop_reason?: string; stop_details?: { category?: string | null } };
  if (extractionStopCode(stopReason) === 'refused') throw new ByokAnthropicError('refused', refusalLine(toRefusalCategory(stopDetails?.category)));
  const blocks = extractContentBlocks(data);
  const text = extractResponseText(data);
  const hasToolUse = blocks.some((b) => b.type === 'tool_use');
  // A tool_use block alone is usable. Return max_tokens even with no text.
  // Chat keeps a cut-off answer. Extraction must reject it.
  if (!text && !hasToolUse && stopReason !== 'max_tokens') throw new ByokAnthropicError('empty', 'Empty response from Anthropic. Try again.');
  return { text, blocks, stopReason };
}
