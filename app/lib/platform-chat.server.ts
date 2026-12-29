// Keep the cached system prompt identical to the Shopify chatbot so Anthropic prompt cache hits are shared across platforms.
// Put platform-specific overrides in the uncached context block.
import {
  buildSystemBlocks,
  buildConversationMessages,
  getChatCompletion,
  surfacePosture,
} from './chat.server';
import type { ChatErrorKind, ChatFailureMode } from './chat-completion-result.server';
import { DISCORD_SAVED_CHAT, savedChatBlock } from './chat-save-answers';
import { reportRouterFailure, type RouterResult } from './chat-router.server';
import { classifyTurn, routeTurn, type RouterTurn } from './chat-router-stage.server';
import type { AnthropicUsage, ChatPurpose } from './anthropic.server';
import { Classification, type RefusalCategory } from '../../packages/health-core/src/models';

export interface PlatformCompletionResult {
  content: string;
  usage: AnthropicUsage;
  // A failed or empty call used fallback text. Callers must set chat_messages.is_fallback
  // and call reportChatFallback() for the Sentry alert.
  isFallback: boolean;
  // For SPAM, content is empty and the caller must send nothing.
  silent?: boolean;
  // Post the refusal line as is.
  isRefusal?: boolean;
  refusalCategory?: RefusalCategory;
  stopReason?: string;
  failureMode?: ChatFailureMode;
  errorKind?: ChatErrorKind;
  errorDetail?: string;
  // What the classifier and router read, for the stored match row.
  turn: RouterTurn;
  // Null when the router did not run, including SPAM and SKIP.
  routerResult: RouterResult | null;
  // replaced lists picks replaced by their masters. reduced lists masters loaded in reduced form.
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
- Keep each response under 2000 characters (Discord's single-message limit).`;

export async function platformChatCompletion(params: {
  message: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  // Thread opener and asker turns when the classifier and router need different history from the answer.
  routerHistory?: Array<{ role: 'user' | 'assistant'; content: string }>;
  purpose: ChatPurpose;
}): Promise<PlatformCompletionResult> {
  const { message, history, routerHistory = history, purpose } = params;

  const { turn, classifier: classifierResult } = await classifyTurn(message, routerHistory, purpose);
  const classifier = {
    classification: classifierResult.classification,
    routerSkipped: classifierResult.routerSkipped,
    latencyMs: classifierResult.latencyMs,
    error: classifierResult.error,
  };

  if (classifierResult.classification === Classification.SPAM) {
    return { silent: true, content: '', usage: classifierResult.usage, isFallback: false, turn, routerResult: null, replaced: [], classifier };
  }

  const { routerResult, replaced, matched } = await routeTurn(turn, classifierResult, message, purpose, (r) => reportRouterFailure(r, 'discord'));
  const blogArticles = matched?.content ?? null;

  const systemBlocks = buildSystemBlocks(DISCORD_PLATFORM_CONTEXT, { surfaceContext: surfacePosture('doctor'), savedChat: savedChatBlock(DISCORD_SAVED_CHAT), blogArticles });
  const conversationMessages = buildConversationMessages(history, message);
  // Discord has no form to apply edits to. Keep tools off.
  const completion = await getChatCompletion(systemBlocks, conversationMessages, false, undefined, { purpose });

  return {
    content: completion.content,
    usage: completion.usage,
    isFallback: completion.isFallback,
    isRefusal: completion.isRefusal,
    refusalCategory: completion.refusalCategory,
    stopReason: completion.stopReason,
    failureMode: completion.failureMode,
    errorKind: completion.errorKind,
    errorDetail: completion.errorDetail,
    turn,
    routerResult,
    replaced,
    reduced: matched?.reduced,
    classifier,
  };
}
