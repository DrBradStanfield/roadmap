import * as Sentry from '@sentry/react-router';
import { loadBlogArticle, loadMatchedContent } from './matched-content';
import { buildRecordChatContextJson } from '../../packages/health-core/src/chat-context';
import { toolOnlyAck } from '../../packages/health-core/src/chat-edits';
import { chatEditToolsFor } from '../../packages/health-core/src/chat-tools';
import { withRoadmapRound, type ChatTurnMessage, type ToolResultFor } from '../../packages/health-core/src/run-roadmap';
import { callAnthropicWithUsage, streamAnthropicWithUsage, isNetworkOrTimeoutError, type AnthropicUsage, type ChatPurpose } from './anthropic.server';
import { CHAT_EFFORT, CHAT_MAX_TOKENS, CHAT_MODEL, PROMPT_CACHE, REFUSAL_RESPONSES, modelParams, refusalLine } from '../../packages/health-core/src/models';
import { cutText } from '../../packages/health-core/src/chat-history';
import { MAX_CHARS as MAX_MESSAGE_LENGTH } from '../../packages/health-core/src/chat-turn';
import { PROPOSE_SUBSCRIPTION_CHANGE_TOOL, parseSubscriptionProposal } from './subscription-gateway.server';
import type { ChatCompletionResult, ChatErrorKind, ChatStreamEvent } from './chat-completion-result.server';
import { requireChatDocs } from './chat-system-prompt.server';

const HISTORY_TOKEN_BUDGET = 8000;

export function surfacePosture(surface: 'doctor' | 'brand'): string {
  const docs = requireChatDocs();
  return surface === 'brand' ? docs.brandPosture : docs.doctorPosture;
}

export interface ChatContext {
  userContextJson: string;
}

export const EMPTY_CHAT_CONTEXT: ChatContext = Object.freeze({
  userContextJson: '{}',
});

// Even signed-in customers supply their record in guestInputs. Chat may retain text, never the health record.
// Only the record goes into health context. Never include the plan.
export function resolveChatContext(guestInputs: unknown): ChatContext {
  const userContextJson = guestInputs ? buildRecordChatContextJson(guestInputs) : null;
  return userContextJson === null ? EMPTY_CHAT_CONTEXT : { userContextJson };
}

export function loadMatchedArticlesFromHandles(handles: string[]): { content: string; titles: string[]; skipped: string[]; reduced: string[] } | null {
  for (const handle of handles) {
    if (!loadBlogArticle(handle)) Sentry.captureMessage(`Router picked handle with no content: ${handle}`, { level: 'warning' });
  }
  const { content, ...rest } = loadMatchedContent(handles);
  return content ? { content, ...rest } : null;
}

interface SystemBlock {
  type: 'text';
  text: string;
  cache_control?: typeof PROMPT_CACHE;
}

export function buildSystemBlocks(
  userContextJson: string,
  opts?: { surfaceContext?: string; savedChat: string; orderSummary?: string; subscriptionBlock?: string | null; blogArticles?: string | null },
): SystemBlock[] {
  // Keep shared cached blocks first and byte-identical across surfaces so Anthropic prompt caching is shared.
  const docs = requireChatDocs();
  const blocks: SystemBlock[] = [
    {
      type: 'text',
      text: docs.systemPrompt,
      cache_control: PROMPT_CACHE,
    },
    {
      type: 'text',
      text: docs.evidence,
      cache_control: PROMPT_CACHE,
    },
    ...(docs.productsBlock ? [{
      type: 'text' as const,
      text: docs.productsBlock,
      cache_control: PROMPT_CACHE,
    }] : []),
    ...(docs.knowledgeOverview ? [{
      type: 'text' as const,
      text: docs.knowledgeOverview,
      cache_control: PROMPT_CACHE,
    }] : []),
    ...(opts?.surfaceContext ? [{ type: 'text' as const, text: opts.surfaceContext }] : []),
    // savedChat tells the model what this surface leaves on the server.
    ...(opts?.savedChat ? [{ type: 'text' as const, text: opts.savedChat }] : []),
    {
      type: 'text',
      text: `## Current User Health Data\n\n${userContextJson}`,
    },
  ];

  if (opts?.orderSummary) {
    blocks.push({
      type: 'text',
      text: `## Your Recent Orders\n\n${opts.orderSummary}`,
    });
  }

  if (opts?.subscriptionBlock) {
    blocks.push({ type: 'text', text: opts.subscriptionBlock });
  }

  if (opts?.blogArticles) {
    blocks.push({
      type: 'text',
      text: `## Referenced Blog Articles\n\n${opts.blogArticles}`,
    });
  }

  return blocks;
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function buildConversationMessages(
  rows: Array<{ role: 'user' | 'assistant'; content: string; is_fallback?: boolean | null; failure_mode?: string | null }>,
  newMessage: string,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const messages: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  // Discord prefixes bot replies with a user mention. Ignore it when matching server error lines.
  const history = rows.filter((m) => !(m.role === 'assistant' && (
    m.is_fallback === true || m.failure_mode === 'refusal' || ERROR_LINES.has(m.content.replace(/^<@!?\d+> /, '')))));

  // Anthropic Messages API 400s on extra keys; strip DB columns to role and content.
  const toApiMessage = (m: { role: 'user' | 'assistant'; content: string }) =>
    ({ role: m.role, content: m.content });

  if (history.length > 0) {
    let budget = HISTORY_TOKEN_BUDGET;
    const firstMsg = history[0];
    if (firstMsg.role === 'user') {
      const tokens = estimateTokens(firstMsg.content);
      messages.push(toApiMessage(firstMsg));
      budget -= tokens;
    }

    const remaining = firstMsg.role === 'user' ? history.slice(1) : history;
    const recentMessages: Array<{ role: 'user' | 'assistant'; content: string }> = [];

    for (let i = remaining.length - 1; i >= 0; i--) {
      const tokens = estimateTokens(remaining[i].content);
      if (budget - tokens < 0) break;
      recentMessages.unshift(toApiMessage(remaining[i]));
      budget -= tokens;
    }

    messages.push(...recentMessages);
  }

  messages.push({ role: 'user', content: newMessage });

  return messages;
}

export const FALLBACK_RESPONSE =
  "Sorry — I'm having trouble responding right now. Please try again, or email brad@microvitamin.com if it keeps happening.";

// Keep old fallback lines here so histories without flags still filter them out.
const EARLIER_FALLBACK_RESPONSES = ["Sorry — I'm having trouble responding right now. Please try again, or email brad@drstanfield.com if it keeps happening."];

const ERROR_LINES = new Set([FALLBACK_RESPONSE, ...EARLIER_FALLBACK_RESPONSES, REFUSAL_RESPONSES.clinical, REFUSAL_RESPONSES.request]);

export function classifyChatError(err: unknown): ChatErrorKind {
  if (isNetworkOrTimeoutError(err)) return 'timeout';
  if (err instanceof SyntaxError) return 'parse';
  const message = err instanceof Error ? err.message : '';
  if (/\(status 529\)|\(overloaded_error\)/.test(message)) return 'overloaded_529';
  if (/\(status 5\d\d\)/.test(message)) return 'http_5xx';
  if (message === 'No text in Anthropic response') return 'parse';
  return 'other';
}

export const SUBSCRIPTION_TOOL_ONLY_ACK = 'Here is the change for you to confirm.';

export const addUsage = (a: AnthropicUsage, b: AnthropicUsage): AnthropicUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheCreationTokens: a.cacheCreationTokens + b.cacheCreationTokens,
  cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
});

const SUBSCRIPTION_PROPOSED = 'Proposed: a card under your reply asks the customer to confirm this change. Nothing has changed yet; it changes only if they press Confirm.';
const SUBSCRIPTION_NOT_PROPOSED = 'Not proposed: no card shows for this call. One change per reply, for a subscription and action marked "yes" in the list.';

// Only the first valid proposal can become the card. Keep tool results aligned with parseSubscriptionProposal.
const subscriptionToolResult: ToolResultFor = (b, blocks) => {
  if (b.name !== PROPOSE_SUBSCRIPTION_CHANGE_TOOL.name) return undefined;
  return blocks.find((x) => parseSubscriptionProposal([x])) === b ? SUBSCRIPTION_PROPOSED : SUBSCRIPTION_NOT_PROPOSED;
};

// On refusal or fallback, replace any streamed text with the final content.
// Offer form tools only to clients that apply them. Gate profile edits separately.
export async function getChatCompletion(
  systemBlocks: SystemBlock[],
  messages: ChatTurnMessage[],
  canApplyEdits: boolean,
  onEvent: ((event: ChatStreamEvent) => void) | undefined,
  opts: { purpose: ChatPurpose; subscriptionTool?: boolean; profileEdits?: boolean; app?: boolean; model?: string },
): Promise<ChatCompletionResult> {
  requireChatDocs();
  const profileEdits = opts?.profileEdits === true;
  // The iPhone app has a Save banner and no form to pre-fill.
  const app = opts?.app === true;
  // Anthropic renders tools before system. Each tool list caches separately.
  const tools = [...(canApplyEdits ? chatEditToolsFor(profileEdits, app) : []), ...(opts?.subscriptionTool ? [PROPOSE_SUBSCRIPTION_CHANGE_TOOL] : [])];
  // Persist the returned model so overrides are credited to the right model.
  const model = opts.model ?? CHAT_MODEL;
  const body = {
    // Sonnet 5.5 rejects non-default sampling parameters with HTTP 400. max_tokens covers thinking and answer.
    ...modelParams(model, CHAT_MAX_TOKENS, CHAT_EFFORT),
    system: systemBlocks,
    ...(tools.length ? { tools } : {}),
  };
  // A failed second call must preserve the first call’s usage and the tool-round flag.
  let usage: AnthropicUsage = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };
  let round: { toolRound?: true } = {};
  let calls = 0;
  const send = async (fields: { messages: ChatTurnMessage[]; tool_choice?: { type: 'none' } }) => {
    if (++calls > 1) round = { toolRound: true };
    const reply = onEvent ? await streamAnthropicWithUsage({ ...body, ...fields }, onEvent, opts.purpose) : await callAnthropicWithUsage({ ...body, ...fields }, opts.purpose);
    usage = addUsage(usage, reply.usage);
    return reply;
  };

  try {
    // Chat must never run the plan.
    const turn = canApplyEdits
      ? await withRoadmapRound(messages, send, null, undefined, subscriptionToolResult, app, false)
      : null;
    const result = turn ? turn.final : await send({ messages });
    const { stopReason } = result;
    // Anthropic can return a refusal with HTTP 200.
    if (stopReason === 'refusal') {
      const refusalCategory = result.refusalCategory ?? 'other';
      return {
        content: refusalLine(refusalCategory),
        usage, model,
        isFallback: false,
        isRefusal: true,
        refusalCategory,
        stopReason,
        failureMode: 'refusal',
        ...round,
      };
    }
    if (stopReason === 'max_tokens') console.warn(JSON.stringify({ evt: 'chat_truncated', stopReason }));
    const proposedEdits = (turn?.proposedEdits ?? []).filter(e => profileEdits || e.kind !== 'profile');
    // A second call must not discard a proposal from the first.
    const blocks = turn && turn.final !== turn.first ? [...turn.first.contentBlocks, ...result.contentBlocks] : result.contentBlocks;
    const subscriptionProposal = opts?.subscriptionTool ? parseSubscriptionProposal(blocks) : null;
    // Sonnet 5.5 can return prose before a tool call as thinking. A tool-only reply can still be valid.
    if (!result.content || result.content.trim().length === 0) {
      const refused = turn?.refused ?? 0;
      if (proposedEdits.length > 0 || refused > 0) {
        return {
          content: toolOnlyAck(proposedEdits, app, refused),
          usage, model,
          isFallback: false,
          stopReason,
          ...(proposedEdits.length > 0 ? { proposedEdits } : {}),
          ...(subscriptionProposal ? { subscriptionProposal } : {}),
          ...round,
        };
      }
      if (subscriptionProposal) {
        return { content: SUBSCRIPTION_TOOL_ONLY_ACK, usage, model, isFallback: false, stopReason, subscriptionProposal, ...round };
      }
      return {
        content: FALLBACK_RESPONSE,
        usage, model,
        isFallback: true,
        stopReason,
        failureMode: 'empty-response',
        ...round,
      };
    }
    return {
      content: result.content,
      usage, model,
      isFallback: false,
      stopReason,
      ...(proposedEdits.length > 0 ? { proposedEdits } : {}),
      ...(subscriptionProposal ? { subscriptionProposal } : {}),
      ...round,
    };
  } catch (err) {
    const errorDetail = err instanceof Error ? err.message : String(err);
    return {
      content: FALLBACK_RESPONSE,
      usage, model,
      isFallback: true,
      failureMode: 'api-error',
      errorDetail,
      errorKind: classifyChatError(err),
      ...round,
    };
  }
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Never send conversation content or the API explanation to fallback telemetry.
export function reportChatFallback(params: {
  completion: ChatCompletionResult;
  platform: 'shopify' | 'discord' | 'youtube';
  latencyMs: number;
  conversationId?: string | null;
}): void {
  const { completion } = params;
  // Only a UUID can join the alert to a failure row. Never send arbitrary strings.
  const conversationId = UUID_SHAPE.test(params.conversationId ?? '') ? params.conversationId : null;
  const extra = { latencyMs: params.latencyMs, conversationId };
  if (completion.isRefusal) {
    Sentry.captureMessage('Chat: main-LLM refusal', {
      level: 'warning',
      tags: { feature: 'chat', subsystem: 'main-llm', platform: params.platform, stopReason: 'refusal', refusalCategory: completion.refusalCategory ?? 'other' },
      extra,
    });
    return;
  }
  if (!completion.isFallback) return;
  const failureMode = completion.failureMode === 'api-error' ? 'api-error' : 'empty-response';
  const tags = { feature: 'chat', subsystem: 'main-llm', failureMode, platform: params.platform };
  if (failureMode === 'api-error') {
    const errorKind = completion.errorKind ?? 'other';
    Sentry.captureException(new Error(`Chat: main-LLM API failure (${errorKind})`), {
      level: 'error', tags: { ...tags, errorKind }, extra,
    });
  } else {
    Sentry.captureMessage('Chat: main-LLM fallback (empty-response)', { level: 'warning', tags, extra });
  }
}

export function generateTitle(firstMessage: string): string {
  const sentenceMatch = firstMessage.match(/^(.+?[.?!])\s/);
  if (sentenceMatch && sentenceMatch[1].length > 15 && sentenceMatch[1].length <= 80) {
    return sentenceMatch[1];
  }
  if (firstMessage.length <= 80) return firstMessage;
  const truncated = cutText(firstMessage, 80);
  const lastSpace = truncated.lastIndexOf(' ');
  return lastSpace > 40 ? truncated.slice(0, lastSpace) + '…' : truncated + '…';
}

export { CHAT_MODEL, MAX_MESSAGE_LENGTH };
