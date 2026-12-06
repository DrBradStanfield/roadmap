/**
 * YouTube comment auto-replier: Supabase reads and writes. The youtube_bot_log
 * claim and posting lifecycle, the posting caps, the shared chat-table copy of
 * each turn, and the recent threads scanned for follow-ups. Split out of
 * youtube-bot.server.ts (issue #429), which re-exports its public names.
 */
import { randomInt } from 'node:crypto';
import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { matchEventRow, answerRow } from './chat-persist.server';
import { generateTitle } from './chat.server';
import { COMMENT_MAX_AGE_DAYS, PLATFORM_YOUTUBE, BOT_PROFILE_ID } from './youtube-bot-config.server';
import type { YouTubeThread } from './youtube-bot-api.server';
import type { PipelineOutcome } from './youtube-bot-pipeline.server';
import { claimOf, releaseOf, type Claim } from './youtube-bot-claim';

// ---------------------------------------------------------------------------
// Dedup table operations
// ---------------------------------------------------------------------------

/**
 * Try to claim a comment for processing. Returns the claim row's id if this
 * machine should process the comment (we won the race), or null if another
 * machine already claimed it (or it was processed earlier).
 *
 * Inserts a row with posted=FALSE as a "claim". Before posting, markPosting
 * sets posted=TRUE; after a 2xx, markPosted adds the reply and its id.
 */
export async function claimComment(commentId: string): Promise<number | null> {
  if (!supabaseAdmin) return null;
  const { data, error } = await supabaseAdmin
    .from('youtube_bot_log')
    .insert({ youtube_comment_id: commentId, posted: false })
    .select('id')
    .maybeSingle();
  if (error) {
    // 23505 = unique_violation — another machine claimed it. Expected, not an error.
    if (error.code === '23505') return null;
    // Any other DB error: surface it.
    throw error;
  }
  return data?.id ?? null;
}

/** Release the claim row when the pipeline failed before producing a decision
 *  (e.g. transient Anthropic 529 / network blip). Next tick will see the
 *  comment as unseen again and retry. Only deletes UNposted rows — never
 *  removes a successful post — and only this claim's row, so a fresh claim
 *  another machine made after ours was released stays (H50). */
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

/** A follow-up's claim as the scan sees it (US-15 AC68; the states: youtube-bot-claim.ts). */
export type FollowUpClaim = Exclude<Claim['kind'], 'free'>;

export const CLAIM_COLUMNS = 'youtube_comment_id, posted, classification, reply_text';

/** The bot's claims on these reply ids. Throws when unreadable, so the scan skips the thread this tick. */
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

/** Records the decision on a kept claim that ended without a post, so the follow-up scan passes over it
 *  (US-15 AC68). Only this claim's row, and only while unposted. A failed write leaves it `running`, which
 *  holds the thread as before. */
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

/** The posting mark (US-27 AC5): `verified` = this machine marked the comment and may post; `lost` =
 *  another machine marked it, or its claim is gone, so the row is not ours to touch; `failed` = the mark
 *  or its read-back errored. The token is the mark's posted_at, to the microsecond; the mark, its read-back
 *  and its releases also match the claim row's id, so two machines that draw the same token on a re-inserted
 *  claim cannot both verify. */
export type PostingMark = { state: 'verified' | 'lost' | 'failed'; token: string };

function reportMark(step: string, commentId: string, error: { code?: unknown }): void {
  // Fixed words and a code: never the error's message or details.
  Sentry.captureMessage('YouTube bot: posting mark write failed', {
    level: 'warning',
    tags: { feature: 'youtube-bot', subsystem: 'mark', step },
    extra: { commentId, code: typeof error.code === 'string' && /^\w{1,32}$/.test(error.code) ? error.code : 'unknown' },
  });
}

/** Spread of a mark's token past now, in microseconds: two machines marking one kept answer in the same
 *  millisecond draw the same token about once in 10^9 (US-27 AC6). Forward, never back, so an unknown post's
 *  row still counts toward today's cap; at worst it also counts toward tomorrow's (17 minutes past midnight). */
const TOKEN_SPREAD_US = 1e9;

/** The posting mark's token, a posted_at to the microsecond: `now` plus `us`, a whole draw in [0, 10^9). */
export function markToken(now: number, us: number): string {
  return new Date(now + Math.floor(us / 1000)).toISOString().replace('Z', `${String(us % 1000).padStart(3, '0')}Z`);
}

/** Marks a claimed comment as posting before the post: posted=true, its video and a token, no viewer text.
 *  Once marked, the row counts toward both caps and neither cleanup nor unclaim removes it. */
export async function markPosting(commentId: string, claimRowId: number, videoId: string, from: Claim['kind']): Promise<PostingMark> {
  const token = markToken(Date.now(), randomInt(TOKEN_SPREAD_US));
  if (!supabaseAdmin) return { state: 'failed', token };
  const mark = supabaseAdmin
    .from('youtube_bot_log')
    .update({ posted: true, video_id: videoId, posted_at: token })
    .eq('id', claimRowId)
    .eq('youtube_comment_id', commentId)
    .eq('posted', false);
  // A kept answer is marked only while still kept: one another machine just withdrew is lost (US-27 AC6).
  const { error } = await (from === 'owed' ? mark.not('reply_text', 'is', null) : mark);
  if (error) {
    reportMark('mark', commentId, error);
    return { state: 'failed', token };
  }
  // A separate read, never .update().select(): PostgREST answers [] after a self-mutating WHERE (CLAUDE.md).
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

/** Undoes this machine's mark, matched by its token so it never touches a row another machine marked, and
 *  leaves the row in state `to` (releaseOf): free deletes it, done and owed update it, others write nothing. */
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

/** Throws when the count is unreadable (US-27 AC1) — returning 0 here silently
 *  re-armed the full daily cap whenever Supabase errored (Sentry
 *  JAVASCRIPT-REMIX-65). Captured at the query site so the Sentry issue keeps
 *  this function's name; the caps catch in tick() must not re-capture. */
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

/** Rows asked for per page of readPostedRows; PostgREST answers at most 1000 (Supabase's default max rows). */
const VIDEO_COUNT_PAGE = 1000;

/** Every posted row in youtube_bot_log, read in pages by id until a page comes
 *  back empty (US-27 AC4): one select answered only the first 1000 posted rows,
 *  so past 1000 replies the lifetime cap undercounted. An empty page, not a
 *  short one, ends the read, so a server cap below the page size still reads all.
 *  Throws when any page is unreadable (US-27 AC1). */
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

/** How many replies we've posted on each video, read once per tick so the
 *  per-comment loop makes no queries.
 *  Throws when the counts are unreadable (US-27 AC1) — an empty map on error
 *  bypassed PER_VIDEO_REPLY_CAP (Sentry JAVASCRIPT-REMIX-64). */
async function fetchVideoPostCounts(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (const row of await readPostedRows()) {
    if (row.video_id) counts.set(row.video_id, (counts.get(row.video_id) ?? 0) + 1);
  }
  return counts;
}

/** Both posting caps; rejects if either read failed — with caps unknown the
 *  tick must post nothing and retry next tick (US-27 AC2). */
export async function readPostingCaps(): Promise<{ dailyCount: number; videoPostCounts: Map<string, number> }> {
  const [dailyCount, videoPostCounts] = await Promise.all([
    countTodayPosts(),
    fetchVideoPostCounts(),
  ]);
  return { dailyCount, videoPostCounts };
}

/**
 * Persist a YouTube turn to the SHARED chat tables — the same
 * chat_conversations / chat_messages / chat_match_events that web and Discord
 * write to.
 *
 * Why this exists (added 2026-08-07): until now the bot wrote ONLY to
 * `youtube_bot_log`, and `cleanupSkippedRows()` deletes the non-posted rows from
 * that table. The result was that YouTube produced no durable, queryable record
 * of what was asked or answered:
 *   - every audit query built on `chat_messages` silently excluded YouTube,
 *     which is why past reviews looked YouTube-free rather than YouTube-clean;
 *   - skipped turns left no trace at all once cleanup ran, so "why did the bot
 *     not reply to these?" was unanswerable after the fact;
 *   - none of it was available as training data.
 *
 * `youtube_bot_log` is kept as-is — it owns the dedup claim
 * (`youtube_comment_id` UNIQUE) and the posting lifecycle. This is additive and
 * runs alongside it. The two join on the comment ID, which is stored here as
 * `chat_conversations.external_id`.
 *
 * Every outcome is persisted, including skips: `matched_handles`, the
 * classification, and the model's raw output (`SKIP_NO_REPLY` included) are all
 * signal about whether the bot behaved correctly.
 *
 * Failure is non-fatal and never blocks posting — the reply is already live on
 * YouTube by the time this runs. Exported for tests.
 */
export async function persistYouTubeTurn(p: {
  thread: YouTubeThread;
  outcome: PipelineOutcome;
  postedYoutubeId: string | null;
  /** Set on follow-up turns: the reply comment we responded to (the thread id lives in thread.topLevelCommentId). */
  followUpCommentId?: string | null;
}): Promise<void> {
  if (!supabaseAdmin || !BOT_PROFILE_ID) return;

  const { thread, outcome } = p;

  try {
    // Find-or-create keyed on the thread id, so follow-up turns append to the
    // same conversation instead of forking a new one per turn.
    const { data: existing } = await supabaseAdmin
      .from('chat_conversations')
      .select('id')
      .eq('platform', PLATFORM_YOUTUBE)
      .eq('external_id', thread.topLevelCommentId)
      .maybeSingle();
    let conversationId: string | null = existing?.id ?? null;
    if (!conversationId) {
      const { data: conv, error: convErr } = await supabaseAdmin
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
          extra: { dbError: convErr?.message, commentId: thread.topLevelCommentId },
        });
        return;
      }
      conversationId = conv.id;
    }

    // The viewer's comment. Always stored — this is the prompt half of the pair.
    const { error: userErr } = await supabaseAdmin.from('chat_messages').insert({
      conversation_id: conversationId,
      user_id: BOT_PROFILE_ID,
      role: 'user',
      content: thread.text,
    });
    if (userErr) {
      Sentry.captureException(new Error('YouTube: failed to save user message'), {
        tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
        extra: { dbError: userErr.message, conversationId },
      });
      // Continue — the assistant row + match event are still worth having.
    }

    // The assistant half, whenever the main LLM was called, as the web chat
    // stores it (US-15 AC52): the answer, SKIP_NO_REPLY, or on a failed turn the
    // fixed fallback or refusal line with its failure_mode and error_detail. That
    // line is never posted on YouTube. A classifier silent skip (GREETING, SPAM or
    // an unreadable answer) never reached the model, so it gets no assistant row.
    let assistantMessageId: string | null = null;
    if (outcome.completion) {
      assistantMessageId = crypto.randomUUID();
      const { error: asstErr } = await supabaseAdmin.from('chat_messages').insert(answerRow({
        id: assistantMessageId,
        conversationId,
        userId: BOT_PROFILE_ID,
        content: outcome.completion.content.trim(), // as posted (completionOutcome trims)
        completion: outcome.completion,
      }));
      if (asstErr) {
        Sentry.captureException(new Error('YouTube: failed to save assistant message'), {
          tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
          extra: { dbError: asstErr.message, conversationId },
        });
        assistantMessageId = null; // don't FK the match event to a row that failed
      }
    }

    // matched_handles come from routerResult, which runPipeline also copies to routerHandles.
    const { error: evtErr } = await supabaseAdmin.from('chat_match_events').insert(matchEventRow({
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
      routerSkipped: outcome.routerSkipped ?? false,
      isFallback: outcome.isFallback ?? false,
      failureMode: outcome.failureMode,
    }));
    if (evtErr) {
      Sentry.captureException(new Error('YouTube: match-event insert failed'), {
        tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
        extra: { dbError: evtErr.message, conversationId },
      });
    }
  } catch (err) {
    // Never let an analytics write break the bot.
    Sentry.captureException(err, {
      tags: { feature: 'youtube-bot', subsystem: 'persist-chat' },
      extra: { commentId: thread.topLevelCommentId },
    });
  }
}

/** Unposted claims older than this are deleted by cleanupSkippedRows. */
export const skippedCutoff = () => new Date(Date.now() - (COMMENT_MAX_AGE_DAYS + 1) * 24 * 60 * 60_000).toISOString();

/** Forgets a claim that ended without a post once no scan can bring its comment back (US-15 AC68): neither
 *  scan runs a comment older than COMMENT_MAX_AGE_DAYS, and a claim is never older than its comment; the extra
 *  day absorbs clock skew. The youtube_bot_cleanup_skipped RPC kept only the newest 200 such rows, so on a busy
 *  day a skipped follow-up's claim fell out while its thread was still scanned, and it ran again (chat-health W46). */
export async function cleanupSkippedRows(): Promise<void> {
  if (!supabaseAdmin) return;
  const { error } = await supabaseAdmin.from('youtube_bot_log').delete().eq('posted', false).lt('processed_at', skippedCutoff());
  if (error) {
    Sentry.captureException(error, { tags: { feature: 'youtube-bot', subsystem: 'cleanup' } });
  }
}

/** Threads the bot has posted in recently (candidates for follow-up scanning),
 *  plus the set of ALL comment IDs the bot ever posted in the window — used to
 *  tell bot replies apart from Brad's own. Reply-row IDs (`thread.suffix`)
 *  collapse onto their thread. */
export async function fetchRecentPostedThreads(): Promise<{
  threadIds: string[];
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
