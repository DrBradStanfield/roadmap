/**
 * US-27 AC6 (issue 2328): answers kept after Google refused the whole account. Each tick posts them first,
 * oldest first, with no model run, under the same posting mark (youtube-bot-post.server.ts). A kept answer
 * posts only within KEPT_ANSWER_MAX_AGE_MS of its claim, and only if the bot may still speak there: the
 * thread still exists and takes replies, a kept follow-up is still listed, every reply is visible (one page)
 * and none is the owner's own, and the video is under its cap. Otherwise it is withdrawn (done) and never
 * posted. A refusal of the whole account on any read or post here halts the tick; any other failure keeps
 * that answer for a later tick and moves on. Logs and Sentry carry comment ids, counts, fixed reasons and
 * Google's status and reason code only: never comment text, an author or the answer.
 */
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

/** Why a kept answer may no longer be posted. */
type Withdrawal = 'expired' | 'video-cap' | 'gone' | 'closed' | 'more-replies' | 'owner-replied' | 'thread-cap';

const EXPIRED = 'YouTube bot: kept answer expired unposted';

/** The kept answers, oldest first. Throws when unreadable. */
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

/** Whether the bot must not speak under this comment now. Throws when Google or the table is unreadable. */
async function withdrawal(token: string, commentId: string, threadId: string): Promise<Withdrawal | null> {
  const state = await readThreadState(token, threadId);
  if (state !== 'open') return state;
  const { replies, more } = await readReplies(token, threadId);
  // Past one page the bot cannot see every reply, so it cannot show the owner has not replied.
  if (more) return 'more-replies';
  const followUp = commentId !== threadId;
  if (followUp && !replies.some((r) => r.id === commentId)) return 'gone';
  const channelIds = replies.filter((r) => r.authorChannelId === CHANNEL_ID).map((r) => r.id);
  const otherIds = replies.filter((r) => r.authorChannelId !== CHANNEL_ID && r.id !== commentId).map((r) => r.id);
  // The bot's replies are the ones it recorded; any other reply on the owner's channel is the owner's own.
  const bots = await postedAmong('posted_youtube_id', channelIds);
  if (channelIds.some((id) => !bots.has(id))) return 'owner-replied';
  if (!followUp) return null;
  // A kept follow-up is the thread's one follow-up; another answered one (listed or not yet) fills the cap.
  const answered = (await postedAmong('youtube_comment_id', otherIds)).size;
  return Math.max(channelIds.length, 1 + answered) >= MAX_CHANNEL_REPLIES_PER_THREAD ? 'thread-cap' : null;
}

/** Which of these ids the bot's posted rows hold in `column`. Throws when unreadable. */
async function postedAmong(column: 'posted_youtube_id' | 'youtube_comment_id', ids: string[]): Promise<Set<string>> {
  if (!supabaseAdmin || ids.length === 0) return new Set();
  const { data, error } = await supabaseAdmin.from('youtube_bot_log').select(column).eq('posted', true).in(column, ids);
  if (error) throw error;
  return new Set((data ?? []).map((r: Record<string, string>) => r[column]));
}

/** Ends a kept answer unposted: done, its text cleared. Only this row, and only while no machine has marked it.
 *  True only when a separate read shows the row withdrawn: another machine may have marked and posted it. */
async function withdraw(r: OwedRow, thread: YouTubeThread, why: Withdrawal): Promise<boolean> {
  const write = releaseOf(transition(claimOf(r), { type: 'withdraw' }), thread, 'KEPT_WITHDRAWN');
  if (!supabaseAdmin || !write || write === 'delete') return false;
  const rows = supabaseAdmin.from('youtube_bot_log');
  const { error } = await rows.update(write).eq('id', r.id).eq('youtube_comment_id', r.youtube_comment_id).eq('posted', false);
  // A separate read, never .update().select(): PostgREST answers [] after a self-mutating WHERE (CLAUDE.md).
  const { data, error: readError } = error ? { data: null, error } : await supabaseAdmin.from('youtube_bot_log').select('id')
    .eq('id', r.id).eq('posted', false).eq('classification', 'KEPT_WITHDRAWN');
  if (readError) Sentry.captureException(readError, { tags: { feature: 'youtube-bot', subsystem: 'kept-withdraw' }, extra: { commentId: r.youtube_comment_id } });
  if (data?.length !== 1) return false;
  console.log(JSON.stringify({ evt: 'youtube_bot_kept_withdrawn', commentId: r.youtube_comment_id, why }));
  await markTurnUnposted(r.youtube_comment_id, thread.topLevelCommentId, why);
  return true;
}

/** The turn stored at the refusal says posted (a kept answer usually posts later, so that path writes nothing);
 *  a withdrawn one is set back to not posted, with why, so the chat tables match YouTube. */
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

/** Posts the kept answers within the daily budget. Returns halted when Google refused the whole account on any
 *  read or post here, so the tick claims no new comment and runs no model. */
export async function postOwed(
  token: string,
  budget: number,
  videoPostCounts: Map<string, number>,
  tally: { posted: number; unknown: number; skipped: number },
  posting: Posting,
): Promise<Posting> {
  if (budget <= 0) return posting;
  const expired: string[] = [];
  // Withdrawals spend no post budget, so read past it, up to a fixed number of rows a tick.
  for (const r of await readOwedClaims(COMMENTS_PER_TICK)) {
    if (posting.kind === 'halted' || tally.posted + tally.unknown >= budget) break;
    const state = claimOf(r);
    if (state.kind !== 'owed' || !r.video_id) continue;
    // A follow-up's id is `<threadId>.<suffix>`: the reply goes under its thread.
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
      continue; // kept for a later tick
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

/** Reports kept answers the cleanup is about to delete unposted (a backstop: postOwed withdraws them first). */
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
