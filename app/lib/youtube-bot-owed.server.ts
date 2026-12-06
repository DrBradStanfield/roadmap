/**
 * US-27 AC6 (issue 2328): answers kept after Google refused the whole account. Each tick posts them first,
 * oldest first, with no model run, under the same posting mark (youtube-bot-post.server.ts). Before each one
 * posts, the bot checks it may still speak there: the comment and its thread still exist and take replies,
 * the owner has not replied in the thread meanwhile, and the video is under its cap. If not, the kept answer
 * is withdrawn (done) and never posted. A kept answer is at most 8 days old when it posts: the cleanup deletes
 * unposted claims after that, and this module reports each such deletion. Logs and Sentry carry comment ids,
 * counts and fixed reasons only: never comment text, an author or the answer.
 */
import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { listReplies, readThreadState, type YouTubeThread } from './youtube-bot-api.server';
import { CHANNEL_ID, PER_VIDEO_REPLY_CAP } from './youtube-bot-config.server';
import { claimOf, releaseOf, transition, type ClaimRow } from './youtube-bot-claim';
import { nextPosting, type Posting } from './youtube-bot-post-result';
import { postAnswer, countSent } from './youtube-bot-post.server';
import { CLAIM_COLUMNS, skippedCutoff } from './youtube-bot-store.server';

type OwedRow = ClaimRow & {
  id: number; youtube_comment_id: string; video_id: string | null; user_channel: string | null; user_comment: string | null;
};

/** Why a kept answer may no longer be posted. */
type Withdrawal = 'video-cap' | 'gone' | 'closed' | 'owner-replied';

/** The kept answers, oldest first. Throws when unreadable. */
async function readOwedClaims(limit: number): Promise<OwedRow[]> {
  if (!supabaseAdmin) return [];
  const { data, error } = await supabaseAdmin
    .from('youtube_bot_log')
    .select(`id, video_id, user_channel, user_comment, router_handles, ${CLAIM_COLUMNS}`)
    .eq('posted', false)
    .not('reply_text', 'is', null)
    .order('id', { ascending: true })
    .limit(limit);
  if (error) throw error;
  return data ?? [];
}

/** Whether the bot must not speak under this comment now. Throws when Google or the table is unreadable, so the
 *  answer stays kept for a later tick. */
async function withdrawal(token: string, commentId: string, threadId: string): Promise<Withdrawal | null> {
  const state = await readThreadState(token, threadId);
  if (state !== 'open') return state;
  const replies = await listReplies(token, threadId);
  if (commentId !== threadId && !replies.some((r) => r.id === commentId)) return 'gone';
  const ownerIds = replies.filter((r) => r.authorChannelId === CHANNEL_ID).map((r) => r.id);
  if (ownerIds.length === 0 || !supabaseAdmin) return null;
  // The owner's replies the bot did not post are the owner's own.
  const { data, error } = await supabaseAdmin.from('youtube_bot_log').select('posted_youtube_id').in('posted_youtube_id', ownerIds);
  if (error) throw error;
  const bots = new Set((data ?? []).map((r) => r.posted_youtube_id));
  return ownerIds.some((id) => !bots.has(id)) ? 'owner-replied' : null;
}

/** Ends a kept answer unposted: done, its text cleared. Only this row, and only while no machine has marked it. */
async function withdraw(r: OwedRow, thread: YouTubeThread, why: Withdrawal): Promise<void> {
  console.log(JSON.stringify({ evt: 'youtube_bot_kept_withdrawn', commentId: r.youtube_comment_id, why }));
  const write = releaseOf(transition(claimOf(r), { type: 'withdraw' }), thread, 'KEPT_WITHDRAWN');
  if (!supabaseAdmin || !write || write === 'delete') return;
  const { error } = await supabaseAdmin.from('youtube_bot_log').update(write)
    .eq('id', r.id).eq('youtube_comment_id', r.youtube_comment_id).eq('posted', false);
  if (error) Sentry.captureException(error, { tags: { feature: 'youtube-bot', subsystem: 'kept-withdraw' }, extra: { commentId: r.youtube_comment_id } });
}

/** Posts the kept answers within the daily budget; a refusal of the whole account again halts the tick. */
export async function postOwed(
  token: string,
  budget: number,
  videoPostCounts: Map<string, number>,
  tally: { posted: number; unknown: number; skipped: number },
  posting: Posting,
): Promise<Posting> {
  if (budget <= 0) return posting;
  for (const r of await readOwedClaims(budget)) {
    if (posting.kind === 'halted' || tally.posted + tally.unknown >= budget) break;
    const state = claimOf(r);
    if (state.kind !== 'owed' || !r.video_id) continue;
    // A follow-up's id is `<threadId>.<suffix>`: the reply goes under its thread.
    const thread: YouTubeThread = {
      topLevelCommentId: r.youtube_comment_id.split('.')[0], videoId: r.video_id,
      authorDisplayName: r.user_channel ?? '', authorChannelId: null, text: r.user_comment ?? '', publishedAt: '',
    };
    const why = (videoPostCounts.get(r.video_id) ?? 0) >= PER_VIDEO_REPLY_CAP
      ? 'video-cap'
      : await withdrawal(token, r.youtube_comment_id, thread.topLevelCommentId);
    if (why) {
      await withdraw(r, thread, why);
      tally.skipped++;
      continue;
    }
    const sent = await postAnswer(token, thread, { id: r.youtube_comment_id, rowId: r.id, state }, state.answer, null);
    countSent(sent, tally, videoPostCounts, r.video_id);
    posting = nextPosting(posting, sent);
  }
  return posting;
}

/** Reports kept answers the cleanup is about to delete unposted: a fixed message, the count and our comment ids. */
export async function reportExpiredOwed(): Promise<void> {
  if (!supabaseAdmin) return;
  const { data, error } = await supabaseAdmin
    .from('youtube_bot_log')
    .select('youtube_comment_id')
    .eq('posted', false)
    .not('reply_text', 'is', null)
    .lt('processed_at', skippedCutoff());
  if (error || !data?.length) return;
  Sentry.captureMessage('YouTube bot: kept answer expired unposted', {
    level: 'warning',
    tags: { feature: 'youtube-bot', subsystem: 'cleanup' },
    extra: { count: data.length, commentIds: data.map((r) => r.youtube_comment_id) },
  });
}
