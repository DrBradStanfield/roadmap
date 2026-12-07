/**
 * US-27 AC8: a YouTube reply over 90 words gets one shorten call, on the same model with the same system
 * blocks and conversation, before it can be posted or kept (US-27 AC6). Inside the same handling of the
 * same claimed comment: no second claim, and only a posted reply counts toward the daily cap. If the
 * shortened reply is still over, lost a safety line, or the call failed, nothing is posted and the claim
 * ends as done with the reason. Never cut in code. Only the YouTube pipeline imports this.
 */
import * as Sentry from '@sentry/react-router';
import { addUsage } from './chat.server';
import type { ChatCompletionResult } from './chat-completion-result.server';
import { SHORTEN_INSTRUCTION, shortenEvent, startReplyLength, transition, type ReplyLength } from './youtube-reply-length';

/** The pipeline's own answer call (same model, same system blocks), so the chat model is still called only there (US-15 AC65). */
type Turn = { role: 'user' | 'assistant'; content: string };
type Ask = (messages: Turn[]) => Promise<ChatCompletionResult>;
export type CappedReply = { posted: true; replyText: string; completion: ChatCompletionResult } | { posted: false; replyText: undefined; skipReason: string; completion?: ChatCompletionResult };

/** This tick's length outcomes, by kind or drop reason: counts only, never text. */
const tickCounts = new Map<string, number>();

/** One console line with this tick's counts, then fresh counts. Nothing when no reply was answered. */
export function logTickReplyLength(): void {
  if (tickCounts.size === 0) return;
  console.log(`YouTube bot: reply length this tick ${JSON.stringify(Object.fromEntries(tickCounts))}`);
  tickCounts.clear();
}

function count(state: ReplyLength): void {
  const key = state.kind === 'dropped' ? state.reason : state.kind;
  tickCounts.set(key, (tickCounts.get(key) ?? 0) + 1);
}

/**
 * The reply to post, or why none posts. A shortened reply carries the second call's text and both calls'
 * usage, so the stored row is what posted and what it cost.
 */
export async function capYouTubeReply(
  threadId: string, replyText: string, completion: ChatCompletionResult, messages: Turn[], ask: Ask,
): Promise<CappedReply> {
  let state = startReplyLength(replyText);
  let second: ChatCompletionResult | null = null;
  if (state.kind === 'shortening') {
    try {
      second = await ask([...messages, { role: 'assistant', content: replyText }, { role: 'user', content: SHORTEN_INSTRUCTION }]);
    } catch { /* a thrown call is a failed shorten */ }
    state = transition(state, shortenEvent(second && !second.isFallback && !second.isRefusal ? second.content : null));
    if (state.kind === 'shortened') {
      count(state);
      return { posted: true, replyText: state.text, completion: { ...second!, content: state.text, usage: addUsage(completion.usage, second!.usage) } };
    }
  }
  count(state);
  if (state.kind === 'dropped') {
    // One warning per dropped reply: our thread id, the reason and the two counts, never any text.
    Sentry.captureMessage('YouTube bot: reply dropped at the 90-word check', {
      level: 'warning', tags: { feature: 'youtube-bot', subsystem: 'reply-length', platform: 'youtube' },
      extra: { threadId, reason: state.reason, firstWords: state.longWords, shortenedWords: 'words' in state ? state.words : null },
    });
    // The stored row keeps the first reply and both calls' tokens.
    return { posted: false, replyText: undefined, skipReason: state.reason, ...(second && { completion: { ...completion, usage: addUsage(completion.usage, second.usage) } }) };
  }
  return { posted: true, replyText, completion };
}
