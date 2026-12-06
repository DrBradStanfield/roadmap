/**
 * US-27 AC5, US-15 AC68 (issue 2328): a youtube_bot_log claim row's state, one named value.
 *
 * - free: no row; a later tick may claim the comment afresh;
 * - running: claimed, no decision yet (a machine may be running the model on it now);
 * - done: ended without a post, its decision recorded;
 * - owed: Google refused the whole account (quota, rate limit, 401, 429) when the answer was posted. The answer
 *   is kept on the row and a later tick posts it as it is: the model never runs on that comment again;
 * - posted: marked posting: posted, or its outcome unknown.
 *
 * No schema change: posted=true is posted; posted=false with a reply_text is owed; with only a classification,
 * done; with neither, running. Changed only through the pure `transition`; the bot writes what `releaseOf` says.
 */
import type { YouTubeThread } from './youtube-bot-api.server';

/** What the bot posts for a comment, and what the success write stores beside it. */
export interface Answer { readonly text: string; readonly classification: string; readonly routerHandles: readonly string[] }

export type Claim =
  | { readonly kind: 'free' | 'running' | 'done' }
  | { readonly kind: 'owed' | 'posted'; readonly answer: Answer };

export type ClaimEvent =
  /** This machine's posting mark verified; `answer` is the model's, posted unless the claim already owes one. */
  | { type: 'mark'; answer: Answer }
  /** The mark or its read-back failed: applied to the state before the mark. */
  | { type: 'markFailed' }
  /** Google definitely refused the post. */
  | { type: 'refused'; accountWide: boolean }
  /** Before a kept answer posts, the bot may no longer speak there (US-27 AC6): the comment is gone, the thread
   *  closed, the owner replied, or the video is at its cap. */
  | { type: 'withdraw' };

export function transition(c: Claim, e: ClaimEvent): Claim {
  switch (e.type) {
    case 'mark':
      if (c.kind === 'running') return { kind: 'posted', answer: e.answer };
      if (c.kind === 'owed') return { kind: 'posted', answer: c.answer }; // the kept answer, never a new one
      return c;
    case 'markFailed':
      return c.kind === 'running' ? { kind: 'free' } : c;
    case 'refused':
      if (c.kind !== 'posted') return c;
      return e.accountWide ? { kind: 'owed', answer: c.answer } : { kind: 'done' };
    case 'withdraw':
      return c.kind === 'owed' ? { kind: 'done' } : c;
  }
}

/** The columns that say which state a row is in. */
export interface ClaimRow {
  posted: boolean;
  classification: string | null;
  reply_text: string | null;
  router_handles?: string[] | null; // read only where an owed answer is posted
}

export function claimOf(r: ClaimRow): Claim {
  const answer = { text: r.reply_text ?? '', classification: r.classification ?? 'ERROR', routerHandles: r.router_handles ?? [] };
  if (r.posted) return { kind: 'posted', answer };
  if (r.reply_text !== null) return { kind: 'owed', answer };
  return { kind: r.classification === null ? 'running' : 'done' };
}

/** The write that leaves a row in state `to`: a delete for free, null when nothing is written. An owed row keeps
 *  what the success write would store, so a later tick can post it. A done row records `marker`, an internal
 *  marker never shown. */
export function releaseOf(to: Claim, thread: YouTubeThread, marker = 'POST_REFUSED'): 'delete' | Record<string, unknown> | null {
  const unmarked = { posted: false, posted_at: null };
  switch (to.kind) {
    case 'free': return 'delete';
    case 'done': return { ...unmarked, video_id: null, user_channel: null, user_comment: null, reply_text: null, router_handles: null, classification: marker };
    case 'owed': return {
      ...unmarked, video_id: thread.videoId, user_channel: thread.authorDisplayName, user_comment: thread.text,
      reply_text: to.answer.text, classification: to.answer.classification, router_handles: to.answer.routerHandles,
    };
    default: return null;
  }
}
