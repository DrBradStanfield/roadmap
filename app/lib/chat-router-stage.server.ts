/**
 * The router stage every chat surface runs (web and iPhone, Discord, YouTube):
 * the classifier gate, one router call with the caller's report policy on its
 * result (US-15 AC74), US-50 AC14's masters and the content load (US-15 AC83).
 * Web and Discord pass reportRouterFailure (one alert per failed turn); YouTube
 * passes its tick counter, since a failed comment is retried every tick
 * (US-15 AC58). S-1 step 2. Its own module so a test's mock of routeQuery,
 * reportRouterFailure or the content loader still reaches these calls.
 */
import { routeQuery, sanitizeForRouter, type RouterResult } from './chat-router.server';
import { classifyMessage, shouldFireRouter, type ClassificationResult } from './chat-classifier.server';
import { loadMatchedArticlesFromHandles } from './chat.server';
import { loadBlogIndex } from './blog-index.server';
import { openArticle, preferMasters } from './router-view';
import type { ChatPurpose } from './anthropic.server';

/** What the router and classifier read from a turn: the question and its conversation so far. */
export interface RouterTurn {
  current: string;
  first: string | undefined;
  recent: string[];
}

/**
 * The one rule for that input on every surface (US-15 AC75): the question, the
 * conversation's first user turn and its last three user turns, each through
 * sanitizeForRouter. Assistant turns are left out. `history` is oldest first
 * and excludes the question: the web's turns, Discord's channel messages, or
 * the YouTube parent comment and the follow-up author's earlier replies
 * (buildRouterThreadHistory).
 */
function routerTurn(message: string, history: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>): RouterTurn {
  const user = history.filter(m => m.role === 'user').map(m => sanitizeForRouter(m.content));
  return { current: sanitizeForRouter(message), first: user[0], recent: user.slice(-3) };
}

/**
 * What the router reads from a thread other people write in (US-15 AC75, AC91):
 * the thread's opener, whoever wrote it, then the asker's own later messages as
 * user turns, oldest first. `later` excludes the opener, so it never repeats.
 * Others' later messages and the bot's are left out; the answer still reads the
 * whole thread. YouTube's opener is the parent comment, Discord's the thread's
 * first message.
 */
export function askerTurns<T>(opener: string | undefined, later: readonly T[], isAsker: (m: T) => boolean, text: (m: T) => string): Array<{ role: 'user'; content: string }> {
  const turns = later.filter(isAsker).map(m => ({ role: 'user' as const, content: text(m) }));
  return opener === undefined ? turns : [{ role: 'user', content: opener }, ...turns];
}

/**
 * Stage 1 on every surface (US-15 AC85): the router's view of the turn
 * (routerTurn) and the classifier's call on that view. `routerHistory` is the
 * surface's own, oldest first: the web's turns (the body's last 20 on the
 * widget and app, every stored row on a saved chat), Discord's stored or
 * thread messages, or YouTube's parent comment and the asker's own replies.
 */
export async function classifyTurn(
  message: string,
  routerHistory: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
  purpose: ChatPurpose,
): Promise<{ turn: RouterTurn; classifier: ClassificationResult }> {
  const turn = routerTurn(message, routerHistory);
  return { turn, classifier: await classifyMessage(turn.current, turn.first, turn.recent, purpose) };
}

/** The one router call (US-15 AC74): routeQuery, then the caller's report policy on its result. */
async function runRouter(
  turn: RouterTurn,
  purpose: ChatPurpose,
  report: (result: RouterResult) => void,
  model?: string,
): Promise<RouterResult> {
  const result = await routeQuery(turn.current, turn.first, turn.recent, purpose, model);
  report(result);
  return result;
}

/** What a surface adds to the stage; everything else is the same on every surface. */
export interface RouteTurnOptions {
  /** The web's open post, as the client sent it (`articleHandle`, untrusted, a lookup only). */
  open?: unknown;
  /** Posts that stay when picked: YouTube's video post. */
  keep?: string[];
  /** The router's model: YouTube's (AC78); the default elsewhere. */
  model?: string;
  /** Called just before the router call, on a turn it runs: the web's stream status. */
  onRouterStart?: () => void;
}

export interface RoutedTurn {
  /** Null when the classifier skipped the router. */
  routerResult: RouterResult | null;
  /** Date.now() once the router answered, or at once when it was skipped. */
  routerDoneAt: number;
  /** The router's picks after US-50 AC14, in load order; [] when the router did not run. */
  handles: string[];
  /** Router picks that gave way to their topic masters. */
  replaced: string[];
  /** What loaded (content, titles, skipped, reduced); null when nothing did. */
  matched: ReturnType<typeof loadMatchedArticlesFromHandles>;
}

/**
 * The whole router stage for one turn: the router runs only when the classifier
 * says ROUTE or ERROR; on a turn it ran, an older post gives way to its topic
 * masters unless the message gives its URL or handle, or it is the surface's
 * open or kept post (US-50 AC14); then the content loads under the one cap.
 * `message` is the whole question, read as a lookup only, never logged.
 */
export async function routeTurn(
  turn: RouterTurn,
  classifier: ClassificationResult,
  message: string,
  purpose: ChatPurpose,
  report: (result: RouterResult) => void,
  opts: RouteTurnOptions = {},
): Promise<RoutedTurn> {
  const fire = shouldFireRouter(classifier);
  if (fire) opts.onRouterStart?.();
  const routerResult = fire ? await runRouter(turn, purpose, report, opts.model) : null;
  const routerDoneAt = Date.now();
  const index = loadBlogIndex();
  const routed = routerResult
    ? preferMasters(routerResult.handles, index, message, { open: openArticle(index, opts.open), keep: opts.keep })
    : { handles: [], replaced: [] };
  return { routerResult, routerDoneAt, ...routed, matched: loadMatchedArticlesFromHandles(routed.handles) };
}
