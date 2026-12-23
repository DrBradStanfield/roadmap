import { routeQuery, sanitizeForRouter, type RouterResult } from './chat-router.server';
import { classifyMessage, shouldFireRouter, type ClassificationResult } from './chat-classifier.server';
import { loadMatchedArticlesFromHandles } from './chat.server';
import { loadBlogIndex } from './blog-index.server';
import { openArticle, preferMasters } from './router-view';
import type { ChatPurpose } from './anthropic.server';

export interface RouterTurn {
  current: string;
  first: string | undefined;
  recent: string[];
}

function routerTurn(message: string, history: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>): RouterTurn {
  const user = history.filter(m => m.role === 'user').map(m => sanitizeForRouter(m.content));
  return { current: sanitizeForRouter(message), first: user[0], recent: user.slice(-3) };
}

// Include the opener whoever wrote it, then only the asker’s own messages.
// `later` must be oldest first and exclude `opener`.
export function askerTurns<T>(opener: string | undefined, later: readonly T[], isAsker: (m: T) => boolean, text: (m: T) => string): Array<{ role: 'user'; content: string }> {
  const turns = later.filter(isAsker).map(m => ({ role: 'user' as const, content: text(m) }));
  return opener === undefined ? turns : [{ role: 'user', content: opener }, ...turns];
}

/** `routerHistory` must be oldest first and exclude `message`. */
export async function classifyTurn(
  message: string,
  routerHistory: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
  purpose: ChatPurpose,
): Promise<{ turn: RouterTurn; classifier: ClassificationResult }> {
  const turn = routerTurn(message, routerHistory);
  return { turn, classifier: await classifyMessage(turn.current, turn.first, turn.recent, purpose) };
}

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

export interface RouteTurnOptions {
  /** Untrusted article handle from the client. Index lookup only. */
  open?: unknown;
  /** Article handles preserved when picked by the router. */
  keep?: string[];
  model?: string;
  onRouterStart?: () => void;
}

export interface RoutedTurn {
  routerResult: RouterResult | null; // Null when the classifier skipped the router.
  /** Epoch ms when the router answered or was skipped. */
  routerDoneAt: number;
  handles: string[]; // Load order after master substitution. Empty if skipped.
  /** Router picks replaced by their topic masters. */
  replaced: string[];
  matched: ReturnType<typeof loadMatchedArticlesFromHandles>;
}

// Use the whole question for lookup only. Never log it.
// YouTube retries failed comments every tick. Count failures there to avoid repeated alerts.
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
