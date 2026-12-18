/**
 * YouTube comment auto-replier.
 *
 * Auto-starts on module import (same pattern as reminder-v2-cron.server.ts and
 * discord-bot.server.ts). Polls the YouTube Data API every 30 minutes for new
 * top-level comments across all of Brad's videos (one channel-wide call via
 * `allThreadsRelatedToChannelId`), runs the exact chatbot pipeline on each
 * (classifier → conditional router → main LLM with chat-youtube-prompt.md),
 * and posts a reply when the model produces one.
 *
 * Race-safe across multiple Fly machines via INSERT ... ON CONFLICT DO NOTHING
 * on youtube_bot_log.youtube_comment_id — only one machine "claims" any
 * given comment before processing it.
 *
 * Required env (all needed — bot disables itself if any are missing):
 *   YOUTUBE_BOT_CHANNEL_ID       e.g. UCpcvPcHJVOkO9Qp79BOagTg
 *   YOUTUBE_BOT_CLIENT_ID        Google OAuth client ID
 *   YOUTUBE_BOT_CLIENT_SECRET    Google OAuth client secret
 *   YOUTUBE_BOT_REFRESH_TOKEN    Long-lived refresh token from setup_youtube_oauth.py
 *
 * Auto-start gating:
 *   FLY_APP_NAME set, OR YOUTUBE_BOT_FORCE_START=true   (avoids local-dev double-runs)
 *
 * Split by concern (issue #429): youtube-bot-config.server.ts (limits, env),
 * youtube-bot-api.server.ts (OAuth, YouTube Data API),
 * youtube-bot-store.server.ts (Supabase claim, caps, chat persistence),
 * youtube-bot-pipeline.server.ts (filters, follow-up gates, chat pipeline) and
 * youtube-bot-post.server.ts (mark, post, record: US-27 AC5).
 * This file keeps the start/stop, the cron tick and the follow-up scan, and
 * re-exports the pipeline names it exported before the split.
 *
 * See:
 *   claude_business docs/chat-architecture.md § YouTube comment replier
 *   tools/youtube-comment-dryrun.ts (preview tool, same pipeline)
 */
import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import {
  POLL_INTERVAL_MS,
  DAILY_REPLY_CAP,
  PER_VIDEO_REPLY_CAP,
  FOLLOWUP_THREADS_PER_TICK,
  CHANNEL_ID,
  CLIENT_ID,
  CLIENT_SECRET,
  REFRESH_TOKEN,
} from './youtube-bot-config.server';
import {
  getAccessToken,
  listRecentThreads,
  readReplies,
  resolveHandle,
  getChannelHandle,
  addressReply,
  type YouTubeThread,
  type YouTubeReply,
} from './youtube-bot-api.server';
import {
  claimComment,
  unclaimComment,
  readPostingCaps,
  persistYouTubeTurn,
  cleanupSkippedRows,
  fetchRecentPostedThreads,
  readFollowUpClaims,
  finishClaim,
  type FollowUpClaim,
} from './youtube-bot-store.server';
import {
  loadVideoBody,
  filterThread,
  assessThreadFollowUp,
  buildThreadHistory,
  buildRouterThreadHistory,
  shouldUnclaim,
  runPipeline,
  reportTickFallbacks,
  type PipelineOutcome,
} from './youtube-bot-pipeline.server';
import { safeErrorFields } from './safe-error-fields.server';
import { postClaimed, countSent } from './youtube-bot-post.server';
import { postOwed, reportExpiredOwed } from './youtube-bot-owed.server';
import { nextPosting, OPEN_POSTING, type Posting } from './youtube-bot-post-result';
import { chatDocs } from './chat-system-prompt.server';
import { transition, type Effect, type Lifecycle, type LifecycleEvent } from './youtube-bot-lifecycle';

// The pipeline names this file exported before the split (issue #429).
export {
  filterThread,
  assessThreadFollowUp,
  buildThreadHistory,
  completionOutcome,
  shouldUnclaim,
  runPipeline,
  reportTickFallbacks,
} from './youtube-bot-pipeline.server';

// ---------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------

type Handle = ReturnType<typeof setTimeout>;
/** One tick at a time per machine: a tick reads the daily cap at its start (US-27 AC3; US-15 AC71). */
let lifecycle: Lifecycle<Handle> = { kind: 'stopped' };

function send(event: LifecycleEvent<Handle>): Effect<Handle> {
  const step = transition(lifecycle, event);
  lifecycle = step.state;
  if (step.effect.kind === 'clear') {
    const { first, interval } = step.effect.timers;
    if (first) clearTimeout(first);
    clearInterval(interval);
  }
  return step.effect;
}

// ---------------------------------------------------------------------------
// Startup / shutdown
// ---------------------------------------------------------------------------

export function startYouTubeBot(): void {
  if (!CHANNEL_ID || !CLIENT_ID || !CLIENT_SECRET || !REFRESH_TOKEN) {
    console.log('YouTube bot: required env not set (YOUTUBE_BOT_CHANNEL_ID/CLIENT_ID/CLIENT_SECRET/REFRESH_TOKEN) — bot disabled');
    return;
  }

  const docs = chatDocs();
  if (docs.kind === 'missing') {
    console.warn(`YouTube bot: chat docs missing (${docs.files.join(', ')}) — bot disabled`);
    return;
  }
  // No prompt template: the docs load already reported the file (US-15 AC82).
  if (!docs.docs.youtubePrompt) return;

  // Block auto-start during local `npm run dev` so dev reloads don't spawn
  // posting loops. Developers can force-start with YOUTUBE_BOT_FORCE_START=true.
  if (!process.env.FLY_APP_NAME && process.env.YOUTUBE_BOT_FORCE_START !== 'true') {
    console.log('YouTube bot: not on Fly.io and YOUTUBE_BOT_FORCE_START != "true" — skipping');
    return;
  }

  if (!supabaseAdmin) {
    console.warn('YouTube bot: supabaseAdmin not configured — bot disabled');
    return;
  }

  // Run first tick after a short delay to avoid blocking app boot. A start while running clears these at once.
  const effect = send({ type: 'start', timers: {
    first: setTimeout(() => { runTick(true).catch(logTickError); }, 30_000),
    interval: setInterval(() => { runTick(false).catch(logTickError); }, POLL_INTERVAL_MS),
  } });
  if (effect.kind === 'clear') {
    console.log('YouTube bot already running — skip start');
    return;
  }
  console.log(`YouTube bot started (cron every ${POLL_INTERVAL_MS / 60_000} min, daily cap ${DAILY_REPLY_CAP})`);
}

export function stopYouTubeBot(): void {
  // A stop in the first 30 s (SIGTERM at boot) must not leave the first tick armed (US-27 AC5).
  send({ type: 'stop' });
  console.log('YouTube bot stopped');
}

async function runTick(first: boolean): Promise<void> {
  const effect = send({ type: 'due', first });
  if (effect.kind === 'busy') console.log('YouTube bot: previous tick still running, skipping this one');
  if (effect.kind !== 'tick') return;
  try {
    await tick();
  } finally {
    // done first: a throwing report must not leave the bot ticking, skipping every later tick as busy.
    send({ type: 'done' });
    reportTickFallbacks();
  }
}

function logTickError(err: unknown): void {
  console.error('YouTube bot tick error:', safeErrorFields(err));
  Sentry.captureException(err, { tags: { feature: 'youtube-bot' } });
}

type Tally = { posted: number; unknown: number; skipped: number };
type FollowUp = { reply: YouTubeReply; replies: YouTubeReply[]; original: { author: string; text: string } };

// The follow-up scan checks eligibility and the video cap before claiming.
// A top-level comment keeps its claim even when it fails those checks.
async function runCandidate(
  token: string,
  thread: YouTubeThread,
  tally: Tally,
  videoPostCounts: Map<string, number>,
  posting: Posting,
  followUp?: FollowUp,
): Promise<Posting> {
  const id = followUp?.reply.id ?? thread.topLevelCommentId;
  let rowId: number | null;
  try {
    rowId = await claimComment(id);
  } catch (err) {
    logTickError(err);
    return posting;
  }
  if (rowId === null) return posting;

  if (!followUp && !filterThread(thread).pass) {
    tally.skipped++;
    return posting;
  }
  const video = loadVideoBody(thread.videoId);
  if (!video || (!followUp && (videoPostCounts.get(thread.videoId) ?? 0) >= PER_VIDEO_REPLY_CAP)) {
    if (followUp) await finishClaim(id, rowId, 'NO_VIDEO');
    tally.skipped++;
    return posting;
  }

  // Built outside the try on purpose: a throw here leaves the claim held for the tick's catch, not released for a retry.
  const history = followUp && buildThreadHistory(followUp.original, followUp.replies, CHANNEL_ID!, id);
  let outcome: PipelineOutcome | undefined;
  try {
    const context = followUp
      ? [history, buildRouterThreadHistory(followUp.original.text, followUp.replies, followUp.reply)]
      : [];
    outcome = await runPipeline(thread, video.entry, video.body, ...context);
  } catch (err) {
    logTickError(err);
  }

  if (!outcome?.posted) {
    // Save the reason before releasing: cleanupSkippedRows() deletes unposted log rows.
    // A thrown pipeline or a main-model fallback is transient, so its claim is released
    // for the next tick. Any other skip keeps its claim, so the model does not run again;
    // a follow-up's is finished, letting the next addressed reply through (US-15 AC68).
    if (outcome) await persistYouTubeTurn({ thread, outcome, postedYoutubeId: null, followUpCommentId: followUp?.reply.id });
    if (!outcome || shouldUnclaim(outcome)) await unclaimComment(id, rowId);
    else if (followUp) await finishClaim(id, rowId, outcome.classification ?? 'ERROR');
    tally.skipped++;
    return posting;
  }

  let text = outcome.replyText!;
  if (followUp) {
    const handle = thread.authorChannelId ? await resolveHandle(token, thread.authorChannelId) : null;
    text = addressReply(text, handle);
  }
  const sent = await postClaimed(token, thread, { id, rowId }, text, outcome);
  countSent(sent, tally, videoPostCounts, thread.videoId);
  return nextPosting(posting, sent);
}

// ---------------------------------------------------------------------------
// Follow-up scan — runs after the top-level loop, inside the same daily cap
// ---------------------------------------------------------------------------

type FollowUpTally = Tally & { gates: Record<string, number>; posting: Posting };

async function processFollowUps(
  token: string,
  budget: number,
  videoPostCounts: Map<string, number>,
  posting: Posting,
): Promise<FollowUpTally> {
  const tally = { posted: 0, unknown: 0, skipped: 0 };
  // Which gate stopped each thread — the only way to see the gates working in prod.
  const gates: Record<string, number> = {};
  const gate = (reason: string) => { gates[reason] = (gates[reason] ?? 0) + 1; };

  if (budget <= 0) return { ...tally, gates, posting };

  const recent = await fetchRecentPostedThreads();
  if (recent.threadIds.length === 0) return { ...tally, gates, posting };
  const channelHandle = await getChannelHandle(token);

  for (const threadId of recent.threadIds.slice(0, FOLLOWUP_THREADS_PER_TICK)) {
    if (tally.posted + tally.unknown >= budget) break;
    const meta = recent.threadMeta.get(threadId)!;

    let page: { replies: YouTubeReply[]; more: boolean };
    try {
      page = await readReplies(token, threadId);
    } catch (err) {
      logTickError(err);
      continue;
    }
    // Past one page the bot cannot see every reply, so it cannot show the owner has not replied (US-27 AC6a).
    if (page.more) { gate('more-replies'); continue; }
    const { replies } = page;

    let claims: Map<string, FollowUpClaim>;
    try {
      claims = await readFollowUpClaims(replies.filter(r => r.authorChannelId !== CHANNEL_ID).map(r => r.id));
    } catch (err) {
      logTickError(err);
      continue;
    }

    const decision = assessThreadFollowUp({
      replies,
      botPostedIds: recent.botPostedIds,
      channelId: CHANNEL_ID!,
      originalAuthor: meta.originalAuthor,
      channelHandle,
      claims,
    });
    if ('skip' in decision) {
      gate(decision.skip);
      continue;
    }
    const reply = decision.candidate;

    if ((videoPostCounts.get(meta.videoId) ?? 0) >= PER_VIDEO_REPLY_CAP) { gate('video-cap'); continue; }

    const thread = {
      topLevelCommentId: threadId, videoId: meta.videoId,
      authorDisplayName: reply.authorDisplayName, authorChannelId: reply.authorChannelId,
      text: reply.text, publishedAt: reply.publishedAt,
    };
    posting = await runCandidate(token, thread, tally, videoPostCounts, posting, {
      reply, replies, original: { author: meta.originalAuthor, text: meta.originalComment },
    });
    if (posting.kind === 'halted') break;
  }

  return { ...tally, gates, posting };
}

// ---------------------------------------------------------------------------
// Main cron tick
// ---------------------------------------------------------------------------

async function tick(): Promise<void> {
  const t0 = Date.now();
  let token: string;
  try {
    token = await getAccessToken();
  } catch (err) {
    logTickError(err);
    return;
  }

  let threads: YouTubeThread[];
  try {
    threads = await listRecentThreads(token);
  } catch (err) {
    logTickError(err);
    return;
  }

  const tally = { posted: 0, unknown: 0, skipped: 0 };
  let posting = OPEN_POSTING; // an account-wide refusal or a second unreadable 400 ends this tick's posting
  let startingDailyCount: number;
  let videoPostCounts: Map<string, number>;
  try {
    ({ dailyCount: startingDailyCount, videoPostCounts } = await readPostingCaps());
  } catch {
    // Already captured at the query site. Caps unknown ⇒ posting budget
    // unknown ⇒ post nothing this tick (US-27 AC2); next tick retries.
    console.log('YouTube bot: posting-cap reads failed — skipping tick, will retry next tick');
    return;
  }

  // Answers kept after an account-wide refusal go first, with no model run; a refusal again ends the tick here.
  try {
    posting = await postOwed(token, DAILY_REPLY_CAP - startingDailyCount, videoPostCounts, tally, posting);
  } catch (err) {
    // Kept answers unknown ⇒ none may be passed over by a new model run: skip the tick, as a caps-read failure does.
    logTickError(err);
    return;
  }

  for (const thread of posting.kind === 'open' ? threads : []) {
    if (startingDailyCount + tally.posted + tally.unknown >= DAILY_REPLY_CAP) {
      console.log(`YouTube bot: daily cap (${DAILY_REPLY_CAP}) reached, stopping tick`);
      break;
    }

    posting = await runCandidate(token, thread, tally, videoPostCounts, posting);
    if (posting.kind === 'halted') break;
  }

  // Follow-up pass: replies directed at the bot in threads it already
  // answered, within whatever daily budget the top-level loop left.
  let followUps: FollowUpTally = { posted: 0, unknown: 0, skipped: 0, gates: {}, posting };
  try {
    if (posting.kind === 'open') {
      followUps = await processFollowUps(token, DAILY_REPLY_CAP - startingDailyCount - tally.posted - tally.unknown, videoPostCounts, posting);
    }
  } catch (err) {
    logTickError(err);
  }

  await reportExpiredOwed();
  await cleanupSkippedRows();

  console.log(JSON.stringify({
    evt: 'youtube_bot_tick',
    durationMs: Date.now() - t0,
    threads: threads.length,
    posted: tally.posted,
    unknown: tally.unknown,
    skipped: tally.skipped,
    followUpsPosted: followUps.posted,
    followUpsUnknown: followUps.unknown,
    followUpsSkipped: followUps.skipped,
    followUpGates: followUps.gates,
    dailyTotal: startingDailyCount + tally.posted + tally.unknown + followUps.posted + followUps.unknown,
    // Why this tick stopped posting; absent when it ran to its end (N2).
    ...(followUps.posting.kind === 'halted' && { halted: followUps.posting.reason }),
  }));
}

// ---------------------------------------------------------------------------
// Auto-start on module import
// ---------------------------------------------------------------------------

startYouTubeBot();
