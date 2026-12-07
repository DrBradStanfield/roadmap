/**
 * US-27 AC5, US-15 AC68 (issue 2328): a claim row's state, its transitions, and how it is stored on the
 * existing columns. Pure: no table, no Google.
 */
import { describe, expect, it } from 'vitest';
import { claimOf, releaseOf, transition, type Answer, type Claim, type ClaimEvent } from './youtube-bot-claim';

const A: Answer = { text: 'kept answer', classification: 'QUESTION', routerHandles: ['h1'] };
const B: Answer = { text: 'a fresh answer', classification: 'ROUTE', routerHandles: [] };

describe('US-27 AC5 / US-15 AC68: the claim transition table', () => {
  const rows: Array<[Claim, ClaimEvent, Claim]> = [
    // A verified mark: a fresh claim posts the model's answer; an owed one posts its kept answer, never a new one.
    [{ kind: 'running' }, { type: 'mark', answer: B }, { kind: 'posted', answer: B }],
    [{ kind: 'owed', answer: A }, { type: 'mark', answer: B }, { kind: 'posted', answer: A }],
    // A failed mark: a fresh claim is freed for a later tick; an owed one keeps its answer.
    [{ kind: 'running' }, { type: 'markFailed' }, { kind: 'free' }],
    [{ kind: 'owed', answer: A }, { type: 'markFailed' }, { kind: 'owed', answer: A }],
    // A definite refusal: account-wide keeps the answer owed; any other ends the claim.
    [{ kind: 'posted', answer: A }, { type: 'refused', accountWide: true }, { kind: 'owed', answer: A }],
    [{ kind: 'posted', answer: A }, { type: 'refused', accountWide: false }, { kind: 'done' }],
    // The bot may no longer speak there: a kept answer is withdrawn, never posted.
    [{ kind: 'owed', answer: A }, { type: 'withdraw' }, { kind: 'done' }],
    [{ kind: 'running' }, { type: 'withdraw' }, { kind: 'running' }],
    [{ kind: 'posted', answer: A }, { type: 'withdraw' }, { kind: 'posted', answer: A }],
    // Events that do not apply leave the state alone.
    [{ kind: 'done' }, { type: 'mark', answer: B }, { kind: 'done' }],
    [{ kind: 'free' }, { type: 'mark', answer: B }, { kind: 'free' }],
    [{ kind: 'posted', answer: A }, { type: 'mark', answer: B }, { kind: 'posted', answer: A }],
    [{ kind: 'done' }, { type: 'markFailed' }, { kind: 'done' }],
    [{ kind: 'posted', answer: A }, { type: 'markFailed' }, { kind: 'posted', answer: A }],
    [{ kind: 'running' }, { type: 'refused', accountWide: true }, { kind: 'running' }],
    [{ kind: 'owed', answer: A }, { type: 'refused', accountWide: true }, { kind: 'owed', answer: A }],
    [{ kind: 'done' }, { type: 'refused', accountWide: false }, { kind: 'done' }],
  ];
  for (const [from, event, to] of rows) {
    it(`${from.kind} + ${event.type}${'accountWide' in event ? (event.accountWide ? ' (account-wide)' : ' (other)') : ''} -> ${to.kind}`, () => {
      expect(transition(from, event)).toEqual(to);
    });
  }
});

describe('the row encoding: no schema change', () => {
  const base = { posted: false, classification: null, reply_text: null, router_handles: null };
  it('reads each state from the existing columns', () => {
    expect(claimOf(base)).toEqual({ kind: 'running' });
    expect(claimOf({ ...base, classification: 'SKIP' })).toEqual({ kind: 'done' });
    expect(claimOf({ ...base, classification: 'QUESTION', reply_text: 'kept answer', router_handles: ['h1'] })).toEqual({ kind: 'owed', answer: A });
    expect(claimOf({ ...base, posted: true, reply_text: 'posted answer', classification: 'QUESTION' }).kind).toBe('posted');
    expect(claimOf({ ...base, posted: true }).kind).toBe('posted'); // marked, outcome unknown
  });

  const thread = { topLevelCommentId: 'T1', videoId: 'v1', authorDisplayName: 'Viewer', authorChannelId: null, text: 'the comment', publishedAt: '' };
  it('writes owed and done so they read back as themselves; free is a delete; running and posted write nothing', () => {
    const owed = releaseOf({ kind: 'owed', answer: A }, thread);
    expect(owed).toMatchObject({ posted: false, posted_at: null, video_id: 'v1', user_channel: 'Viewer', user_comment: 'the comment' });
    expect(claimOf(owed as Parameters<typeof claimOf>[0])).toEqual({ kind: 'owed', answer: A });
    const done = releaseOf({ kind: 'done' }, thread);
    expect(done).toMatchObject({ posted: false, posted_at: null, video_id: null, reply_text: null, user_comment: null, classification: 'POST_REFUSED' });
    expect(claimOf(done as Parameters<typeof claimOf>[0])).toEqual({ kind: 'done' });
    expect(releaseOf({ kind: 'done' }, thread, 'KEPT_WITHDRAWN')).toMatchObject({ classification: 'KEPT_WITHDRAWN', reply_text: null });
    expect(releaseOf({ kind: 'free' }, thread)).toBe('delete');
    expect(releaseOf({ kind: 'running' }, thread)).toBeNull();
    expect(releaseOf({ kind: 'posted', answer: A }, thread)).toBeNull();
  });
});
