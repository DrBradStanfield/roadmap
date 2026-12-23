import * as Sentry from '@sentry/react-router';
import { callAnthropicWithUsage, type AnthropicUsage, type ChatPurpose } from './anthropic.server';
import { isTimeoutError } from './anthropic-fetch.server';
import { sanitizeForRouter } from './chat-router.server';
import { chatDocs } from './chat-system-prompt.server';
import { CLASSIFIER_MAX_TOKENS, CLASSIFIER_MODEL, Classification, PROMPT_CACHE, modelParams, parseClassification } from '../../packages/health-core/src/models';


export interface ClassificationResult {
  classification: Classification;
  routerSkipped: boolean;
  latencyMs: number;
  cacheHit: boolean;
  raw: string;
  usage: AnthropicUsage;
  error: string | null;
}

const EMPTY_USAGE: AnthropicUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationTokens: 0,
  cacheReadTokens: 0,
};

export function shouldFireRouter(result: ClassificationResult): boolean {
  return result.classification === Classification.ROUTE || result.classification === Classification.ERROR;
}

// YouTube silently skips refusals and unparseable answers.
export function isUnreadableAnswer(result: Pick<ClassificationResult, 'classification' | 'error'>): boolean {
  return result.classification === Classification.ERROR
    && (result.error === 'refusal' || result.error?.startsWith('unparseable:') === true);
}

// One attempt. CHAT_TURN_TTL_MS counts on anthropic-fetch retrying once.
export const CLASSIFIER_TIMEOUT_MS = 5_000;


export async function classifyMessage(
  currentMessage: string,
  firstMessage: string | undefined,
  recentUserMessages: string[] | undefined,
  purpose: ChatPurpose,
): Promise<ClassificationResult> {
  const t0 = Date.now();

  // Without a prompt, YouTube would drop unparseable answers for good.
  const docs = chatDocs();
  const prompt = docs.kind === 'missing' ? '' : docs.docs.classifierPrompt;
  if (!prompt) {
    return {
      classification: Classification.ERROR,
      routerSkipped: false,
      latencyMs: Date.now() - t0,
      cacheHit: false,
      raw: '',
      usage: EMPTY_USAGE,
      error: 'no prompt',
    };
  }

  const safeCurrent = sanitizeForRouter(currentMessage);
  const safeFirst = firstMessage ? sanitizeForRouter(firstMessage) : undefined;
  const safeRecent = recentUserMessages?.map(sanitizeForRouter) ?? [];

  const contextLines: string[] = [];
  if (safeFirst) contextLines.push(`First user message in this conversation: ${safeFirst}`);
  if (safeRecent.length > 0) {
    contextLines.push(`Recent user turns:\n${safeRecent.slice(-2).map(m => `  - ${m}`).join('\n')}`);
  }
  if (contextLines.length === 0) contextLines.push('(new conversation, no prior turns)');

  const body = {
    ...modelParams(CLASSIFIER_MODEL, CLASSIFIER_MAX_TOKENS),
    system: [
      {
        type: 'text',
        text: prompt,
        cache_control: PROMPT_CACHE,
      },
    ],
    messages: [
      {
        role: 'user',
        content: `${contextLines.join('\n\n')}\n\nCurrent message: ${safeCurrent}\n\nClassification:`,
      },
    ],
  };

  let raw = '';

  try {
    const result = await callAnthropicWithUsage(body, purpose, CLASSIFIER_TIMEOUT_MS);
    raw = result.content;
    const classification = parseClassification(raw);
    const latencyMs = Date.now() - t0;
    const cacheHit = result.usage.cacheReadTokens > 0;

    // Log only the refusal category as detail.
    const refused = result.stopReason === 'refusal';
    if (refused) {
      Sentry.captureMessage('Chat classifier: refusal', {
        level: 'warning',
        tags: { feature: 'chat', subsystem: 'classifier', stopReason: 'refusal', refusalCategory: result.refusalCategory },
        extra: { latencyMs },
      });
    } else if (classification === Classification.ERROR) {
      Sentry.captureMessage('Chat classifier: unparseable output', {
        level: 'warning',
        tags: { feature: 'chat', subsystem: 'classifier' },
        extra: { latencyMs },
      });
    }

    return {
      classification,
      routerSkipped: classification !== Classification.ROUTE && classification !== Classification.ERROR,
      latencyMs,
      cacheHit,
      raw,
      usage: result.usage,
      error: refused ? 'refusal' : classification === Classification.ERROR ? `unparseable: ${raw.slice(0, 60)}` : null,
    };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const errorMsg = err instanceof Error
      ? isTimeoutError(err) ? 'timeout' : err.message
      : String(err);
    return {
      classification: Classification.ERROR,
      // On classifier failure, the caller must still fire the router.
      routerSkipped: false,
      latencyMs,
      cacheHit: false,
      raw,
      usage: EMPTY_USAGE,
      error: errorMsg,
    };
  }
}
