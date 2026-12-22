import * as Sentry from '@sentry/react-router';
import { isUnreadableAnswer } from './chat-classifier.server';
import type { RouterResult } from './chat-router.server';
import { askerTurns, classifyTurn, routeTurn } from './chat-router-stage.server';
import { SILENT_ON_YOUTUBE, YOUTUBE_MODEL } from '../../packages/health-core/src/models';
import { findBlogByVideoId, type BlogIndexEntry } from './blog-index.server';
import { loadBlogArticle } from './matched-content';
import { stripFrontmatter } from './frontmatter';
import { buildYouTubePlatformContext, loadedHandles } from './youtube-context';
import { YOUTUBE_SAVED_CHAT, savedChatBlock } from './chat-save-answers';
import {
  buildSystemBlocks,
  buildConversationMessages,
  getChatCompletion,
  reportChatFallback,
  surfacePosture,
} from './chat.server';
import type { ChatCompletionResult } from './chat-completion-result.server';
import { capYouTubeReply, logTickReplyLength } from './youtube-reply-shorten.server';
import {
  CHANNEL_ID,
  COMMENT_MAX_AGE_DAYS,
  MIN_WORDS,
  FOLLOWUP_MIN_WORDS,
  CRISIS,
  MAX_CHANNEL_REPLIES_PER_THREAD,
  MAX_FOLLOWUP_EVALUATIONS_PER_THREAD,
} from './youtube-bot-config.server';
import type { YouTubeThread, YouTubeReply } from './youtube-bot-api.server';
import type { FollowUpClaim } from './youtube-bot-store.server';

interface FilterResult {
  pass: boolean;
  reason?: string;
}

function wordCount(text: string): number {
  return text.trim().split(/\s+/).length;
}

function ageInDays(publishedAt: string): number {
  return (Date.now() - new Date(publishedAt).getTime()) / (24 * 60 * 60_000);
}

export function loadVideoBody(videoId: string): { entry: BlogIndexEntry; body: string } | null {
  const entry = findBlogByVideoId(videoId);
  if (!entry) return null;
  const fullContent = loadBlogArticle(entry.handle);
  if (!fullContent) return null;
  return { entry, body: stripFrontmatter(fullContent) };
}

// Short crisis or emergency comments must pass both word floors for the emergency reply.
function belowWordFloor(text: string, floor: number): number | null {
  const words = wordCount(text);
  return words < floor && !CRISIS.test(text) ? words : null;
}

export function filterThread(thread: YouTubeThread): FilterResult {
  if (thread.canReply === false) return { pass: false, reason: 'cannot reply' };
  if (!thread.text || !thread.text.trim()) return { pass: false, reason: 'empty' };
  const words = belowWordFloor(thread.text, MIN_WORDS);
  if (words !== null) return { pass: false, reason: `too short (${words} words)` };

  if (thread.authorChannelId && CHANNEL_ID && thread.authorChannelId === CHANNEL_ID) {
    return { pass: false, reason: "Brad's own comment" };
  }

  if (ageInDays(thread.publishedAt) > COMMENT_MAX_AGE_DAYS) {
    return { pass: false, reason: `older than ${COMMENT_MAX_AGE_DAYS} days` };
  }

  return { pass: true };
}

function followUpHygiene(reply: YouTubeReply): 'stale' | 'too-short' | null {
  if (ageInDays(reply.publishedAt) > COMMENT_MAX_AGE_DAYS) return 'stale';
  if (belowWordFloor(reply.text, FOLLOWUP_MIN_WORDS) !== null) return 'too-short';
  return null;
}

type FollowUpDecision = { skip: string } | { candidate: YouTubeReply };

export function assessThreadFollowUp(p: {
  replies: YouTubeReply[];       // Full list, oldest first.
  botPostedIds: Set<string>;
  channelId: string;
  originalAuthor: string; // Display name of the top-level author.
  channelHandle: string | null;  // "@handle"
  claims: ReadonlyMap<string, FollowUpClaim>;
}): FollowUpDecision {
  const channelReplies = p.replies.filter(r => r.authorChannelId === p.channelId);

  if (channelReplies.some(r => !p.botPostedIds.has(r.id))) return { skip: 'brad-engaged' };
  if (channelReplies.length === 0) return { skip: 'no-bot-reply-visible' };
  // Count posted or owed answers toward the cap even before YouTube lists them.
  const answered = p.replies.filter(r => { const c = p.claims.get(r.id); return c === 'posted' || c === 'owed'; }).length;
  if (Math.max(channelReplies.length, 1 + answered) >= MAX_CHANNEL_REPLIES_PER_THREAD) return { skip: 'thread-cap' };
  // Count running claims too so one viewer cannot trigger unlimited model runs.
  if (p.claims.size >= MAX_FOLLOWUP_EVALUATIONS_PER_THREAD) return { skip: 'thread-evaluations-cap' };

  const lastBotTime = channelReplies[channelReplies.length - 1].publishedAt;
  const handle = p.channelHandle?.toLowerCase();
  // YouTube auto-inserts @handle when a viewer taps Reply.
  const candidates = p.replies.filter(r =>
    r.authorChannelId !== p.channelId &&
    r.publishedAt > lastBotTime &&
    (r.authorDisplayName === p.originalAuthor ||
      (handle ? r.text.trim().toLowerCase().startsWith(handle) : false)),
  );
  if (candidates.length === 0) return { skip: 'no-addressed-followup' };

  const passing = candidates.filter(r => followUpHygiene(r) === null);
  if (passing.length === 0) return { skip: followUpHygiene(candidates[0])! };
  for (const r of passing) {
    const claim = p.claims.get(r.id);
    if (claim === undefined) return { candidate: r };
    // A running claim holds the thread because another machine may be about to post.
    if (claim === 'running') return { skip: 'claim-running' };
  }
  return { skip: 'followups-handled' };
}

export function buildThreadHistory(
  original: { author: string; text: string },
  replies: YouTubeReply[],
  channelId: string,
  candidateId: string,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  const turns: Array<{ role: 'user' | 'assistant'; content: string }> = [
    { role: 'user', content: `${original.author}: ${original.text}` },
  ];
  for (const r of replies) {
    if (r.id === candidateId) break;
    turns.push(
      r.authorChannelId === channelId
        ? { role: 'assistant', content: r.text }
        : { role: 'user', content: `${r.authorDisplayName}: ${r.text}` },
    );
  }
  return turns.reduce<typeof turns>((merged, t) => {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === t.role) prev.content += `\n\n${t.content}`;
    else merged.push({ ...t });
    return merged;
  }, []);
}

// Only the main model gets the full earlier thread. Give the classifier and router
// the parent and the asker's earlier replies, matched by channel id.
export function buildRouterThreadHistory(
  originalText: string,
  replies: YouTubeReply[],
  candidate: Pick<YouTubeReply, 'id' | 'authorChannelId'>,
): Array<{ role: 'user'; content: string }> {
  const end = replies.findIndex(r => r.id === candidate.id);
  const earlier = end === -1 ? replies : replies.slice(0, end);
  const isAsker = (r: YouTubeReply) => !!candidate.authorChannelId && r.authorChannelId === candidate.authorChannelId;
  return askerTurns(originalText, earlier, isAsker, r => r.text);
}

export interface PipelineOutcome {
  posted: boolean;
  skipReason?: string;
  classification?: string;
  routerHandles?: string[];
  // Router picks replaced by their masters.
  replaced?: string[];
  // Masters loaded in reduced form.
  reduced?: string[];
  replyText?: string;
  routerResult?: RouterResult | null;
  routerSkipped?: boolean;
  // Main model result before shortening, including SKIP_NO_REPLY or fallback text.
  completion?: ChatCompletionResult;
  isFallback?: boolean;
  failureMode?: string;
}

/** Refusals must not set isFallback; unclaiming them would re-run the comment every tick for up to 7 days. */
export function completionOutcome(completion: ChatCompletionResult, latencyMs: number): Pick<PipelineOutcome, 'posted' | 'skipReason' | 'isFallback' | 'failureMode' | 'replyText'> {
  if (completion.isRefusal) {
    reportChatFallback({ completion, platform: 'youtube', latencyMs });
    return { posted: false, skipReason: `main-LLM refusal (${completion.refusalCategory ?? 'other'})`, failureMode: 'refusal' };
  }
  if (completion.isFallback) {
    const failureMode = completion.failureMode ?? 'unknown';
    tickFallbacks.set(failureMode, (tickFallbacks.get(failureMode) ?? 0) + 1);
    return { posted: false, skipReason: `main-LLM failure (${failureMode})`, isFallback: true, failureMode };
  }
  const replyText = completion.content.trim();
  if (replyText.startsWith('SKIP_NO_REPLY')) return { posted: false, skipReason: 'main-LLM returned SKIP_NO_REPLY' };
  return { posted: true, replyText };
}

/** Module-level tick counters; relies on runTick never overlapping within a process. */
const tickFallbacks = new Map<string, number>();
let tickRouterFailures = 0;

function countTickRouterFailure(result: RouterResult): void {
  if (result.error) tickRouterFailures += 1;
}

/** Sends counts and failure modes only; never log comments, replies or error text. */
export function reportTickFallbacks(): void {
  logTickReplyLength();
  if (tickRouterFailures > 0) {
    Sentry.captureMessage('Router: request or output failure', {
      level: 'warning', tags: { feature: 'chat', subsystem: 'router', platform: 'youtube' }, extra: { count: tickRouterFailures },
    });
    tickRouterFailures = 0;
  }
  if (tickFallbacks.size === 0) return;
  const byMode = Object.fromEntries(tickFallbacks);
  tickFallbacks.clear();
  const count = Object.values(byMode).reduce((a, b) => a + b, 0);
  Sentry.captureMessage('YouTube bot: main-LLM fallbacks this tick', {
    level: 'warning', tags: { feature: 'youtube-bot', subsystem: 'main-llm', platform: 'youtube' }, extra: { count, byMode },
  });
}

export function shouldUnclaim(outcome: Pick<PipelineOutcome, 'isFallback'>): boolean {
  return outcome.isFallback === true;
}

export async function runPipeline(
  thread: YouTubeThread,
  entry: BlogIndexEntry,
  body: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = [],
  routerHistory: Array<{ role: 'user' | 'assistant'; content: string }> = [],
): Promise<PipelineOutcome> {
  const isFollowUp = history.length > 0;

  const { turn, classifier: classifierResult } = await classifyTurn(thread.text, routerHistory, 'YOUTUBE');
  const { classification } = classifierResult;
  const unreadable = isUnreadableAnswer(classifierResult);
  if (SILENT_ON_YOUTUBE.has(classification) || unreadable) {
    return {
      posted: false,
      // 'refusal' or 'unparseable' only; the raw model text stays out of the reason.
      skipReason: unreadable ? `classifier=ERROR (${classifierResult.error!.split(':')[0]})` : `classifier=${classification}`,
      classification,
      routerHandles: [],
      routerResult: null,
      routerSkipped: true,
    };
  }

  const routed = await routeTurn(turn, classifierResult, thread.text, 'YOUTUBE', countTickRouterFailure, { keep: [entry.handle], model: YOUTUBE_MODEL });
  const { routerResult, matched } = routed;
  const routerSkipped = routerResult === null;
  const routerHandles = routerResult?.handles ?? [];
  const blogArticles = matched?.content ?? null;
  // Skip only masters that actually loaded. The cap can leave some out.
  const platformContext = buildYouTubePlatformContext(thread.videoId, entry, body, loadedHandles(routed.handles, matched), isFollowUp);
  const systemBlocks = buildSystemBlocks(platformContext, { surfaceContext: surfacePosture('doctor'), savedChat: savedChatBlock(YOUTUBE_SAVED_CHAT), blogArticles });
  const conversationMessages = buildConversationMessages(history, thread.text);
  const tBeforeLlm = Date.now();
  // YouTube has no form to apply edits to, so keep tools off.
  const ask = (messages: typeof conversationMessages) => getChatCompletion(systemBlocks, messages, false, undefined, { purpose: 'YOUTUBE', model: YOUTUBE_MODEL });
  const completion = await ask(conversationMessages);
  const answered = completionOutcome(completion, Date.now() - tBeforeLlm);
  const capped = answered.posted ? await capYouTubeReply(thread.topLevelCommentId, answered.replyText!, completion, conversationMessages, ask) : {};

  return {
    classification: classifierResult.classification,
    routerHandles,
    replaced: routed.replaced,
    reduced: matched?.reduced,
    routerResult,
    routerSkipped,
    completion,
    ...answered,
    ...capped,
  };
}
