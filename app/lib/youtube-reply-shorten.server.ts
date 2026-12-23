// Never cut in code or post a shortened reply that lost a safety line.
// No second claim. Only a posted reply counts toward the daily cap.
import * as Sentry from '@sentry/react-router';
import { addUsage } from './chat.server';
import type { ChatCompletionResult } from './chat-completion-result.server';
import { SHORTEN_INSTRUCTION, shortenEvent, startReplyLength, transition, type ReplyLength } from './youtube-reply-length';

// Use the pipeline's own answer call with the same model and system blocks.
type Turn = { role: 'user' | 'assistant'; content: string };
type Ask = (messages: Turn[]) => Promise<ChatCompletionResult>;
export type CappedReply = { posted: true; replyText: string; completion: ChatCompletionResult } | { posted: false; replyText: undefined; skipReason: string; completion?: ChatCompletionResult };

// Counts only, never text.
const tickCounts = new Map<string, number>();

export function logTickReplyLength(): void {
  if (tickCounts.size === 0) return;
  console.log(`YouTube bot: reply length this tick ${JSON.stringify(Object.fromEntries(tickCounts))}`);
  tickCounts.clear();
}

function count(state: ReplyLength): void {
  const key = state.kind === 'dropped' ? state.reason : state.kind;
  tickCounts.set(key, (tickCounts.get(key) ?? 0) + 1);
}

// A shortened reply returns the second call's text and both calls' usage for the stored row.
export async function capYouTubeReply(
  threadId: string, replyText: string, completion: ChatCompletionResult, messages: Turn[], ask: Ask,
): Promise<CappedReply> {
  let state = startReplyLength(replyText);
  let second: ChatCompletionResult | null = null;
  if (state.kind === 'shortening') {
    try {
      second = await ask([...messages, { role: 'assistant', content: replyText }, { role: 'user', content: SHORTEN_INSTRUCTION }]);
    } catch {  }
    state = transition(state, shortenEvent(second && !second.isFallback && !second.isRefusal ? second.content : null));
    if (state.kind === 'shortened') {
      count(state);
      return { posted: true, replyText: state.text, completion: { ...second!, content: state.text, usage: addUsage(completion.usage, second!.usage) } };
    }
  }
  count(state);
  if (state.kind === 'dropped') {
    // Log only our thread id, the reason and the two counts, never any text.
    Sentry.captureMessage('YouTube bot: reply dropped at the 90-word check', {
      level: 'warning', tags: { feature: 'youtube-bot', subsystem: 'reply-length', platform: 'youtube' },
      extra: { threadId, reason: state.reason, firstWords: state.longWords, shortenedWords: 'words' in state ? state.words : null },
    });
    return { posted: false, replyText: undefined, skipReason: state.reason, ...(second && { completion: { ...completion, usage: addUsage(completion.usage, second.usage) } }) };
  }
  return { posted: true, replyText, completion };
}
