// `refused` means nothing was posted. `unknown` may have landed.
// Google can commit after we give up. Without an idempotency key a retry risks a second public reply.
export type PostResult =
  | { kind: 'posted'; id: string }
  | { kind: 'refused'; status: number; reason: string }
  | { kind: 'unknown'; why: 'timeout' | 'network' | '5xx' | 'processingFailure' }
  | { kind: 'unknown'; why: 'unreadable'; status: number };

// YouTube sends this 400 when the thread cannot take replies.
const NOT_REPLYABLE = 'Not all comments can be replied to';

// Shape-check Google's reason so no body text leaves here.
function googleReason(body: string): string {
  if (body.includes(NOT_REPLYABLE)) return 'notReplyable';
  try {
    const reason = (JSON.parse(body) as { error?: { errors?: Array<{ reason?: unknown }> } }).error?.errors?.[0]?.reason;
    return typeof reason === 'string' && /^[\w-]{1,40}$/.test(reason) ? reason : 'unparsed';
  } catch {
    return 'unparsed';
  }
}

export function classifyPost(answer: { status: number; body: string } | { error: unknown }): PostResult {
  if ('error' in answer) {
    return { kind: 'unknown', why: (answer.error as { name?: unknown })?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
  const { status, body } = answer;
  if (status >= 200 && status < 300) {
    try {
      const id = (JSON.parse(body) as { id?: unknown }).id;
      if (typeof id === 'string' && id) return { kind: 'posted', id };
    } catch {}
    return { kind: 'unknown', why: 'unreadable', status };
  }
  if (status < 400 || status >= 500) return { kind: 'unknown', why: '5xx' };
  const reason = googleReason(body);
  // Google says processingFailure is often transient. A 400 without a reason may hide one.
  if (reason === 'processingFailure') return { kind: 'unknown', why: 'processingFailure' };
  if (reason === 'unparsed' && status === 400) return { kind: 'unknown', why: 'unreadable', status };
  return { kind: 'refused', status, reason };
}

const ACCOUNT_WIDE_REASONS = new Set(['quotaExceeded', 'rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded']);

export function isAccountWide(r: PostResult): boolean {
  return r.kind === 'refused' && (r.status === 401 || r.status === 429 || ACCOUNT_WIDE_REASONS.has(r.reason));
}

// `unknown400` is an unreadable 400 counted as unknown. `halt` is an account-wide refusal.
export type Sent = 'posted' | 'unknown' | 'unknown400' | 'skipped' | 'halt';

// A second unreadable 400 may mean Google is rejecting every post.
export type Posting =
  | { readonly kind: 'open'; readonly unreadable400s: number }
  | { readonly kind: 'halted'; readonly reason: 'accountWide' | 'unreadable400' };

// Every tick starts from this object. An edit in place would leak into the next.
export const OPEN_POSTING: Posting = Object.freeze({ kind: 'open', unreadable400s: 0 });

export function nextPosting(p: Posting, sent: Sent): Posting {
  if (p.kind === 'halted') return p;
  if (sent === 'halt') return { kind: 'halted', reason: 'accountWide' };
  if (sent !== 'unknown400') return p;
  return p.unreadable400s >= 1 ? { kind: 'halted', reason: 'unreadable400' } : { kind: 'open', unreadable400s: p.unreadable400s + 1 };
}
