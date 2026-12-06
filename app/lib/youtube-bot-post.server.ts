/**
 * YouTube comment auto-replier: post one claimed reply, top-level or follow-up
 * (US-27 AC5). Mark, then post, then record:
 *   1. markPosting sets posted=true with a token before the post. If the mark
 *      is not verified, nothing is posted.
 *   2. postReply's answer is classified (youtube-bot-post-result.ts):
 *      posted: the reply and its id are stored, as before.
 *      unknown: the row stays posted=true with no id, so it counts toward both
 *        caps, cleanup and unclaim keep it, and it is never posted again. The
 *        turn is stored as a success's is, with no posted id.
 *        A second unreadable 400 in one tick ends the tick's posting (nextPosting).
 *      refused: the mark is released by its row and token (youtube-bot-claim.ts):
 *        an account-wide refusal (401, 429, a quota or rate-limit reason) keeps the
 *        answer owed on the row, and this tick posts nothing more; a later tick posts
 *        that answer with no model run (issue 2328). Any other refusal ends the claim.
 * Logs and Sentry carry the result class, Google's reason code and the comment
 * id only: never viewer text, the answer or Google's body.
 */
import * as Sentry from '@sentry/react-router';
import { postReply, type YouTubeThread } from './youtube-bot-api.server';
import { isAccountWide, nextPosting, type Posting, type Sent } from './youtube-bot-post-result';
import { markPosting, releasePostingMark, unclaimComment, markPosted, persistYouTubeTurn, readOwedClaims } from './youtube-bot-store.server';
import { PER_VIDEO_REPLY_CAP } from './youtube-bot-config.server';
import { claimOf, transition, type Answer, type Claim } from './youtube-bot-claim';
import type { PipelineOutcome } from './youtube-bot-pipeline.server';

/** Posts `replyText` under `thread` for the comment just claimed and run: `claim.id` is the thread id or a
 *  follow-up's reply id, `claim.rowId` the claim row claimComment inserted. */
export function postClaimed(
  token: string,
  thread: YouTubeThread,
  claim: { id: string; rowId: number },
  replyText: string,
  outcome: PipelineOutcome,
): Promise<Sent> {
  const answer = { text: replyText, classification: outcome.classification ?? 'ERROR', routerHandles: outcome.routerHandles ?? [] };
  return postAnswer(token, thread, { ...claim, state: { kind: 'running' } }, answer, outcome);
}

/** Posts the answers an account-wide refusal left owed (issue 2328), oldest first, before any new model run,
 *  within the daily budget and the per-video cap; one over its video's cap stays owed until cleanup. */
export async function postOwed(
  token: string,
  budget: number,
  videoPostCounts: Map<string, number>,
  tally: { posted: number; unknown: number; skipped: number },
  posting: Posting,
): Promise<Posting> {
  if (budget <= 0) return posting;
  for (const r of await readOwedClaims(budget)) {
    const state = claimOf(r);
    if (posting.kind === 'halted' || tally.posted + tally.unknown >= budget) break;
    if (state.kind !== 'owed' || !r.video_id || (videoPostCounts.get(r.video_id) ?? 0) >= PER_VIDEO_REPLY_CAP) continue;
    // A follow-up's id is `<threadId>.<suffix>`: the reply goes under its thread.
    const thread: YouTubeThread = {
      topLevelCommentId: r.youtube_comment_id.split('.')[0], videoId: r.video_id,
      authorDisplayName: r.user_channel ?? '', authorChannelId: null, text: r.user_comment ?? '', publishedAt: '',
    };
    const sent = await postAnswer(token, thread, { id: r.youtube_comment_id, rowId: r.id, state }, state.answer, null);
    countSent(sent, tally, videoPostCounts, r.video_id);
    posting = nextPosting(posting, sent);
  }
  return posting;
}

/** `claim.state` is running (a fresh claim) or owed (a kept answer). `outcome` is null for a kept answer:
 *  its turn was stored when the model ran. */
async function postAnswer(
  token: string,
  thread: YouTubeThread,
  claim: { id: string; rowId: number; state: Claim },
  answer: Answer,
  outcome: PipelineOutcome | null,
): Promise<Sent> {
  const claimId = claim.id;
  const followUpCommentId = claimId === thread.topLevelCommentId ? null : claimId;
  const mark = await markPosting(claimId, claim.rowId, thread.videoId);
  if (mark.state === 'lost') return 'skipped';
  if (mark.state === 'failed') {
    // Our mark may have landed; take it back. A fresh claim is then freed for a later tick; an owed one keeps its answer.
    const next = transition(claim.state, { type: 'markFailed' });
    await releasePostingMark(claimId, claim.rowId, mark.token, next, thread);
    if (next.kind === 'free') await unclaimComment(claimId, claim.rowId);
    return 'skipped';
  }
  const marked = transition(claim.state, { type: 'mark', answer });
  if (marked.kind !== 'posted') return 'skipped'; // unreachable: a running or owed claim always marks

  const result = await postReply(token, thread.topLevelCommentId, marked.answer.text);
  if (result.kind !== 'refused') {
    if (result.kind === 'posted') await markPosted({
      commentId: claimId,
      videoId: thread.videoId,
      userChannel: thread.authorDisplayName,
      userComment: thread.text,
      replyText: marked.answer.text,
      postedYoutubeId: result.id,
      classification: marked.answer.classification,
      routerHandles: [...marked.answer.routerHandles],
    });
    // Durable, queryable copy in the shared chat tables (training + audit); an unknown post's has no id (C15 R2).
    if (outcome) await persistYouTubeTurn({ thread, outcome, postedYoutubeId: result.kind === 'posted' ? result.id : null, followUpCommentId });
    if (result.kind === 'posted') return 'posted';
  }

  console.log(JSON.stringify({ evt: 'youtube_bot_post', commentId: claimId, ...result }));
  if (result.kind === 'unknown') {
    // An unreadable 400 may hide a refusal of every post, so it alerts (C15 b).
    const unreadable400 = result.why === 'unreadable' && result.status === 400;
    // Its own fixed message, so Sentry groups it apart from the warning-level unknowns and alerts on it (N1).
    Sentry.captureMessage(unreadable400 ? 'YouTube bot: post outcome unknown (unreadable 400)' : 'YouTube bot: post outcome unknown', {
      level: unreadable400 ? 'error' : 'warning',
      // The status tells an unreadable 2xx from an unreadable 400 (N2); a shape-checked number only.
      tags: { feature: 'youtube-bot', subsystem: 'post', why: result.why,
        ...(result.why === 'unreadable' && Number.isInteger(result.status) && { status: String(result.status) }) },
      extra: { commentId: claimId },
    });
    return unreadable400 ? 'unknown400' : 'unknown';
  }
  const halt = isAccountWide(result);
  // Owed keeps the answer for a later tick; done (an internal marker) means a refused follow-up does not hold its thread (US-15 AC68).
  const next = transition(marked, { type: 'refused', accountWide: halt });
  await releasePostingMark(claimId, claim.rowId, mark.token, next, thread);
  // The model ran once on this comment, so its turn is stored now, with no posted id, and never again (issue 2328).
  if (next.kind === 'owed' && outcome) await persistYouTubeTurn({ thread, outcome, postedYoutubeId: null, followUpCommentId });
  if (result.reason !== 'notReplyable') {
    Sentry.captureMessage('YouTube bot: post refused', {
      level: halt ? 'error' : 'warning',
      tags: { feature: 'youtube-bot', subsystem: 'post', status: String(result.status), reason: result.reason },
      extra: { commentId: claimId },
    });
  }
  return halt ? 'halt' : 'skipped';
}

/** Counts one answer; an unknown counts against both caps, as a post does. */
export function countSent(
  sent: Sent,
  tally: { posted: number; unknown: number; skipped: number },
  videoPostCounts: Map<string, number>,
  videoId: string,
): void {
  if (sent === 'posted' || sent === 'unknown' || sent === 'unknown400') {
    tally[sent === 'posted' ? 'posted' : 'unknown']++;
    videoPostCounts.set(videoId, (videoPostCounts.get(videoId) ?? 0) + 1);
  } else {
    tally.skipped++;
  }
}
