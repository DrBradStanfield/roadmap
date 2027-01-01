import type { YouTubeThread } from './youtube-bot-api.server';

export interface Answer { readonly text: string; readonly classification: string; readonly routerHandles: readonly string[] }

// free has no row. running has no decision yet. done records a decision without a post.
export type Claim =
  | { readonly kind: 'free' | 'running' | 'done' }
  // owed follows an account-wide refusal. Retry the kept answer. Never rerun the model.
  // posted means marked for posting. The outcome may be unknown.
  | { readonly kind: 'owed' | 'posted'; readonly answer: Answer };

export type ClaimEvent =
  // Only after verifying this machine's posting mark. An owed answer takes precedence.
  | { type: 'mark'; answer: Answer }
  // If the mark or read-back failed, apply to the state before the mark.
  | { type: 'markFailed' }
  // Only when Google definitely refused the post.
  // accountWide covers quota, rate limits, 401 and 429.
  | { type: 'refused'; accountWide: boolean }
  /** Comment gone, thread closed, owner replied, or video at cap before a kept answer posts. */
  | { type: 'withdraw' };

export function transition(c: Claim, e: ClaimEvent): Claim {
  switch (e.type) {
    case 'mark':
      if (c.kind === 'running') return { kind: 'posted', answer: e.answer };
      if (c.kind === 'owed') return { kind: 'posted', answer: c.answer };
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

export interface ClaimRow {
  posted: boolean;
  classification: string | null;
  reply_text: string | null;
  router_handles?: readonly string[] | null; // read only where an owed answer is posted
}

export function claimOf(r: ClaimRow): Claim {
  const answer = { text: r.reply_text ?? '', classification: r.classification ?? 'ERROR', routerHandles: r.router_handles ?? [] };
  if (r.posted) return { kind: 'posted', answer };
  if (r.reply_text !== null) return { kind: 'owed', answer };
  return { kind: r.classification === null ? 'running' : 'done' };
}

// Null means no write. The done marker is internal and must never be shown.
export function releaseOf(to: Claim, thread: YouTubeThread, marker = 'POST_REFUSED'): 'delete' | (ClaimRow & Record<string, unknown>) | null {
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
