import { randomInt } from 'node:crypto';
import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { safeErrorFields } from './safe-error-fields.server';
import { matchEventRow, answerRow } from './chat-persist.server';
import { generateTitle } from './chat.server';
import { COMMENT_MAX_AGE_DAYS, PLATFORM_YOUTUBE, BOT_PROFILE_ID } from './youtube-bot-config.server';
import type { YouTubeThread } from './youtube-bot-api.server';
import type { PipelineOutcome } from './youtube-bot-pipeline.server';
import { claimOf, releaseOf, type Claim } from './youtube-bot-claim';

// Only the caller that gets a claim id may process the comment. Conflicts return no row.
export async function claimComment(commentId: string): Promise<number | null> {
  if (!supabaseAdmin) return null;
  const { data, error } = await supabaseAdmin
    .from('youtube_bot_log')
    .upsert({ youtube_comment_id: commentId, posted: false }, { onConflict: 'youtube_comment_id', ignoreDuplicates: true })
    .select('id')
    .maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

// Release only this unposted claim for retry. A fresh claim can reuse the comment id.
export async function unclaimComment(commentId: string, claimRowId: number): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin
    .from('youtube_bot_log')
    .delete()
    .eq('id', claimRowId)
    .eq('youtube_comment_id', commentId)
    .eq('posted', false);
  if (error) {
    Sentry.captureException(error, {
      tags: { feature: 'youtube-bot', subsystem: 'unclaim' },
      extra: { commentId },
    });
  }
}

export type FollowUpClaim = Exclude<Claim['kind'], 'free'>;

export const CLAIM_COLUMNS = 'youtube_comment_id, posted, classification, reply_text';

// On a read error, skip the thread this tick.
export async function readFollowUpClaims(ids: string[]): Promise<Map<string, FollowUpClaim>> {
  const out = new Map<string, FollowUpClaim>();
  if (!supabaseAdmin || ids.length === 0) return out;
  const { data, error } = await supabaseAdmin.from('youtube_bot_log').select(CLAIM_COLUMNS).in('youtube_comment_id', ids);
  if (error) throw error;
  for (const r of data ?? []) {
    const kind = claimOf(r).kind;
    if (kind !== 'free') out.set(r.youtube_comment_id, kind);
  }
  return out;
}

// A failed decision write leaves the claim running and holds the thread.
export async function finishClaim(commentId: string, claimRowId: number, classification: string): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin
    .from('youtube_bot_log')
    .update({ classification })
    .eq('id', claimRowId)
    .eq('youtube_comment_id', commentId)
    .eq('posted', false);
  if (error) {
    Sentry.captureException(error, { tags: { feature: 'youtube-bot', subsystem: 'finish-claim' }, extra: { commentId } });
  }
}

/** Only `verified` may post. Leave a `lost` claim alone. `failed` means marking or verification failed.
 *  Pair the microsecond `posted_at` token with the claim id to distinguish reinserted claims. */
export type PostingMark = { state: 'verified' | 'lost' | 'failed'; token: string };

function reportMark(step: string, commentId: string, error: { code?: unknown }): void {
  // Fixed words and a code: never log the error's message or details.
  Sentry.captureMessage('YouTube bot: posting mark write failed', {
    level: 'warning',
    tags: { feature: 'youtube-bot', subsystem: 'mark', step },
    extra: { commentId, code: typeof error.code === 'string' && /^\w{1,32}$/.test(error.code) ? error.code : 'unknown' },
  });
}

/** Shift forward, never back, so an unknown post counts toward today's cap.
 *  Near midnight it can also count toward tomorrow's cap. */
const TOKEN_SPREAD_US = 1e9;

/** Microsecond ISO timestamp: `now` (ms) plus `us` in [0, 10^9). */
export function markToken(now: number, us: number): string {
  return new Date(now + Math.floor(us / 1000)).toISOString().replace('Z', `${String(us % 1000).padStart(3, '0')}Z`);
}

// Set posted before posting, without viewer text. The mark counts toward both caps
// and protects the claim from cleanup and unclaim.
export async function markPosting(commentId: string, claimRowId: number, videoId: string, from: Claim['kind']): Promise<PostingMark> {
  const token = markToken(Date.now(), randomInt(TOKEN_SPREAD_US));
  if (!supabaseAdmin) return { state: 'failed', token };
  const mark = supabaseAdmin
    .from('youtube_bot_log')
    .update({ posted: true, video_id: videoId, posted_at: token })
    .eq('id', claimRowId)
    .eq('youtube_comment_id', commentId)
    .eq('posted', false);
  // A kept answer is marked only while still kept. A withdrawn answer is lost.
  const { error } = await (from === 'owed' ? mark.not('reply_text', 'is', null) : mark);
  if (error) {
    reportMark('mark', commentId, error);
    return { state: 'failed', token };
  }
  // Separate read, never .update().select(): PostgREST returns [] after a self-mutating WHERE.
  const { data, error: readError } = await supabaseAdmin
    .from('youtube_bot_log')
    .select('id')
    .eq('id', claimRowId)
    .eq('youtube_comment_id', commentId)
    .eq('posted', true)
    .eq('posted_at', token);
  if (readError || !Array.isArray(data)) {
    reportMark('verify', commentId, readError ?? {});
    return { state: 'failed', token };
  }
  return { state: data.length === 1 ? 'verified' : 'lost', token };
}

export async function releasePostingMark(commentId: string, claimRowId: number, token: string, to: Claim, thread: YouTubeThread): Promise<void> {
  const write = releaseOf(to, thread);
  if (!supabaseAdmin || !write) return;
  const rows = supabaseAdmin.from('youtube_bot_log');
  const { error } = write === 'delete'
    ? await rows.delete().eq('id', claimRowId).eq('youtube_comment_id', commentId).eq('posted_at', token)
    : await rows.update(write).eq('id', claimRowId).eq('youtube_comment_id', commentId).eq('posted_at', token);
  if (error) reportMark(to.kind, commentId, error);
}

interface MarkPostedParams {
  commentId: string;
  videoId: string;
  userChannel: string;
  userComment: string;
  replyText: string;
  postedYoutubeId: string;
  classification: string;
  routerHandles: string[];
}

// Only after YouTube returns 2xx may the reply and its id be recorded as posted.
export async function markPosted(p: MarkPostedParams): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin
    .from('youtube_bot_log')
    .update({
      posted: true,
      video_id: p.videoId,
      user_channel: p.userChannel,
      user_comment: p.userComment,
      reply_text: p.replyText,
      posted_youtube_id: p.postedYoutubeId,
      classification: p.classification,
      router_handles: p.routerHandles,
      posted_at: new Date().toISOString(),
    })
    .eq('youtube_comment_id', p.commentId);
  if (error) {
    Sentry.captureException(error, {
      tags: { feature: 'youtube-bot', subsystem: 'persist' },
      extra: { commentId: p.commentId },
    });
  }
}

/** Returning zero on a query error would reset the daily cap.
 *  Query errors are captured here. The caps catch in tick() must not re-capture. */
async function countTodayPosts(): Promise<number> {
  if (!supabaseAdmin) throw new Error('supabaseAdmin not configured');
  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);
  const { count, error } = await supabaseAdmin
    .from('youtube_bot_log')
    .select('id', { count: 'exact', head: true })
    .eq('posted', true)
    .gte('posted_at', todayStart.toISOString());
  if (error) {
    Sentry.captureException(error, { tags: { feature: 'youtube-bot' } });
    throw error;
  }
  return count ?? 0;
}

/** Supabase defaults to a limit of 1000 rows per page. */
const VIDEO_COUNT_PAGE = 1000;

/** A lower server limit can shorten any page. Stop only on an empty page. */
async function readPostedRows(): Promise<{ id: number; video_id: string | null }[]> {
  if (!supabaseAdmin) throw new Error('supabaseAdmin not configured');
  const rows: { id: number; video_id: string | null }[] = [];
  let afterId = 0;
  for (;;) {
    const { data, error } = await supabaseAdmin
      .from('youtube_bot_log')
      .select('id, video_id')
      .eq('posted', true)
      .gt('id', afterId)
      .order('id', { ascending: true })
      .limit(VIDEO_COUNT_PAGE);
    if (error) {
      Sentry.captureException(error, { tags: { feature: 'youtube-bot' } });
      throw error;
    }
    if (!data.length) return rows;
    rows.push(...data);
    afterId = data[data.length - 1].id;
  }
}

// An empty map on error would bypass the per-video cap.
async function fetchVideoPostCounts(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const row of await readPostedRows()) {
    if (row.video_id) counts.set(row.video_id, (counts.get(row.video_id) ?? 0) + 1);
  }
  return counts;
}

/** If either cap is unknown, post nothing and retry next tick. */
export async function readPostingCaps(): Promise<{ dailyCount: number; videoPostCounts: Map<string, number> }> {
  const [dailyCount, videoPostCounts] = await Promise.all([
    countTodayPosts(),
    fetchVideoPostCounts(),
  ]);
  return { dailyCount, videoPostCounts };
}

// Keep skipped turns here too. Cleanup deletes unposted claims.
// An analytics failure must never block posting.
export async function persistYouTubeTurn(p: {
  thread: YouTubeThread;
  outcome: PipelineOutcome;
  postedYoutubeId: string | null;
  /** The viewer reply we answered. Keep the thread id as the conversation's external_id. */
  followUpCommentId?: string | null;
}): Promise<void> {
  if (!supabaseAdmin || !BOT_PROFILE_ID) return;

  const { thread, outcome } = p;

  try {
    const { data: existing } = await supabaseAdmin
      .from('chat_conversations')
      .select('id')
      .eq('platform', PLATFORM_YOUTUBE)
      .eq('external_id', thread.topLevelCommentId)
      .maybeSingle();
    let conversationId: string | null = existing?.id ?? null;
    if (!conversationId) {
      const { data: conv, error: convErr, status: convStatus } = await supabaseAdmin
        .from('chat_conversations')
        .insert({
          user_id: BOT_PROFILE_ID,
          title: generateTitle(thread.text),
          platform: PLATFORM_YOUTUBE,
          external_id: thread.topLevelCommentId,
        })
        .select('id')
        .single();
      if (convErr || !conv) {
        Sentry.captureException(new Error('YouTube: failed to create conversation'), {
          tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
          extra: { dbError: safeErrorFields(convErr, convStatus), commentId: thread.topLevelCommentId },
        });
        return;
      }
      conversationId = conv.id;
    }

    const { error: userErr, status: userStatus } = await supabaseAdmin.from('chat_messages').insert({
      conversation_id: conversationId,
      user_id: BOT_PROFILE_ID,
      role: 'user',
      content: thread.text,
    });
    if (userErr) {
      Sentry.captureException(new Error('YouTube: failed to save user message'), {
        tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
        extra: { dbError: safeErrorFields(userErr, userStatus), conversationId },
      });
    }

    let assistantMessageId: string | null = null;
    // Assistant rows can include SKIP_NO_REPLY or a failure line. Never post the failure line.
    if (outcome.completion) {
      assistantMessageId = crypto.randomUUID();
      const { error: asstErr, status: asstStatus } = await supabaseAdmin.from('chat_messages').insert(answerRow({
        id: assistantMessageId,
        conversationId,
        userId: BOT_PROFILE_ID,
        content: outcome.completion.content.trim(),
        completion: outcome.completion,
      }));
      if (asstErr) {
        Sentry.captureException(new Error('YouTube: failed to save assistant message'), {
          tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
          extra: { dbError: safeErrorFields(asstErr, asstStatus), conversationId },
        });
        assistantMessageId = null; // Never link the match event to a failed insert.
      }
    }

    const { error: evtErr, status: evtStatus } = await supabaseAdmin.from('chat_match_events').insert(matchEventRow({
      messageId: assistantMessageId,
      conversationId,
      userId: BOT_PROFILE_ID,
      question: thread.text,
      platform: PLATFORM_YOUTUBE,
      context: {
        videoId: thread.videoId,
        commentId: thread.topLevelCommentId,
        followUpCommentId: p.followUpCommentId ?? null,
        postedYoutubeId: p.postedYoutubeId,
        posted: outcome.posted,
        skipReason: outcome.skipReason ?? null,
      },
      replaced: outcome.replaced,
      reduced: outcome.reduced,
      routerResult: outcome.routerResult,
      classification: outcome.classification ?? 'ERROR',
      isFallback: outcome.isFallback ?? false,
      failureMode: outcome.failureMode,
    }));
    if (evtErr) {
      Sentry.captureException(new Error('YouTube: match-event insert failed'), {
        tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
        extra: { dbError: safeErrorFields(evtErr, evtStatus), conversationId },
      });
    }
  } catch (err) {
    Sentry.captureException(err, {
      tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
      extra: { commentId: thread.topLevelCommentId },
    });
  }
}

/** Keep unposted claims while either scan can revisit the comment. Allow a day for clock skew. */
export const skippedCutoff = () => new Date(Date.now() - (COMMENT_MAX_AGE_DAYS + 1) * 24 * 60 * 60_000).toISOString();

export async function cleanupSkippedRows(): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin.from('youtube_bot_log').delete().eq('posted', false).lt('processed_at', skippedCutoff());
  if (error) {
    Sentry.captureException(error, { tags: { feature: 'youtube-bot', subsystem: 'cleanup' } });
  }
}

export async function fetchRecentPostedThreads(): Promise<{
  threadIds: string[];
  // Bot reply ids in the window distinguish bot replies from the channel owner's own replies.
  botPostedIds: Set<string>;
  threadMeta: Map<string, { videoId: string; originalAuthor: string; originalComment: string }>;
}> {
  const out = { threadIds: [] as string[], botPostedIds: new Set<string>(), threadMeta: new Map() };
  if (!supabaseAdmin) return out;
  const cutoff = new Date(Date.now() - COMMENT_MAX_AGE_DAYS * 24 * 60 * 60_000).toISOString();
  const { data, error } = await supabaseAdmin
    .from('youtube_bot_log')
    .select('youtube_comment_id, posted_youtube_id, video_id, user_channel, user_comment, posted_at')
    .eq('posted', true)
    .gte('posted_at', cutoff)
    .order('posted_at', { ascending: false });
  if (error) {
    Sentry.captureException(error, { tags: { feature: 'youtube-bot', subsystem: 'followups' } });
    return out;
  }
  for (const row of data ?? []) {
    if (row.posted_youtube_id) out.botPostedIds.add(row.posted_youtube_id);
    // Top-level rows carry the thread id; follow-up rows carry `<threadId>.<suffix>`.
    if (!row.youtube_comment_id.includes('.') && !out.threadMeta.has(row.youtube_comment_id)) {
      out.threadIds.push(row.youtube_comment_id);
      out.threadMeta.set(row.youtube_comment_id, {
        videoId: row.video_id,
        originalAuthor: row.user_channel ?? '',
        originalComment: row.user_comment ?? '',
      });
    }
  }
  return out;
}
