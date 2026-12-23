import * as Sentry from '@sentry/react-router';
import * as z from '../../packages/health-core/src/zod-classic';
import { callAnthropicWithUsage, type AnthropicUsage, type ChatPurpose } from './anthropic.server';
import { isTimeoutError } from './anthropic-fetch.server';
import { requireChatDocs } from './chat-system-prompt.server';
import { parseRouterReply, routerParams } from './router-reply';
import { PROMPT_CACHE, ROUTER_MODEL } from '../../packages/health-core/src/models';
import { cutText } from '../../packages/health-core/src/chat-history';

// Bump when the router prompt or index format changes to segment chat_match_events analytics.
export const ROUTER_VERSION = 6;

export function routerHandles(): ReadonlySet<string> {
  return requireChatDocs().router.handles;
}

// The router sometimes prefixes a handle with its type, as in guideline-diet.
export function repairHandle(h: string, valid: ReadonlySet<string> = routerHandles()): string {
  if (valid.has(h)) return h;
  for (const t of ['guideline', 'reference', 'article']) {
    if (h.startsWith(`${t}-`)) {
      const stripped = h.slice(t.length + 1);
      if (valid.has(stripped)) return stripped;
    }
  }
  return h;
}

/** One attempt; anthropic-fetch retries once (chat-dedup.server.ts CHAT_TURN_TTL_MS counts on it). */
export const ROUTER_TIMEOUT_MS = 5_000;

export function sanitizeForRouter(s: string): string {
  return cutText(s.replace(/[\u0000-\u001F\u007F]/g, ' '), 2000);
}

// Allow only reviewed columns so new free-text fields cannot leak into widget telemetry.
const WIDGET_ROW_COLUMNS = [
  'message_id', 'conversation_id', 'user_id', 'message', 'router_context', 'matched_handles',
  'router_version', 'router_latency_ms', 'router_cache_hit', 'router_input_tokens',
  'router_cache_read_tokens', 'router_output_tokens', 'router_raw', 'router_error', 'classification',
  'router_skipped', 'is_fallback', 'failure_mode',
] as const;

export interface MatchEventRow extends Record<string, unknown> {
  message: string;
  router_context: { platform: string; first: string | null; recent: string[]; replaced?: string[]; reduced?: string[] };
}

const NUMBER = /\p{Nd}+(?:[.,]\p{Nd}+)?/gu;
const TOPIC = String.raw`(?<![\p{L}\p{Nd}])(?:HbA1c|B(?:1[0-2]|[1-9])|D[23]|K[12]|GLP-?1|SGLT-?2|omega[- ]?3|CoQ-?10|PCSK-?9|T[12]DM|type[- ]?[12]|zone[- ]?2)(?![\p{L}\p{Nd}]|[.,]\p{Nd})`;
const TOPIC_OR_NUMBER = new RegExp(`(${TOPIC})|${NUMBER.source}`, 'giu');
const maskNumbers = (s: string) => s.replace(TOPIC_OR_NUMBER, (m, topic) => (topic ? m : '#'));

// Keep only the current question for matching audits. Raw replies and errors can quote its health values.
// Mask numbers in all three, except in standalone topic names like HbA1c.
export function redactForWidget(row: MatchEventRow): Record<string, unknown> {
  const kept = Object.fromEntries(WIDGET_ROW_COLUMNS.filter((c) => c in row).map((c) => [c, row[c]]));
  for (const c of ['router_raw', 'router_error']) if (typeof kept[c] === 'string') kept[c] = maskNumbers(kept[c]);
  const { replaced, reduced } = row.router_context;
  return { ...kept, message: maskNumbers(row.message), router_context: { platform: 'widget', ...(replaced ? { replaced } : {}), ...(reduced ? { reduced } : {}) } };
}

export interface RouterResult {
  handles: string[];
  rawJson: string | null;
  usage: AnthropicUsage;
  latencyMs: number;
  cacheHit: boolean;
  error: string | null;
}

const EMPTY_USAGE: AnthropicUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheCreationTokens: 0,
  cacheReadTokens: 0,
};

export const RouterOutput = z.object({
  handles: z.array(z.string().regex(/^[a-z0-9-]+$/).max(120)).max(3),
});

// Pass `valid` so unknown handles cannot displace known ones in the first three.
export function sanitizeRawHandles(handles: unknown, valid?: ReadonlySet<string>): unknown {
  if (!Array.isArray(handles)) return handles;
  const allowed = valid ?? routerHandles();
  const kept = handles
    .filter((h): h is string => typeof h === 'string')
    .map(h => repairHandle(h.trim().toLowerCase().replace(/[^a-z0-9-]/g, ''), allowed))
    .filter(h => h.length > 0 && (!valid || valid.has(h)));
  return [...new Set(kept)].slice(0, 3);
}

export async function routeQuery(
  currentMessage: string,
  firstMessage: string | undefined,
  recentUserMessages: string[] | undefined,
  purpose: ChatPurpose,
  model: string = ROUTER_MODEL,
): Promise<RouterResult> {
  const t0 = Date.now();

  // Keep all user-sourced strings in the user-role message, never in system blocks.
  const contextLines: string[] = [];
  if (firstMessage) contextLines.push(`First: ${firstMessage}`);
  if (recentUserMessages?.length) {
    contextLines.push(`Recent:\n${recentUserMessages.map(m => `    - ${m}`).join('\n')}`);
  }
  const contextBlock = contextLines.length > 0
    ? `Conversation context:\n${contextLines.map(l => `  ${l}`).join('\n')}\n\n`
    : '';

  let rawJson: string | null = null;
  // A reply that fails to parse still counts toward usage.
  let usage = EMPTY_USAGE;

  try {
    const { router } = requireChatDocs();
    // Anthropic caches by prefix; separate blocks let index changes reuse the prompt cache.
    const body = {
      ...routerParams(model),
      system: [
        {
          type: 'text',
          text: router.prompt,
          cache_control: PROMPT_CACHE,
        },
        {
          type: 'text',
          text: router.indexBlock,
          cache_control: PROMPT_CACHE,
        },
      ],
      messages: [
        {
          role: 'user',
          content: `${contextBlock}Current query: ${currentMessage}`,
        },
      ],
    };
    const result = await callAnthropicWithUsage(body, purpose, ROUTER_TIMEOUT_MS);
    rawJson = result.content;
    usage = result.usage;

    const rawParsed = parseRouterReply(rawJson) as { handles?: unknown };
    rawParsed.handles = sanitizeRawHandles(rawParsed.handles, router.handles);
    const validHandles = RouterOutput.parse(rawParsed).handles;

    const latencyMs = Date.now() - t0;
    const cacheHit = result.usage.cacheReadTokens > 0;

    return {
      handles: validHandles,
      rawJson,
      usage: result.usage,
      latencyMs,
      cacheHit,
      error: null,
    };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const errorMsg = err instanceof Error ? isTimeoutError(err) ? 'timeout' : err.message : String(err);

    return {
      handles: [],
      rawJson,
      usage,
      latencyMs,
      cacheHit: usage.cacheReadTokens > 0,
      // Replace lone surrogates from truncated JSON.parse snippets (ES2022 lacks toWellFormed).
      error: errorMsg.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'),
    };
  }
}


// Keep raw parsing errors out of Sentry. They can quote the question.
export function reportRouterFailure(result: RouterResult | null, platform: 'shopify' | 'discord'): void {
  if (!result?.error) return;
  Sentry.captureMessage('Router: request or output failure', {
    level: 'warning',
    tags: { feature: 'chat', subsystem: 'router', platform },
    extra: { latencyMs: result.latencyMs, cacheHit: result.cacheHit },
  });
}
