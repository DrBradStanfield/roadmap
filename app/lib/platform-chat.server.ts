/**
 * Platform-agnostic chat wrapper (Discord today, other platforms tomorrow).
 *
 * Reuses the Shopify chat pipeline (`chat.server.ts` + `chat-router.server.ts`)
 * but skips Shopify-specific features (personalized health data, orders, account
 * page redirects). The cached system prompt is kept identical to the Shopify
 * chatbot so Anthropic prompt cache hits are shared across platforms — the
 * platform-specific overrides live in the uncached user context block.
 */
import {
  buildSystemBlocks,
  buildConversationMessages,
  getChatCompletion,
  surfacePosture,
} from './chat.server';
import type { ChatFailureMode } from './chat-completion-result.server';
import { DISCORD_SAVED_CHAT, savedChatBlock } from './chat-save-answers';
import { reportRouterFailure, type RouterResult } from './chat-router.server';
import { classifyTurn, routeTurn, type RouterTurn } from './chat-router-stage.server';
import type { AnthropicUsage, ChatPurpose } from './anthropic.server';
import { Classification, type RefusalCategory } from '../../packages/health-core/src/models';

export interface PlatformCompletionResult {
  content: string;
  usage: AnthropicUsage;
  /** True when the main-LLM call failed/empty and a fallback message was substituted.
   *  Callers must propagate to their persistence layer (chat_messages.is_fallback) AND
   *  to reportChatFallback() for the Sentry alert. */
  isFallback: boolean;
  /** US-15 AC48: the classifier said SPAM, so content is empty and the caller sends nothing. */
  silent?: boolean;
  /** The model declined: content is the refusal line, which the caller posts as is. */
  isRefusal?: boolean;
  refusalCategory?: RefusalCategory;
  stopReason?: string;
  failureMode?: ChatFailureMode;
  errorDetail?: string;
  /** What the classifier and router read (US-15 AC75), for the stored match row. */
  turn: RouterTurn;
  /** Router-call result. null when the classifier said SKIP (router never ran). */
  routerResult: RouterResult | null;
  /** US-50 AC14: router picks replaced by their masters, and masters loaded reduced. */
  replaced: string[];
  reduced?: string[];
  classifier: {
    classification: Classification;
    routerSkipped: boolean;
    latencyMs: number;
    error: string | null;
  };
}

const DISCORD_PLATFORM_CONTEXT = `Platform: Discord — you are Dr Brad's AI assistant, running in Dr Brad Stanfield's Discord server.

No individual health data is available for this user — they are chatting from
Discord, not the Health Roadmap app.

Override the following default system prompt behaviours:
- Refer to yourself as "Dr Brad's AI assistant" — NOT as "Health Roadmap community chat" or any community-chat phrasing.
- Do NOT reference "your roadmap suggestions", "your numbers", or any personalized
  data. Answer based on the general algorithm, clinical guidelines, and content
  provided.
- Do NOT direct users to "account.drstanfield.com" or tell them to "log in" /
  "create a free account". They're on Discord. If they want personalized
  recommendations, mention drstanfield.com (the main site) where they can use
  the Health Roadmap tool.
- Do NOT proactively mention or promote Dr Stanfield's supplements or products
  in greetings or unprompted. Only discuss them if the user asks directly.
- Present numeric values in BOTH SI (mmol/L, kg, cm) and conventional (mg/dL,
  lbs, inches) units — no unit preference is known.
- Keep each response under 2000 characters (Discord's single-message limit).
- The educational-disclaimer footer is still required on every response.`;

export async function platformChatCompletion(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  /** What the classifier and router read, when it differs from the answer's: a thread's opener and asker turns (US-15 AC91). */
  routerHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  purpose: ChatPurpose;
}): Promise<PlatformCompletionResult> {
  const { message, history, routerHistory = history, purpose } = params;

  // Stage 1: classifier (Discord has no per-user data fetch to parallelize with).
  const { turn, classifier: classifierResult } = await classifyTurn(message, routerHistory, purpose);
  const classifier = {
    classification: classifierResult.classification,
    routerSkipped: classifierResult.routerSkipped,
    latencyMs: classifierResult.latencyMs,
    error: classifierResult.error,
  };

  // US-15 AC48: spam gets no reply on Discord, so no router or answer call either.
  if (classifierResult.classification === Classification.SPAM) {
    return { silent: true, content: '', usage: classifierResult.usage, isFallback: false, turn, routerResult: null, replaced: [], classifier };
  }

  // Stage 2: the shared router stage (US-15 AC83): router, masters, content.
  const { routerResult, replaced, matched } = await routeTurn(turn, classifierResult, message, purpose, (r) => reportRouterFailure(r, 'discord'));
  const blogArticles = matched?.content ?? null;

  // Discord is a doctor-family surface (Brad's community) → strict doctor posture.
  const systemBlocks = buildSystemBlocks(DISCORD_PLATFORM_CONTEXT, { surfaceContext: surfacePosture('doctor'), savedChat: savedChatBlock(DISCORD_SAVED_CHAT), blogArticles });
  const conversationMessages = buildConversationMessages(history, message);
  // No form here to apply an edit to, so no tools (US-15 AC19).
  const completion = await getChatCompletion(systemBlocks, conversationMessages, false, undefined, { purpose });

  return {
    content: completion.content,
    usage: completion.usage,
    isFallback: completion.isFallback,
    isRefusal: completion.isRefusal,
    refusalCategory: completion.refusalCategory,
    stopReason: completion.stopReason,
    failureMode: completion.failureMode,
    errorDetail: completion.errorDetail,
    turn,
    routerResult,
    replaced,
    reduced: matched?.reduced,
    classifier,
  };
}
