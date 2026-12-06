import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// US-15 AC83: the router stage after the router call (the classifier gate,
// US-50 AC14's masters, the content load) is one function on every surface.
// For the same router output, the web chat, Discord and YouTube load the same
// entries in the same order, and each keeps only its own option: the web's open
// post (`articleHandle`), YouTube's video post (`keep`) and YouTube's router model.
// These pins were written against the three copies before they became one, and
// pass unchanged after. The router, classifier and content loader are fakes.

const usage = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };
const mocks = vi.hoisted(() => {
  const ref = (handle: string) => ({ title: handle, handle, url: 'u', tags: [], publishedAt: '2024-01-01T00:00:00Z', type: 'reference' as const, reviewed: '2026-10-20' });
  const post = (handle: string, topics?: string[]) => ({ title: handle, handle, url: 'u', tags: [], publishedAt: '2025-03-12T00:00:00Z', ...(topics ? { topics } : {}),
    commerceUrl: `https://microvitamin.com/blogs/articles/${handle}-commerce` });
  return {
    from: vi.fn(), auth: vi.fn(), route: vi.fn(), classify: vi.fn(), blocks: vi.fn(), ytContext: vi.fn(),
    // The fake loader: an entry it cannot serve is skipped, as the real one skips a file over the cap.
    load: vi.fn((handles: string[]) => handles.length === 0 ? null : {
      content: handles.filter(h => h !== 'tm-unserved').map(h => `<${h}>`).join('\n'),
      titles: [] as string[], skipped: handles.filter(h => h === 'tm-unserved'), reduced: handles.filter(h => h === 'tm-m'),
    }),
    fakes: [ref('tm-m'), post('tm-p1', ['tm-m']), post('tm-p2', ['tm-m']), post('tm-a'), post('tm-unserved')],
  };
});
vi.mock('../lib/blog-index.server', async (original) => {
  const real = await original<typeof import('../lib/blog-index.server')>();
  return { ...real, loadBlogIndex: () => [...real.loadBlogIndex(), ...mocks.fakes] };
});
vi.mock('../lib/route-helpers.server', async (original) => ({
  ...await original<typeof import('../lib/route-helpers.server')>(),
  getAuthenticatedUser: mocks.auth,
}));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('../lib/supabase-identity.server', async (o) => ({ ...await o<object>(), logAudit: vi.fn() }));
vi.mock('../lib/supabase-guest.server', async (o) => ({ ...await o<object>(),
  getOrCreateGuestSession: vi.fn(async () => ({ sessionId: '87654321-4321-4321-8321-cba987654321', sessionToken: 'tok' })) }));
vi.mock('../lib/supabase-account.server', async (o) => ({ ...await o<object>(), getProfile: vi.fn(async () => null) }));
vi.mock('../lib/supabase-client.server', async (o) => ({ ...await o<object>(), createUserClient: vi.fn(() => ({ from: mocks.from })) }));
vi.mock('../lib/chat.server', async (original) => (await import('../lib/chat-server.test-helpers')).chatServerStub(await original<typeof import('../lib/chat.server')>(), {
  loadMatchedArticlesFromHandles: mocks.load,
  buildSystemBlocks: mocks.blocks,
}));
vi.mock('../lib/chat-router.server', async (original) => ({
  ...await original<typeof import('../lib/chat-router.server')>(),
  routeQuery: mocks.route,
}));
vi.mock('../lib/youtube-context', async (original) => ({
  ...await original<typeof import('../lib/youtube-context')>(),
  buildYouTubePlatformContext: mocks.ytContext,
}));
vi.mock('@sentry/react-router', async (original) => ({ ...await original<object>(), captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock('../lib/chat-classifier.server', async (original) => ({
  ...await original<typeof import('../lib/chat-classifier.server')>(),
  classifyMessage: mocks.classify,
}));

import { action } from './api.chat';
import { platformChatCompletion } from '../lib/platform-chat.server';
import { runPipeline } from '../lib/youtube-bot-pipeline.server';
import { YOUTUBE_MODEL } from '../../packages/health-core/src/models';

const id = '12345678-1234-4234-8234-123456789abc';
let inserts: Array<{ table: string; row: Record<string, unknown> }>;
const routerSays = (handles: string[], error: string | null = null) =>
  mocks.route.mockResolvedValue({ handles, rawJson: null, usage, latencyMs: 1, cacheHit: false, error });
const classifierSays = (classification: string) =>
  mocks.classify.mockResolvedValue({ classification, routerSkipped: classification !== 'ROUTE' && classification !== 'ERROR', latencyMs: 0, cacheHit: false, raw: classification, usage, error: null });

beforeEach(() => {
  inserts = [];
  for (const m of [mocks.load, mocks.blocks, mocks.ytContext]) m.mockClear();
  mocks.blocks.mockReturnValue([]);
  mocks.ytContext.mockReturnValue('yt context');
  classifierSays('ROUTE');
  mocks.route.mockReset();
  routerSays([]);
  mocks.auth.mockResolvedValue({ client: { from: mocks.from }, userId: id, customerId: null, admin: null });
  mocks.from.mockReset().mockImplementation((table: string) => {
    const query: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'single', 'maybeSingle', 'update', 'delete']) query[m] = () => query;
    query.insert = (row: Record<string, unknown>) => { inserts.push({ table, row }); return query; };
    query.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: table === 'chat_conversations' ? { id } : [], error: null }).then(resolve);
    return query;
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => { vi.restoreAllMocks(); });

/** What one surface's turn did after the router: what it loaded, what reached the prompt, what it recorded as replaced. */
interface Seen { loaded: string[] | undefined; blogArticles: unknown; replaced: string[]; routerModel: unknown }
const after = (replaced: string[]): Seen => ({
  loaded: mocks.load.mock.calls.at(-1)?.[0],
  blogArticles: mocks.blocks.mock.calls.at(-1)?.[1]?.blogArticles,
  replaced,
  routerModel: mocks.route.mock.calls.at(-1)?.[4],
});

async function web(message: string, articleHandle?: string): Promise<Seen> {
  const request = new Request('https://drstanfield.com/api/chat?logged_in_customer_id=123', {
    method: 'POST', body: JSON.stringify({ message, ...(articleHandle ? { articleHandle } : {}) }), headers: { 'content-type': 'application/json' },
  });
  expect((await action({ request, params: {} } as Parameters<typeof action>[0])).status).toBe(200);
  await new Promise((resolve) => setImmediate(resolve));
  // The web's match row leaves out an empty `replaced`.
  const row = inserts.find(i => i.table === 'chat_match_events')!.row as { router_context: { replaced?: string[] } };
  return after(row.router_context.replaced ?? []);
}
async function discord(message: string): Promise<Seen> {
  const out = await platformChatCompletion({ message, history: [], purpose: 'DISCORD' });
  return after(out.replaced);
}
const entryOf = (handle: string) => ({ title: handle, handle, url: 'u', tags: [], publishedAt: '2025-03-12T00:00:00Z' });
let youtubeLoaded: unknown;
let youtubeSkipped: boolean | undefined;
async function youtube(message: string, videoPost = 'tm-video'): Promise<Seen> {
  const thread = { topLevelCommentId: 'c1', videoId: 'vid1', authorDisplayName: 'Viewer', authorChannelId: 'viewer', text: message, publishedAt: '2026-11-26T00:00:00Z' };
  const out = await runPipeline(thread, entryOf(videoPost), 'The video body.');
  youtubeLoaded = mocks.ytContext.mock.calls.at(-1)?.[3];
  youtubeSkipped = out.routerSkipped;
  return after(out.replaced ?? []);
}

const shared = (loaded: string[], replaced: string[] = []) => {
  const content = loaded.filter(h => h !== 'tm-unserved').map(h => `<${h}>`).join('\n');
  return { loaded, blogArticles: loaded.length ? content : null, replaced };
};

describe('US-15 AC83: the same router output loads the same entries, in the same order, on every surface', () => {
  const cases: Array<{ name: string; picks: string[]; message: string; loaded: string[]; replaced?: string[] }> = [
    { name: 'an older post gives way to its topic master, in its slot', picks: ['tm-a', 'tm-p1'], message: 'Is it worth taking?', loaded: ['tm-a', 'tm-m'], replaced: ['tm-p1'] },
    { name: 'two posts one master covers load the master once', picks: ['tm-p1', 'tm-p2'], message: 'Is it worth taking?', loaded: ['tm-m'], replaced: ['tm-p1', 'tm-p2'] },
    { name: 'a handle the loader cannot serve is passed on and stays out of the content', picks: ['tm-unserved', 'tm-a'], message: 'Tell me more', loaded: ['tm-unserved', 'tm-a'] },
    { name: 'a handle not in the index is passed on as picked', picks: ['tm-unknown-x9', 'tm-a'], message: 'Tell me more', loaded: ['tm-unknown-x9', 'tm-a'] },
    { name: 'an empty router result loads nothing', picks: [], message: 'Tell me more', loaded: [] },
    { name: 'a post the message names by URL stays, with its master after it', picks: ['tm-p1'], message: 'About microvitamin.com/blogs/articles/tm-p1-commerce: still right?', loaded: ['tm-p1', 'tm-m'] },
    { name: 'a master the router picked stays first', picks: ['tm-m', 'tm-p1'], message: 'Is it worth taking?', loaded: ['tm-m'], replaced: ['tm-p1'] },
  ];
  for (const c of cases) {
    it(c.name, async () => {
      routerSays(c.picks);
      const expected = shared(c.loaded, c.replaced);
      expect(await web(c.message)).toEqual({ ...expected, routerModel: undefined });
      expect(await discord(c.message)).toEqual({ ...expected, routerModel: undefined });
      expect(await youtube(c.message)).toEqual({ ...expected, routerModel: YOUTUBE_MODEL });
    });
  }

  it('a router failure loads nothing on every surface', async () => {
    routerSays([], 'timeout');
    for (const run of [web, discord, youtube]) {
      mocks.load.mockClear();
      expect((await run('Tell me more')).loaded).toEqual([]);
    }
  });

  it.each(['PRODUCT', 'ACCOUNT', 'MEASUREMENT'])('when the classifier says %s, no router call and nothing loaded on every surface', async (label) => {
    classifierSays(label);
    routerSays(['tm-a']);
    for (const run of [web, discord, youtube]) {
      mocks.route.mockClear();
      mocks.load.mockClear();
      youtubeSkipped = undefined;
      const seen = await run('Thanks! microvitamin.com/blogs/articles/tm-p1-commerce was great');
      expect(mocks.route).not.toHaveBeenCalled();
      expect(seen).toEqual({ loaded: [], blogArticles: null, replaced: [], routerModel: undefined });
    }
    // These labels are not silent on YouTube: the comment goes on, with the router skipped.
    expect(youtubeSkipped).toBe(true);
  });
});

describe('US-15 AC83: each surface keeps its own option', () => {
  it('web: the "Finding relevant articles" status is written before the router is called', async () => {
    mocks.route.mockRejectedValueOnce(new Error('router down'));
    const request = new Request('https://drstanfield.com/api/chat?logged_in_customer_id=123', {
      method: 'POST', body: JSON.stringify({ message: 'Is it worth taking?', localFirst: true, stream: true }), headers: { 'content-type': 'application/json' },
    });
    const res = await action({ request, params: {} } as Parameters<typeof action>[0]);
    const lines = (await res.text()).trim().split('\n').map(l => JSON.parse(l) as { type: string; text?: string });
    // The router call throws, so a status written after it would never reach the stream.
    expect(lines.filter(l => l.type === 'status').map(l => l.text)).toEqual(['Reading your question', 'Finding relevant articles']);
    expect(lines.at(-1)).toMatchObject({ type: 'done', success: false });
  });

  it('web: the timing mark after the router is taken before the content load', async () => {
    let clock = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    mocks.load.mockImplementationOnce((handles: string[]) => { clock += 10_000; return { content: handles.join(), titles: [], skipped: [], reduced: [] }; });
    routerSays(['tm-a']);
    await web('Tell me more');
    const timing = log.mock.calls.map(c => String(c[0])).filter(l => l.includes('"chat_timing"')).map(l => JSON.parse(l) as { contextMs: number; preLlmMs: number });
    expect(timing).toHaveLength(1);
    expect(timing[0].contextMs).toBeLessThan(10_000);
    expect(timing[0].preLlmMs).toBeGreaterThanOrEqual(10_000);
  });

  it('web: the post the chat is open on stays, with its master beside it', async () => {
    routerSays(['tm-p1']);
    expect((await web('What dose does this post suggest?', 'tm-p1-commerce')).loaded).toEqual(['tm-p1', 'tm-m']);
    expect((await discord('What dose does this post suggest?')).loaded).toEqual(['tm-m']);
  });

  it('YouTube: the video\'s own post stays when picked, its master after it; the other surfaces replace it', async () => {
    routerSays(['tm-p1', 'tm-a']);
    expect(await youtube('Is it worth taking?', 'tm-p1')).toEqual({ ...shared(['tm-p1', 'tm-m', 'tm-a']), routerModel: YOUTUBE_MODEL });
    expect((await discord('Is it worth taking?')).loaded).toEqual(['tm-m', 'tm-a']);
  });

  it('YouTube: the master views name only entries the loader served', async () => {
    routerSays(['tm-unserved', 'tm-a', 'tm-p1']);
    await youtube('Tell me more');
    expect(youtubeLoaded).toEqual(['tm-a', 'tm-m']);
  });

  it('YouTube: a greeting or spam is silent before the router stage; Discord drops only spam', async () => {
    routerSays(['tm-a']);
    for (const label of ['GREETING', 'SPAM']) {
      classifierSays(label);
      mocks.load.mockClear();
      await youtube('Hello!');
      expect(mocks.load).not.toHaveBeenCalled();
    }
    classifierSays('GREETING');
    expect((await discord('Hello!')).loaded).toEqual([]);
    classifierSays('SPAM');
    mocks.load.mockClear();
    await discord('Buy now');
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
