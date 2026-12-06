/**
 * US-27 AC8: a YouTube reply over 90 words gets one shorten call, on the same model with the same system
 * blocks and conversation, before it can be posted or kept (US-27 AC6). Inside the same handling of the
 * same claimed comment: no second claim, and only a posted reply counts toward the daily cap. If the
 * shortened reply is still over, lost a safety line, or the call failed, nothing is posted and the claim
 * ends as done with the reason. Never cut in code. Only the YouTube pipeline imports this.
 */
import * as Sentry from '@sentry/react-router';
import { getChatCompletion } from './chat.server';
import type { ChatCompletionResult } from './chat-completion-result.server';
import { YOUTUBE_MODEL } from '../../packages/health-core/src/models';
import { SHORTEN_INSTRUCTION, transition, type ReplyLength } from './youtube-reply-length';

type SystemBlocks = Parameters<typeof getChatCompletion>[0];
type Messages = Parameters<typeof getChatCompletion>[1];

/** This tick's length outcomes, by kind or drop reason: counts only, never text. */
const tickCounts = new Map<string, number>();

/** One console line with this tick's counts, then fresh counts. Nothing when no reply was answered. */
export function logTickReplyLength(): void {
  if (tickCounts.size === 0) return;
  console.log(`YouTube bot: reply length this tick ${JSON.stringify(Object.fromEntries(tickCounts))}`);
  tickCounts.clear();
}

/**
 * The reply to post (the first, or its shortened form, with the completion that wrote it) or the drop
 * reason. A failed or refused shorten call, an empty one or SKIP_NO_REPLY is a failed shorten.
 */
export async function capYouTubeReply(
  threadId: string, replyText: string, completion: ChatCompletionResult, systemBlocks: SystemBlocks, messages: Messages,
): Promise<{ replyText: string; completion: ChatCompletionResult } | { skipReason: string }> {
  let state: ReplyLength = transition({ kind: 'idle' }, { type: 'answer', text: replyText });
  let second: ChatCompletionResult | null = null;
  if (state.kind === 'shortening') {
    try {
      second = await getChatCompletion(systemBlocks, [...messages, { role: 'assistant', content: replyText }, { role: 'user', content: SHORTEN_INSTRUCTION }],
        false, undefined, { purpose: 'YOUTUBE', model: YOUTUBE_MODEL });
      const text = second.content.trim();
      const failed = second.isFallback || second.isRefusal || !text || text === 'SKIP_NO_REPLY';
      state = transition(state, failed ? { type: 'shorten-failed' } : { type: 'shortened', text });
    } catch {
      state = transition(state, { type: 'shorten-failed' });
    }
  }
  const key = state.kind === 'dropped' ? state.reason : state.kind;
  tickCounts.set(key, (tickCounts.get(key) ?? 0) + 1);
  if (state.kind === 'within') return { replyText, completion };
  if (state.kind === 'shortened') return { replyText: state.text, completion: second! };
  if (state.kind === 'dropped') {
    // One warning per dropped reply: our thread id, the reason and the two counts, never any text.
    Sentry.captureMessage('YouTube bot: reply dropped, over the word cap', {
      level: 'warning', tags: { feature: 'youtube-bot', subsystem: 'reply-length', platform: 'youtube' },
      extra: { threadId, reason: state.reason, firstWords: state.longWords, shortenedWords: state.words ?? null },
    });
    return { skipReason: state.reason };
  }
  throw new Error(`reply length ended in ${state.kind}`);
}
