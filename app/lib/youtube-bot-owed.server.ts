// Logs and Sentry may carry only comment ids, counts, fixed reasons and Google's status and reason code.
// Never include comment text, an author or the answer.
import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { readReplies, readThreadState, YouTubeReadError, type YouTubeThread } from './youtube-bot-api.server';
import { CHANNEL_ID, COMMENTS_PER_TICK, KEPT_ANSWER_MAX_AGE_MS, MAX_CHANNEL_REPLIES_PER_THREAD, PER_VIDEO_REPLY_CAP } from './youtube-bot-config.server';
import { claimOf, releaseOf, transition, type ClaimRow } from './youtube-bot-claim';
import { isAccountWide, nextPosting, type Posting } from './youtube-bot-post-result';
import { postAnswer, countSent } from './youtube-bot-post.server';
import { CLAIM_COLUMNS, skippedCutoff } from './youtube-bot-store.server';

type OwedRow = ClaimRow & {
  id: number; youtube_comment_id: string; video_id: string | null; user_channel: string | null;
  user_comment: string | null; processed_at: string;
};

type Withdrawal = 'expired' | 'video-cap' | 'gone' | 'closed' | 'more-replies' | 'owner-replied' | 'thread-cap';

const EXPIRED = 'YouTube bot: kept answer expired unposted';

async function readOwedClaims(limit: number): Promise<OwedRow[]> {
  if (!supabaseAdmin) return [];
  const { data, error } = await supabaseAdmin
    .from('youtube_bot_log')
    .select(`id, video_id, user_channel, user_comment, router_handles, processed_at, ${CLAIM_COLUMNS}`)
    .eq('posted', false)
    .not('reply_text', 'is', null)
    .order('id', { ascending: true })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

async function withdrawal(token: string, commentId: string, threadId: string): Promise<Withdrawal | null> {
  const state = await readThreadState(token, threadId);
  if (state !== 'open') return state;
  const { replies, more } = await readReplies(token, threadId);
  // Past one page the bot cannot tell whether the owner has replied.
  if (more) return 'more-replies';
  const followUp = commentId !== threadId;
  if (followUp && !replies.some((r) => r.id === commentId)) return 'gone';
  const channelIds = replies.filter((r) => r.authorChannelId === CHANNEL_ID).map((r) => r.id);
  const otherIds = replies.filter((r) => r.authorChannelId !== CHANNEL_ID && r.id !== commentId).map((r) => r.id);
  // Any channel reply the bot did not record counts as the owner's own.
  const bots = await postedAmong('posted_youtube_id', channelIds);
  if (channelIds.some((id) => !bots.has(id))) return 'owner-replied';
  if (!followUp) return null;
  // Another answered follow-up fills the cap even if the bot's reply is not yet listed.
  const answered = (await postedAmong('youtube_comment_id', otherIds)).size;
  return Math.max(channelIds.length, 1 + answered) >= MAX_CHANNEL_REPLIES_PER_THREAD ? 'thread-cap' : null;
}

async function postedAmong(column: 'posted_youtube_id' | 'youtube_comment_id', ids: string[]): Promise<Set<string>> {
  if (!supabaseAdmin || ids.length === 0) return new Set();
  const { data, error } = await supabaseAdmin.from('youtube_bot_log').select(column).eq('posted', true).in(column, ids);
  if (error) throw error;
  return new Set((data ?? []).map((r: Record<string, string>) => r[column]));
}

// Another machine may have marked and posted the answer. Confirm withdrawal with a separate read.
async function withdraw(r: OwedRow, thread: YouTubeThread, why: Withdrawal): Promise<boolean> {
  const write = releaseOf(transition(claimOf(r), { type: 'withdraw' }), thread, 'KEPT_WITHDRAWN');
  if (!supabaseAdmin || !write || write === 'delete') return false;
  const rows = supabaseAdmin.from('youtube_bot_log');
  const { error } = await rows.update(write).eq('id', r.id).eq('youtube_comment_id', r.youtube_comment_id).eq('posted', false);
  // Never use .update().select(). PostgREST answers [] after a self-mutating WHERE.
  const { data, error: readError } = error ? { data: null, error } : await supabaseAdmin.from('youtube_bot_log').select('id')
    .eq('id', r.id).eq('posted', false).eq('classification', 'KEPT_WITHDRAWN');
  if (readError) Sentry.captureException(readError, { tags: { feature: 'youtube-bot', subsystem: 'kept-withdraw' }, extra: { commentId: r.youtube_comment_id } });
  if (data?.length !== 1) return false;
  console.log(JSON.stringify({ evt: 'youtube_bot_kept_withdrawn', commentId: r.youtube_comment_id, why }));
  await markTurnUnposted(r.youtube_comment_id, thread.topLevelCommentId, why);
  return true;
}

// The turn stored at refusal says posted until withdrawal.
async function markTurnUnposted(commentId: string, threadId: string, why: Withdrawal): Promise<void> {
  if (!supabaseAdmin) return;
  const rows = supabaseAdmin.from('chat_match_events').select('id, router_context')
    .eq('router_context->>platform', 'youtube').eq('router_context->>commentId', threadId)
    .eq('router_context->>posted', 'true').is('router_context->>postedYoutubeId', null);
  const { data, error } = await (commentId === threadId
    ? rows.is('router_context->>followUpCommentId', null) : rows.eq('router_context->>followUpCommentId', commentId));
  for (const e of error ? [] : data ?? []) {
    const { error: upErr } = await supabaseAdmin.from('chat_match_events')
      .update({ router_context: { ...e.router_context, posted: false, skipReason: `kept answer withdrawn: ${why}` } }).eq('id', e.id);
    if (upErr) Sentry.captureException(upErr, { tags: { feature: 'youtube-bot', subsystem: 'kept-turn' }, extra: { commentId } });
  }
  if (error) Sentry.captureException(error, { tags: { feature: 'youtube-bot', subsystem: 'kept-turn' }, extra: { commentId } });
}

function warnExpired(commentIds: string[]): void {
  if (commentIds.length === 0) return;
  Sentry.captureMessage(EXPIRED, { level: 'warning', tags: { feature: 'youtube-bot', subsystem: 'kept' }, extra: { count: commentIds.length, commentIds } });
}

// When Google refuses the whole account, the tick must claim no new comment and run no model.
export async function postOwed(
  token: string,
  budget: number,
  videoPostCounts: Map<string, number>,
  tally: { posted: number; unknown: number; skipped: number },
  posting: Posting,
): Promise<Posting> {
  if (budget <= 0) return posting;
  const expired: string[] = [];
  for (const r of await readOwedClaims(COMMENTS_PER_TICK)) {
    if (posting.kind === 'halted' || tally.posted + tally.unknown >= budget) break;
    const state = claimOf(r);
    if (state.kind !== 'owed' || !r.video_id) continue;
    // A YouTube follow-up's id is `<threadId>.<suffix>`.
    const thread: YouTubeThread = {
      topLevelCommentId: r.youtube_comment_id.split('.')[0], videoId: r.video_id,
      authorDisplayName: r.user_channel ?? '', authorChannelId: null, text: r.user_comment ?? '', publishedAt: '',
    };
    let why: Withdrawal | null;
    try {
      why = Date.now() - Date.parse(r.processed_at) > KEPT_ANSWER_MAX_AGE_MS ? 'expired'
        : (videoPostCounts.get(r.video_id) ?? 0) >= PER_VIDEO_REPLY_CAP ? 'video-cap'
        : await withdrawal(token, r.youtube_comment_id, thread.topLevelCommentId);
    } catch (err) {
      const refused = err instanceof YouTubeReadError && err.result.kind === 'refused' ? err.result : null;
      Sentry.captureMessage('YouTube bot: kept answer check failed', {
        level: refused && isAccountWide(refused) ? 'error' : 'warning',
        tags: { feature: 'youtube-bot', subsystem: 'kept', ...(refused && { status: String(refused.status), reason: refused.reason }) },
        extra: { commentId: r.youtube_comment_id },
      });
      if (refused && isAccountWide(refused)) posting = nextPosting(posting, 'halt');
      tally.skipped++;
      continue;
    }
    if (why) {
      if (await withdraw(r, thread, why) && why === 'expired') expired.push(r.youtube_comment_id);
      tally.skipped++;
      continue;
    }
    const sent = await postAnswer(token, thread, { id: r.youtube_comment_id, rowId: r.id, state }, state.answer, null);
    countSent(sent, tally, videoPostCounts, r.video_id);
    posting = nextPosting(posting, sent);
  }
  warnExpired(expired);
  return posting;
}

// Report kept answers before cleanup deletes them unposted.
export async function reportExpiredOwed(): Promise<void> {
  if (!supabaseAdmin) return;
  const { data, error } = await supabaseAdmin
    .from('youtube_bot_log')
    .select('youtube_comment_id')
    .eq('posted', false)
    .not('reply_text', 'is', null)
    .lt('processed_at', skippedCutoff());
  if (!error) warnExpired((data ?? []).map((r) => r.youtube_comment_id));
}
