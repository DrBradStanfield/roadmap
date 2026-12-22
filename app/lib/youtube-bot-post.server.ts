// Never send viewer text, the answer or Google's body to logs or Sentry.
import * as Sentry from '@sentry/react-router';
import { postReply, type YouTubeThread } from './youtube-bot-api.server';
import { isAccountWide, type Sent } from './youtube-bot-post-result';
import { markPosting, releasePostingMark, unclaimComment, markPosted, persistYouTubeTurn } from './youtube-bot-store.server';
import { transition, type Answer, type Claim } from './youtube-bot-claim';
import type { PipelineOutcome } from './youtube-bot-pipeline.server';

// claim.id is the top-level comment id or a follow-up's reply id.
// claim.rowId is the row claimComment inserted.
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

/** `outcome` is null for an owed answer whose turn was already stored when the model ran. */
export async function postAnswer(
  token: string,
  thread: YouTubeThread,
  claim: { id: string; rowId: number; state: Claim },
  answer: Answer,
  outcome: PipelineOutcome | null,
): Promise<Sent> {
  const claimId = claim.id;
  const followUpCommentId = claimId === thread.topLevelCommentId ? null : claimId;
  // Never post until the posting mark is verified.
  const mark = await markPosting(claimId, claim.rowId, thread.videoId, claim.state.kind);
  if (mark.state === 'lost') return 'skipped';
  if (mark.state === 'failed') {
    // Our mark may have landed. Release it without losing an owed answer.
    const next = transition(claim.state, { type: 'markFailed' });
    await releasePostingMark(claimId, claim.rowId, mark.token, next, thread);
    if (next.kind === 'free') await unclaimComment(claimId, claim.rowId);
    return 'skipped';
  }
  const marked = transition(claim.state, { type: 'mark', answer });
  if (marked.kind !== 'posted') return 'skipped';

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
    if (outcome) await persistYouTubeTurn({ thread, outcome, postedYoutubeId: result.kind === 'posted' ? result.id : null, followUpCommentId });
    if (result.kind === 'posted') return 'posted';
  }

  console.log(JSON.stringify({ evt: 'youtube_bot_post', commentId: claimId, ...result }));
  if (result.kind === 'unknown') {
    const unreadable400 = result.why === 'unreadable' && result.status === 400;
    // An unreadable 400 may hide a refusal of every post.
    // A separate fixed message lets Sentry group and alert on it apart from warnings.
    Sentry.captureMessage(unreadable400 ? 'YouTube bot: post outcome unknown (unreadable 400)' : 'YouTube bot: post outcome unknown', {
      level: unreadable400 ? 'error' : 'warning',
      tags: { feature: 'youtube-bot', subsystem: 'post', why: result.why,
        // Tag unreadable responses with a checked status number only.
        ...(result.why === 'unreadable' && Number.isInteger(result.status) && { status: String(result.status) }) },
      extra: { commentId: claimId },
    });
    // Keep the mark even without an id. Never retry an unknown post.
    // A second unreadable 400 ends this tick's posting.
    return unreadable400 ? 'unknown400' : 'unknown';
  }
  const halt = isAccountWide(result);
  // Owed keeps the answer for a later tick without another model run.
  // Done lets a refused follow-up release its thread.
  const next = transition(marked, { type: 'refused', accountWide: halt });
  await releasePostingMark(claimId, claim.rowId, mark.token, next, thread);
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

/** An unknown counts against both caps, as a post does. */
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
