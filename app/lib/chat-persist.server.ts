import { ROUTER_VERSION, sanitizeForRouter, type RouterResult } from './chat-router.server';
import { CHAT_MODEL } from './chat.server';
import { cutText } from '../../packages/health-core/src/chat-history';

// When the router did not run, leave every router column null, including router_version.
function routerColumns(r: RouterResult | null | undefined) {
  return {
    router_version: r ? ROUTER_VERSION : null,
    router_latency_ms: r?.latencyMs ?? null,
    router_cache_hit: r?.cacheHit ?? null,
    router_input_tokens: r?.usage.inputTokens ?? null,
    router_cache_read_tokens: r?.usage.cacheReadTokens ?? null,
    router_output_tokens: r?.usage.outputTokens ?? null,
    router_raw: r?.error && r.rawJson != null ? cutText(r.rawJson, 500) : null,
    router_error: r?.error ?? null,
  };
}

// Question text may carry health details. Keep message and router_context.first and .recent
// to the first 500 characters of sanitized text each.
export function matchEventText(s: string): string {
  return cutText(sanitizeForRouter(s), 500);
}

export function matchEventRow<C extends Record<string, unknown>>(e: {
  messageId: string | null;
  conversationId: string | null;
  userId: string;
  question: string;
  platform: string;
  context: C;
  replaced?: string[];
  reduced?: string[];
  routerResult: RouterResult | null | undefined;
  classification: string;
  routerSkipped: boolean;
  isFallback: boolean;
  failureMode?: string | null;
}) {
  return {
    message_id: e.messageId,
    conversation_id: e.conversationId,
    user_id: e.userId,
    message: matchEventText(e.question),
    router_context: {
      platform: e.platform,
      ...e.context,
      ...(e.replaced?.length ? { replaced: e.replaced } : {}),
      ...(e.reduced?.length ? { reduced: e.reduced } : {}),
    },
    matched_handles: e.routerResult?.handles ?? [],
    ...routerColumns(e.routerResult),
    classification: e.classification,
    router_skipped: e.routerSkipped,
    is_fallback: e.isFallback,
    failure_mode: e.failureMode ?? null,
  };
}

// Write failed turns too. The web writes only when it has an id.
export function answerRow(a: {
  id: string | null;
  conversationId: string | null;
  userId: string;
  // Discord stores the part sent. YouTube stores the trimmed text as posted.
  content: string;
  completion: {
    usage: { inputTokens: number; outputTokens: number };
    isFallback: boolean;
    // Fallback or refusal cause and API error message. Leave both unset on success.
    failureMode?: string;
    errorDetail?: string;
    // Pass YOUTUBE_MODEL for YouTube. Hand-built results default to CHAT_MODEL.
    model?: string;
  };
  // Only Discord passes this, even when null.
  discordMessageId?: string | null;
}) {
  const c = a.completion;
  return {
    id: a.id,
    conversation_id: a.conversationId,
    user_id: a.userId,
    role: 'assistant',
    content: a.content,
    input_tokens: c.usage.inputTokens,
    output_tokens: c.usage.outputTokens,
    model: c.model ?? CHAT_MODEL,
    is_fallback: c.isFallback,
    failure_mode: c.failureMode ?? null,
    error_detail: c.errorDetail != null ? cutText(c.errorDetail, 500) : null,
    ...(a.discordMessageId !== undefined ? { discord_message_id: a.discordMessageId } : {}),
  };
}
