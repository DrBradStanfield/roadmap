import type { ProposedEdit } from '../../packages/health-core/src/chat-edits';
import type { AnthropicStreamEvent, AnthropicUsage } from './anthropic.server';
import type { RefusalCategory } from '../../packages/health-core/src/models';
import type { SubscriptionProposal } from './subscription-gateway.server';

export type ChatFailureMode = 'api-error' | 'empty-response' | 'refusal';

// Derive the Sentry tag from the error's shape, never its text.
export type ChatErrorKind = 'timeout' | 'http_5xx' | 'overloaded_529' | 'parse' | 'other';

export interface ChatCompletionResult {
  content: string;
  usage: AnthropicUsage;
  // The LLM call failed or returned empty and we substituted the fallback message.
  isFallback: boolean;
  // The model declined. A refusal is not a fallback.
  isRefusal?: boolean;
  refusalCategory?: RefusalCategory;
  /** The API's stop_reason; absent when the call failed. */
  stopReason?: string;
  /** Set on a fallback, and 'refusal' on a refusal. */
  failureMode?: ChatFailureMode;
  /** Error detail for the conversation failure record; never sent to Sentry. */
  errorDetail?: string;
  /** Sentry grouping key for api-error fallbacks; the only error-derived value that leaves the process. */
  errorKind?: ChatErrorKind;
  proposedEdits?: ProposedEdit[];
  // Set when the turn made a second call.
  toolRound?: true;
  subscriptionProposal?: SubscriptionProposal;
  model?: string;
}

export type ChatStreamEvent = AnthropicStreamEvent | { type: 'status'; text: string };
