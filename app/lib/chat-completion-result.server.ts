/** What a chat completion returns to its callers (web, Discord, YouTube, the iPhone app). Types only. */
import type { ProposedEdit } from '../../packages/health-core/src/chat-edits';
import type { RoadmapRoundCounts } from '../../packages/health-core/src/run-roadmap';
import type { AnthropicStreamEvent, AnthropicUsage } from './anthropic.server';
import type { RefusalCategory } from '../../packages/health-core/src/models';
import type { SubscriptionProposal } from './subscription-gateway.server';

export type ChatFailureMode = 'api-error' | 'empty-response' | 'refusal';

/** Closed set for the Sentry `errorKind` tag. Derived from the error's shape, never its text. */
export type ChatErrorKind = 'timeout' | 'http_5xx' | 'overloaded_529' | 'parse' | 'other';

export interface ChatCompletionResult {
  content: string;
  usage: AnthropicUsage;
  /** True when the LLM call failed or returned empty and we substituted the fallback message. */
  isFallback: boolean;
  /** True when the model declined: content is a REFUSAL_RESPONSES line. Not a fallback. */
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
  /** Form edits the model proposed via tool_use (additive — empty on normal turns). */
  proposedEdits?: ProposedEdit[];
  /** Set when the turn ran run_roadmap (US-15 AC33): how many stated values it used and rejected. Counts only, never a value. */
  roadmapRun?: RoadmapRoundCounts;
  /** Set when the turn made a second call (a run_roadmap round, or a value asked about for its unit, US-67 AC2). */
  toolRound?: true;
  /** A subscription change the model proposed (US-59); the route turns it into a confirm card or drops it. */
  subscriptionProposal?: SubscriptionProposal;
  /** The model the turn ran on (`opts.model`, else CHAT_MODEL); persistence tags the row with it (US-15 AC78). */
  model?: string;
}

/** What the web chat streams: the model's deltas, and a status line between a tool round's two calls. */
export type ChatStreamEvent = AnthropicStreamEvent | { type: 'status'; text: string };
