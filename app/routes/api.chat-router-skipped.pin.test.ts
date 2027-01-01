// US-15 AC83: `router_skipped` says one thing on every surface: there is no router result. Each word the
// classifier can answer goes through the real classifier, router stage and row builders on the web chat, its
// widget and YouTube, with a fake model and database, and every column of the match row is pinned, with the
// web's log line. Discord's rows: app/lib/discord-turn-rows.pin.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const edge = vi.hoisted(() => {
  process.env.YOUTUBE_BOT_PROFILE_ID = 'bot-profile'; // Read at module load.
  return { model: vi.fn(), auth: vi.fn(), from: vi.fn(), events: [] as Array<Record<string, unknown>> };
});
vi.mock('../lib/anthropic.server', async (o) => ({ ...await o<typeof import('../lib/anthropic.server')>(), callAnthropicWithUsage: edge.model }));
vi.mock('../lib/route-helpers.server', async (o) => ({ ...await o<typeof import('../lib/route-helpers.server')>(), getAuthenticatedUser: edge.auth }));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('../lib/supabase-identity.server', async (o) => ({ ...await o<object>(), logAudit: vi.fn() }));
vi.mock('../lib/supabase-guest.server', async (o) => ({ ...await o<object>(),
  getOrCreateGuestSession: async () => ({ sessionId: '87654321-4321-4321-8321-cba987654321', sessionToken: 'tok' }) }));
vi.mock('../lib/supabase-client.server', async (o) => ({ ...await o<object>(), supabaseAdmin: { from: edge.from }, createUserClient: () => ({ from: edge.from }) }));
vi.mock('../lib/chat-dedup.server', async (o) => ({ ...await o<object>(), claimChatTurn: async () => ({ kind: 'run', release: () => undefined }) }));
vi.mock('@sentry/react-router', async (o) => ({ ...await o<object>(), captureException: vi.fn(), captureMessage: vi.fn() }));
// The masters and the article loader are fakes, so the pins do not follow the library's content.
vi.mock('../lib/router-view', async (o) => ({ ...await o<typeof import('../lib/router-view')>(), preferMasters: (handles: string[]) => ({ handles, replaced: [] }) }));
vi.mock('../lib/chat.server', async (o) => ({ ...await o<typeof import('../lib/chat.server')>(), loadMatchedArticlesFromHandles: () => null }));

import { action } from './api.chat';
import { loadBlogIndex } from '../lib/blog-index.server';
import { ROUTER_VERSION } from '../lib/chat-router.server';
import { runPipeline } from '../lib/youtube-bot-pipeline.server';
import { persistYouTubeTurn } from '../lib/youtube-bot-store.server';

const id = '12345678-1234-4234-8234-123456789abc';
const PICK = loadBlogIndex()[0].handle;
const usage = { inputTokens: 5, outputTokens: 6, cacheCreationTokens: 0, cacheReadTokens: 7 };
const says = (content: string, stopReason = 'end_turn') => ({ content, usage, contentBlocks: [], stopReason });
const timeout = Object.assign(new Error('synthetic'), { name: 'TimeoutError' });

function modelAnswers(classifier: unknown, router: unknown) {
  edge.model.mockImplementation(async (body: { messages: Array<{ content: string }> }) => {
    const text = body.messages.at(-1)!.content;
    const out = text.endsWith('Classification:') ? classifier : text.includes('Current query: ') ? router : says('An answer.');
    if (out instanceof Error) throw out;
    return out;
  });
}

let log: { mock: { calls: unknown[][] } };
beforeEach(() => {
  edge.events = [];
  edge.auth.mockResolvedValue({ client: { from: edge.from }, userId: id, customerId: null, admin: null });
  edge.from.mockImplementation((table: string) => {
    const query: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'single', 'maybeSingle', 'update', 'delete', 'retry']) query[m] = () => query;
    query.insert = (row: Record<string, unknown>) => { if (table === 'chat_match_events') edge.events.push(row); return query; };
    query.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: table === 'chat_conversations' ? { id } : [], error: null }).then(ok);
    return query;
  });
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

async function web(body: Record<string, unknown>) {
  const request = new Request('https://drstanfield.com/api/chat?logged_in_customer_id=123', {
    method: 'POST', body: JSON.stringify({ message: 'hello', ...body }), headers: { 'content-type': 'application/json' },
  });
  expect((await action({ request, params: {} } as Parameters<typeof action>[0])).status).toBe(200);
  await new Promise((resolve) => setImmediate(resolve));
  const timing = log.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>).filter((l) => l.evt === 'chat_timing').at(-1);
  return { row: edge.events.pop(), logged: timing?.routerSkipped };
}
async function youtube() {
  const thread = { topLevelCommentId: 'c1', videoId: 'v1', authorDisplayName: 'Viewer', authorChannelId: 'viewer', text: 'hello', publishedAt: '2026-11-26T00:00:00Z' };
  const outcome = await runPipeline(thread, { title: 'A video', handle: 'a-video', url: 'u', tags: [], publishedAt: '2025-03-12T00:00:00Z' }, 'The video body.');
  await persistYouTubeTurn({ thread, outcome, postedYoutubeId: null });
  return edge.events.pop();
}

const NOT_RUN = {
  matched_handles: [], router_version: null, router_latency_ms: null, router_cache_hit: null, router_input_tokens: null,
  router_cache_read_tokens: null, router_output_tokens: null, router_raw: null, router_error: null, router_skipped: true,
};
const RAN = { matched_handles: [PICK], router_version: ROUTER_VERSION, router_latency_ms: expect.any(Number), router_cache_hit: true, router_input_tokens: 5,
  router_cache_read_tokens: 7, router_output_tokens: 6, router_raw: null, router_error: null, router_skipped: false };
const FAILED = { ...RAN, matched_handles: [], router_cache_hit: false, router_input_tokens: 0, router_cache_read_tokens: 0, router_output_tokens: 0, router_error: 'timeout' };

describe('US-15 AC83: router_skipped is true exactly when there is no router result', () => {
  const picks = says(JSON.stringify({ handles: [PICK] }));
  /** `silent` is YouTube's skip reason where it answers nothing. */
  const cases: Array<{ name: string; classifier: unknown; router?: unknown; classification: string; row: object; silent?: string }> = [
    { name: 'ROUTE', classifier: says('ROUTE'), classification: 'ROUTE', row: RAN },
    { name: 'ROUTE, and the router runs out of time', classifier: says('ROUTE'), router: timeout, classification: 'ROUTE', row: FAILED },
    { name: 'GREETING', classifier: says('GREETING'), classification: 'GREETING', row: NOT_RUN, silent: 'classifier=GREETING' },
    { name: 'SPAM', classifier: says('SPAM'), classification: 'SPAM', row: NOT_RUN, silent: 'classifier=SPAM' },
    ...['PRODUCT', 'ACCOUNT', 'MEASUREMENT'].map((word) => ({ name: word, classifier: says(word), classification: word, row: NOT_RUN })),
    { name: 'a word that is no label', classifier: says('PROMOTION'), classification: 'ERROR', row: RAN, silent: 'classifier=ERROR (unparseable)' },
    { name: 'a classifier refusal', classifier: says('', 'refusal'), classification: 'ERROR', row: RAN, silent: 'classifier=ERROR (refusal)' },
    { name: 'a classifier that runs out of time', classifier: timeout, classification: 'ERROR', row: RAN },
  ];
  it.each(cases)('$name', async ({ classifier, router = picks, classification, row, silent }) => {
    modelAnswers(classifier, router);
    const common = { message: 'hello', classification, is_fallback: false, failure_mode: null };
    const logged = row === NOT_RUN;
    expect(await web({})).toEqual({ logged, row: { ...common, ...row, message_id: expect.any(String), conversation_id: id, user_id: id,
      router_context: { platform: 'shopify', first: null, recent: [] } } });
    expect(await web({ localFirst: true })).toEqual({ logged, row: { ...common, ...row, message_id: null, conversation_id: expect.any(String),
      user_id: '87654321-4321-4321-8321-cba987654321', router_context: { platform: 'widget' } } });
    expect(await youtube()).toEqual({ ...common, ...(silent ? NOT_RUN : row), message_id: silent ? null : expect.any(String), conversation_id: id, user_id: 'bot-profile',
      router_context: { platform: 'youtube', videoId: 'v1', commentId: 'c1', followUpCommentId: null, postedYoutubeId: null, posted: !silent, skipReason: silent ?? null } });
  });
});
