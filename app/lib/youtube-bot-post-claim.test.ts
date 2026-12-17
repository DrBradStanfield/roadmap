/**
 * US-27 AC5, US-09 AC31: the bot marks a claimed comment as posting before it
 * posts, so one comment gets at most one public reply.
 *
 * Driven through startYouTubeBot on a fake clock, as youtube-bot-tick-overlap.test.ts.
 * Fakes only: real supabase-js over a small PostgREST (as youtube-bot-video-cap-page.test.ts)
 * that applies each UPDATE's and DELETE's WHERE when the request arrives, a stubbed
 * global fetch for Google, and a mocked runPipeline. Each "machine" is a fresh
 * module instance (vi.resetModules) on the one shared table.
 *
 * The cleanup is a plain DELETE of old posted=false rows (US-15 AC68); the fake stamps each claim's
 * processed_at as Postgres's default does. Tests that set claimsBornOld stand for "the claim is past
 * the cleanup window", so cleanup would remove it unless it is marked posted. The fake also keeps the
 * old youtube_bot_cleanup_skipped RPC as its SQL reads (keep the newest 200 posted=false rows), so the
 * AC68 regression test fails on code that still calls it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = {
  id: number; youtube_comment_id: string; posted: boolean; video_id: string | null;
  posted_at: string | null; posted_youtube_id: string | null; user_channel: string | null;
  user_comment: string | null; reply_text: string | null; processed_at?: string; classification?: string | null;
  router_handles?: string[] | null;
};
type Req = { method: string; path: string; params: URLSearchParams; body: string; prefer: string };

const db = vi.hoisted(() => {
  Object.assign(process.env, {
    YOUTUBE_BOT_CHANNEL_ID: 'UC_brad', YOUTUBE_BOT_CLIENT_ID: 'synthetic-client',
    YOUTUBE_BOT_CLIENT_SECRET: 'synthetic-secret', YOUTUBE_BOT_REFRESH_TOKEN: 'synthetic-refresh',
  });
  // persistYouTubeTurn is a no-op without a bot profile: the chat tables are out of scope.
  delete process.env.YOUTUBE_BOT_PROFILE_ID;
  delete process.env.DISCORD_BOT_PROFILE_ID;
  return {
    table: [] as Row[],
    /** chat_match_events rows, seeded by a test (persistYouTubeTurn itself is observed, not run). */
    events: [] as Array<Record<string, unknown>>,
    nextId: 1,
    /** Claims are stamped 30 days old, past the cleanup window. */
    claimsBornOld: false,
    requests: [] as Req[],
    /** Answers a request instead of the table when it returns a Response. */
    fail: null as null | ((r: Req) => Response | null),
  };
});

const spy = vi.hoisted(() => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
/** The mark token's draw (randomInt): a fixed value when a test sets one, else the real draw. */
const draw = vi.hoisted(() => ({ fixed: null as number | null }));
vi.mock('node:crypto', async (orig) => {
  const real = await orig<typeof import('node:crypto')>();
  return { ...real, randomInt: ((...a: Parameters<typeof real.randomInt>) => draw.fixed ?? real.randomInt(...a)) as typeof real.randomInt };
});

vi.mock('@sentry/react-router', () => ({
  captureException: (...a: unknown[]) => spy.captureException(...a),
  captureMessage: (...a: unknown[]) => spy.captureMessage(...a),
}));

const ctl = vi.hoisted(() => ({
  pipelineCalls: [] as string[],
  /** The text of each comment the pipeline ran on, in order. */
  pipelineTexts: [] as string[],
  /** Holds the next pipeline answers until released; null runs at once. */
  hold: null as null | Array<() => void>,
  /** The model declines (SKIP_NO_REPLY) instead of answering. */
  skip: false,
  /** The video has no readable companion article. */
  noVideo: false,
}));
vi.mock('./youtube-bot-pipeline.server', async (orig) => ({
  ...(await orig<typeof import('./youtube-bot-pipeline.server')>()),
  loadVideoBody: () => ctl.noVideo ? null : ({ entry: { title: 'T', handle: 'h', url: 'https://example.test/h', tags: [], publishedAt: '2026-09-01' }, body: 'body' }),
  runPipeline: async (thread: { topLevelCommentId: string; text: string }) => {
    ctl.pipelineCalls.push(thread.topLevelCommentId);
    ctl.pipelineTexts.push(thread.text);
    if (ctl.hold) await new Promise<void>((resolve) => ctl.hold!.push(resolve));
    if (ctl.skip) return { posted: false, skipReason: 'main-LLM returned SKIP_NO_REPLY', classification: 'ROUTE', routerHandles: [] };
    return { posted: true, replyText: `Answer ${MARKER} for you`, classification: 'QUESTION', routerHandles: [] };
  },
}));

// The stored turn (chat tables) is observed here, not run: those tables are out of this fake's scope.
const persisted = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('./youtube-bot-store.server', async (orig) => ({
  ...(await orig<typeof import('./youtube-bot-store.server')>()),
  persistYouTubeTurn: async (p: Record<string, unknown>) => { persisted.push(p); },
}));

vi.mock('./supabase-client.server', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const json = (v: unknown, status = 200, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', ...headers } });
  const NOT_FILTERS = new Set(['on_conflict', 'select', 'order', 'limit', 'columns']);

  function predicate(path: string, raw: string): (r: Record<string, unknown>) => boolean {
    const dot = raw.indexOf('.');
    const op = raw.slice(0, dot);
    const value = raw.slice(dot + 1);
    // `col->>key` reads a JSON field as text, as PostgREST does.
    const [column, key] = path.split('->>');
    if (key) {
      const inner = predicate('v', raw);
      return (r) => inner({ v: (r[column] as Record<string, unknown> | null)?.[key] ?? null });
    }
    if (op === 'eq') return (r) => r[column] !== null && String(r[column]) === value;
    if (op === 'gt') return (r) => Number(r[column]) > Number(value);
    if (op === 'gte') return (r) => r[column] !== null && String(r[column]) >= value;
    if (op === 'lt') return (r) => r[column] != null && String(r[column]) < value;
    if (raw === 'is.null') return (r) => r[column] == null;
    if (raw === 'not.is.null') return (r) => r[column] != null;
    if (op === 'in') {
      const list = new Set(value.slice(1, -1).split(',').map((v) => v.replace(/^"(.*)"$/, '$1')));
      return (r) => list.has(String(r[column]));
    }
    throw new Error(`fake PostgREST: unsupported operator ${op}`);
  }

  async function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const req: Req = {
      method: init?.method ?? 'GET', path: url.pathname, params: url.searchParams,
      body: typeof init?.body === 'string' ? init.body : '', prefer: headers.get('prefer') ?? '',
    };
    db.requests.push(req);
    const injected = db.fail?.(req);
    if (injected) return injected;

    if (url.pathname === '/rest/v1/rpc/youtube_bot_cleanup_skipped') {
      const keep = new Set(db.table.filter((r) => !r.posted).sort((a, b) => b.id - a.id).slice(0, 200).map((r) => r.id));
      db.table = db.table.filter((r) => r.posted || keep.has(r.id));
      return new Response(null, { status: 204 });
    }
    const preds = [...url.searchParams].filter(([k]) => !NOT_FILTERS.has(k)).map(([k, v]) => predicate(k, v));
    if (url.pathname === '/rest/v1/chat_match_events') {
      // The stored turns: only a read and an update are modelled (a withdrawn kept answer's, US-27 AC6).
      const found = db.events.filter((e) => preds.every((p) => p(e)));
      if (req.method === 'PATCH') for (const e of found) Object.assign(e, JSON.parse(req.body));
      return req.method === 'PATCH' ? new Response(null, { status: 204 }) : json(found);
    }
    if (url.pathname !== '/rest/v1/youtube_bot_log') return json({ message: `not modelled: ${url.pathname}` }, 404);

    // Applied now, as Postgres applies a WHERE when the statement runs.
    const hits = () => db.table.filter((r) => preds.every((p) => p(r as unknown as Record<string, unknown>)));
    const select = url.searchParams.get('select')?.split(',') ?? null;
    const shape = (rows: Row[]) => rows.map((r) => (select ? Object.fromEntries(select.map((c) => [c, (r as Record<string, unknown>)[c]])) : r));

    switch (req.method) {
      case 'HEAD':
        return new Response(null, { status: 200, headers: { 'content-range': `*/${hits().length}` } });
      case 'GET': {
        const order = url.searchParams.get('order');
        let rows = hits();
        if (order === 'id.asc') rows = [...rows].sort((a, b) => a.id - b.id);
        else if (order === 'posted_at.desc') rows = [...rows].sort((a, b) => String(b.posted_at).localeCompare(String(a.posted_at)));
        else if (order) return json({ message: `order ${order} not modelled` }, 400);
        return json(shape(rows.slice(0, Number(url.searchParams.get('limit') ?? Infinity))));
      }
      case 'POST': {
        const row = JSON.parse(req.body) as Partial<Row>;
        if (db.table.some((r) => r.youtube_comment_id === row.youtube_comment_id)) {
          // ON CONFLICT DO NOTHING answers no row; a plain insert is refused, as Postgres does.
          if (/resolution=ignore-duplicates/.test(req.prefer) && url.searchParams.get('on_conflict') === 'youtube_comment_id') return json([], 201);
          return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);
        }
        const full: Row = {
          id: db.nextId++, youtube_comment_id: '', posted: false, video_id: null, posted_at: null,
          posted_youtube_id: null, user_channel: null, user_comment: null, reply_text: null, classification: null,
          processed_at: new Date(Date.now() - (db.claimsBornOld ? 30 * 86_400_000 : 0)).toISOString(), ...row,
        };
        db.table.push(full);
        return json(shape([full]), 201);
      }
      case 'PATCH': {
        const patch = JSON.parse(req.body) as Partial<Row>;
        const rows = hits();
        for (const r of rows) Object.assign(r, patch);
        return req.prefer.includes('return=representation') ? json(shape(rows)) : new Response(null, { status: 204 });
      }
      case 'DELETE': {
        const gone = new Set(hits());
        db.table = db.table.filter((r) => !gone.has(r));
        return new Response(null, { status: 204 });
      }
      default:
        return json({ message: req.method }, 405);
    }
  }

  return {
    supabaseAdmin: createClient('https://abcdefghijklmnopqrst.supabase.co', 'service-role-key', {
      global: { fetch: fakeFetch },
      auth: { persistSession: false, autoRefreshToken: false },
    }),
  };
});

// ---------------------------------------------------------------------------
// Google
// ---------------------------------------------------------------------------

/** In every viewer comment and every model answer; it must never reach a log, Sentry or the posting mark. */
const MARKER = 'zebra-marker-9931';
/** In every Google error body; the bot must never log or report a body. */
const GOOGLE_BODY = 'google-body-sentinel-4417';
/** One serializer for every sentinel check: expands an Error, even one nested in an object, which JSON.stringify turns into {}. */
const dump = (a: unknown) => (a instanceof Error ? `${a.name} ${a.message} ${a.stack}` : JSON.stringify(a, (_k, v) => (v instanceof Error ? `${v.message} ${v.stack}` : v)) ?? String(a));
const NOW = new Date('2026-11-12T10:00:00.000Z');
const FIRST_TICK_MS = 30_000;
const TICK_MS = 30 * 60_000;

type PostPlan = 'ok' | 'timeout' | 'hang' | { status: number; reason?: string; message?: string } | (() => Promise<Response>);
type Reply = { id: string; author: string; channel: string; text: string; publishedAt: string };

const g = {
  threads: [] as string[],
  replies: new Map<string, Reply[]>(),
  posts: [] as Array<{ parentId: string; text: string }>,
  plan: [] as PostPlan[],
  calls: [] as string[],
  /** Threads Google no longer lists, and threads that no longer take replies. */
  gone: new Set<string>(),
  closed: new Set<string>(),
  /** A thread read by id that Google refuses, and reply lists that have a next page. */
  threadFail: new Map<string, { status: number; reason: string }>(),
  repliesFail: new Map<string, { status: number; reason: string }>(),
  morePages: new Set<string>(),
};

function googleError(status: number, reason = 'forbidden', message = `Refused ${GOOGLE_BODY}`): Response {
  return new Response(JSON.stringify({ error: { code: status, message, errors: [{ reason, domain: 'youtube.comment', message }] } }), { status });
}

async function googleFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(String(input));
  g.calls.push(`${init?.method ?? 'GET'} ${url.pathname}`);
  const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  if (url.hostname === 'oauth2.googleapis.com') return json({ access_token: 'test-access', expires_in: 3600 });
  if (url.pathname === '/youtube/v3/channels') return json({ items: [{ snippet: { customUrl: '@drbrad' } }] });
  if (url.pathname === '/youtube/v3/commentThreads' && url.searchParams.has('id')) {
    // One thread by id (a kept answer's check, US-27 AC6): gone or closed as the test sets.
    const id = url.searchParams.get('id')!;
    const fail = g.threadFail.get(id);
    if (fail) return googleError(fail.status, fail.reason);
    return json({ items: g.gone.has(id) ? [] : [{ snippet: { canReply: !g.closed.has(id) } }] });
  }
  if (url.pathname === '/youtube/v3/commentThreads') {
    return json({ items: g.threads.map((id) => ({ snippet: { videoId: 'v1', canReply: true, topLevelComment: { id, snippet: {
      authorDisplayName: 'Viewer', authorChannelId: { value: 'UC_viewer' },
      textOriginal: `${MARKER} how much magnesium should I take each day`,
      publishedAt: new Date(NOW.getTime() - 3_600_000).toISOString(),
    } } } })) });
  }
  if (url.pathname === '/youtube/v3/comments' && (init?.method ?? 'GET') === 'GET') {
    const parentId = url.searchParams.get('parentId')!;
    const fail = g.repliesFail.get(parentId);
    if (fail) return googleError(fail.status, fail.reason);
    return json({ ...(g.morePages.has(parentId) && { nextPageToken: 'page-2' }), items: (g.replies.get(parentId) ?? []).map((r) => ({ id: r.id, snippet: {
      authorDisplayName: r.author, authorChannelId: { value: r.channel }, textOriginal: r.text, publishedAt: r.publishedAt,
    } })) });
  }
  if (url.pathname === '/youtube/v3/comments' && init?.method === 'POST') {
    const { snippet } = JSON.parse(String(init.body)) as { snippet: { parentId: string; textOriginal: string } };
    g.posts.push({ parentId: snippet.parentId, text: snippet.textOriginal });
    const plan = g.plan.shift() ?? 'ok';
    if (plan === 'ok') return json({ id: `posted-${g.posts.length}` });
    // Google took the request; our side gave up at the deadline.
    if (plan === 'timeout') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    if (plan === 'hang') return new Promise<Response>(() => {});
    if (typeof plan === 'function') return plan();
    return googleError(plan.status, plan.reason, plan.message);
  }
  return new Response('not modelled', { status: 404 });
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

type Bot = typeof import('./youtube-bot.server') & Pick<typeof import('./youtube-bot-store.server'), 'readPostingCaps'>;
let machines: Bot[] = [];

/** A fresh process on the shared table: a new module instance, which auto-starts on import. */
async function bootMachine(): Promise<Bot> {
  vi.resetModules();
  const m = { ...(await import('./youtube-bot.server')), readPostingCaps: (await import('./youtube-bot-store.server')).readPostingCaps };
  machines.push(m);
  return m;
}

const logLines = () => vi.mocked(console.log).mock.calls.map((c) => c[0]).filter((l): l is string => typeof l === 'string');
const tickLogs = () => logLines().filter((l) => l.startsWith('{"evt":"youtube_bot_tick"')).map((l) => JSON.parse(l) as Record<string, unknown>);

/** Advances the clock, then waits for `n` tick log lines in all. */
async function tickTo(ms: number, n: number): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.waitFor(() => expect(tickLogs()).toHaveLength(n), { timeout: 3000, interval: 1 });
}

const row = (id: string) => db.table.find((r) => r.youtube_comment_id === id);
/** The end-of-tick cleanup (US-15 AC68), the only request filtered by processed_at. */
const isCleanup = (r: Req) => r.params.has('processed_at');
/** Requests on the table, the cleanup left out: the claim lifecycle's own reads and writes. */
const tableReqs = (method: string) => db.requests.filter((r) => r.path === '/rest/v1/youtube_bot_log' && r.method === method && !isCleanup(r));
/** The posting mark: an UPDATE guarded by posted=false that sets posted=true. */
const markReqs = () => tableReqs('PATCH').filter((r) => r.params.get('posted') === 'eq.false' && (JSON.parse(r.body) as { posted?: boolean }).posted === true);
const markToken = (r: Req) => (JSON.parse(r.body) as { posted_at: string }).posted_at;

function seedPosted(id: string, over: Partial<Row> = {}): Row {
  const r: Row = {
    id: db.nextId++, youtube_comment_id: id, posted: true, video_id: 'v1',
    posted_at: new Date(NOW.getTime() - 3_600_000).toISOString(), posted_youtube_id: `bot-${id}`,
    user_channel: 'Viewer', user_comment: 'earlier comment', reply_text: 'earlier reply', ...over,
  };
  db.table.push(r);
  return r;
}

/** A claim with no decision recorded on it, made `ageMs` before NOW. */
function seedClaim(id: string, ageMs: number): void {
  db.table.push({
    id: db.nextId++, youtube_comment_id: id, posted: false, video_id: null, posted_at: null, posted_youtube_id: null,
    user_channel: null, user_comment: null, reply_text: null, classification: null,
    processed_at: new Date(NOW.getTime() - ageMs).toISOString(),
  });
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  vi.setSystemTime(NOW);
  process.env.YOUTUBE_BOT_FORCE_START = 'true';
  Object.assign(db, { table: [], events: [], nextId: 1, claimsBornOld: false, requests: [], fail: null });
  Object.assign(g, { threads: [], replies: new Map(), posts: [], plan: [], calls: [], gone: new Set(), closed: new Set(), threadFail: new Map(), repliesFail: new Map(), morePages: new Set() });
  Object.assign(ctl, { pipelineCalls: [], pipelineTexts: [], hold: null, skip: false, noVideo: false });
  draw.fixed = null;
  persisted.length = 0;
  spy.captureException.mockReset();
  spy.captureMessage.mockReset();
  vi.stubGlobal('fetch', vi.fn(googleFetch));
  for (const level of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

afterEach(async () => {
  for (const m of machines) m.stopYouTubeBot();
  machines = [];
  delete process.env.YOUTUBE_BOT_FORCE_START;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// Design §6 pins
// ---------------------------------------------------------------------------

describe('US-27 AC5: a post whose outcome is unknown is counted and never posted again', () => {
  it('a post that times out after Google took it: posted=true with no id, counted, no second post', async () => {
    g.threads = ['c1'];
    g.plan = ['timeout'];
    db.claimsBornOld = true; // cleanup would remove the claim unless it is marked posted
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: null, video_id: 'v1' });
    expect(tickLogs()[0]).toMatchObject({ posted: 0, unknown: 1, dailyTotal: 1 });

    await tickTo(TICK_MS, 2);
    expect(g.posts).toHaveLength(1);
    expect(ctl.pipelineCalls).toEqual(['c1']);
  });

  it('the success write fails after a 200: the row stays posted, no second post', async () => {
    g.threads = ['c1'];
    db.claimsBornOld = true;
    db.fail = (r) => (r.method === 'PATCH' && r.body.includes('posted_youtube_id')
      ? new Response(JSON.stringify({ message: 'synthetic outage' }), { status: 503 }) : null);
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(row('c1')).toMatchObject({ posted: true });

    await tickTo(TICK_MS, 2);
    expect(g.posts).toHaveLength(1);
  });

  it('a 503 from Google is unknown: the tick log and the daily cap count it, so the cap stops one post earlier', async () => {
    for (let i = 0; i < 48; i++) seedPosted(`old-${i}`, { video_id: `old-video-${i}`, posted_at: '2026-11-12T01:00:00.000Z' });
    g.threads = ['c1', 'c2', 'c3'];
    g.plan = [{ status: 503, reason: 'backendError' }, 'ok'];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(g.posts.map((p) => p.parentId)).toEqual(['c1', 'c2']); // 48 + 2 = the cap of 50
    expect(tickLogs()[0]).toMatchObject({ posted: 1, unknown: 1, followUpsUnknown: 0, dailyTotal: 50 });
    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: null });
  });

  it('R2: an unknown post stores the turn as a success does, with no posted id', async () => {
    g.threads = ['c1'];
    g.plan = ['timeout'];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({
      thread: expect.objectContaining({ topLevelCommentId: 'c1', videoId: 'v1' }),
      outcome: expect.objectContaining({ posted: true, classification: 'QUESTION' }),
      postedYoutubeId: null,
      followUpCommentId: null,
    });
  });

  it('a 400 processingFailure is unknown (Q4): counted and kept', async () => {
    g.threads = ['c1'];
    g.plan = [{ status: 400, reason: 'processingFailure' }];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: null });
    expect(tickLogs()[0]).toMatchObject({ unknown: 1 });
  });

  it('the follow-up path: a timed-out follow-up is counted and never posted again', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    g.replies.set('T1', [
      { id: 'bot-1', author: 'Dr Brad', channel: 'UC_brad', text: 'first answer', publishedAt: '2026-11-12T09:10:00.000Z' },
      { id: 'T1.r2', author: 'Viewer', channel: 'UC_viewer', text: `${MARKER} and what about at night?`, publishedAt: '2026-11-12T09:50:00.000Z' },
    ]);
    g.plan = ['timeout'];
    db.claimsBornOld = true;
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(row('T1.r2')).toMatchObject({ posted: true, posted_youtube_id: null, video_id: 'v1' });
    expect(tickLogs()[0]).toMatchObject({ followUpsPosted: 0, followUpsUnknown: 1, dailyTotal: 2 });

    await tickTo(TICK_MS, 2);
    expect(g.posts).toHaveLength(1);
  });
});

describe('US-27 AC5: the posting mark comes before the post', () => {
  it('a failed mark posts nothing, removes the claim, and the next tick posts once', async () => {
    g.threads = ['c1'];
    let failed = false;
    db.fail = (r) => {
      if (failed || !(r.method === 'PATCH' && r.params.get('posted') === 'eq.false')) return null;
      failed = true;
      return new Response(JSON.stringify({ message: 'synthetic outage' }), { status: 503 });
    };
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(markReqs()).toHaveLength(1);
    expect(g.posts).toHaveLength(0);
    expect(row('c1')).toBeUndefined();

    await tickTo(TICK_MS, 2);
    expect(g.posts).toHaveLength(1);
    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: 'posted-1' });
  });

  it('condition 2: the mark is an UPDATE with no select, read back by a separate SELECT on its token', async () => {
    g.threads = ['c1'];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    const [mark] = markReqs();
    expect(mark).toBeDefined();
    expect(mark.params.has('select')).toBe(false);
    expect(mark.prefer).not.toContain('return=representation');
    const token = markToken(mark);
    const after = db.requests.slice(db.requests.indexOf(mark) + 1);
    expect(after[0]).toMatchObject({ method: 'GET', path: '/rest/v1/youtube_bot_log' });
    expect(after[0].params.get('posted_at')).toBe(`eq.${token}`);
    expect(g.posts).toHaveLength(1);
  });

  for (const [name, answer] of [
    // 500, not 503: postgrest-js retries a GET on 503 with a backoff this fake clock would have to walk.
    ['fails', () => new Response(JSON.stringify({ message: 'synthetic outage' }), { status: 500 })],
    ['is unreadable', () => new Response('<html>gateway</html>', { status: 200 })],
  ] as const) {
    it(`condition 2: a read-back that ${name} counts as not verified: no post`, async () => {
      g.threads = ['c1'];
      db.fail = (r) => (r.method === 'GET' && r.params.has('posted_at') && r.params.get('posted_at')!.startsWith('eq.') ? answer() : null);
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);

      expect(markReqs()).toHaveLength(1);
      expect(g.posts).toHaveLength(0);
      expect(row('c1')).toBeUndefined(); // released, so a later tick retries
    });
  }

  it('US-27 AC5a (H50): a failed mark unclaims its own claim row only, never a fresh claim another machine made after the release', async () => {
    g.threads = ['c1'];
    let fresh: Row | undefined;
    db.fail = (r) => {
      // The mark lands but its read-back fails: A deletes its marked row, then unclaims.
      if (r.method === 'GET' && r.params.get('posted_at')?.startsWith('eq.')) {
        return new Response(JSON.stringify({ message: 'synthetic outage' }), { status: 500 });
      }
      // Between A's release and A's unclaim, machine B sees the comment free and claims it.
      if (!fresh && r.method === 'DELETE' && r.params.get('posted') === 'eq.false') {
        fresh = { id: db.nextId++, youtube_comment_id: 'c1', posted: false, video_id: null, posted_at: null,
          posted_youtube_id: null, user_channel: null, user_comment: null, reply_text: null };
        db.table.push(fresh);
      }
      return null;
    };
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(fresh).toBeDefined();
    expect(g.posts).toHaveLength(0);
    // B's claim survives A's unclaim, so B's mark can find it.
    expect(db.table.filter((r) => r.youtube_comment_id === 'c1')).toEqual([fresh]);
  });
});

describe('US-27 AC5: a definite refusal releases the mark (Q3)', () => {
  for (const [name, plan, sentry] of [
    ['a 400 not-replyable', { status: 400, reason: 'badRequest', message: "Not all comments can be replied to. Check the comment thread's canReply field." }, false],
    ['a 403 forbidden', { status: 403, reason: 'forbidden' }, true],
  ] as const) {
    it(`${name} reverts to a plain claim, by its token: not counted, not retried`, async () => {
      g.threads = ['c1'];
      g.plan = [plan];
      const bot = await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);

      expect(row('c1')).toMatchObject({ posted: false, posted_at: null, video_id: null });
      const revert = tableReqs('PATCH').find((r) => (JSON.parse(r.body) as { posted?: boolean }).posted === false);
      expect(revert?.params.get('posted_at')).toBe(`eq.${markToken(markReqs()[0])}`);
      expect(revert?.params.get('youtube_comment_id')).toBe('eq.c1');
      expect((await bot.readPostingCaps()).dailyCount).toBe(0);
      expect(tickLogs()[0]).toMatchObject({ posted: 0, unknown: 0, skipped: 1 });
      expect(spy.captureException).not.toHaveBeenCalled();
      expect(spy.captureMessage.mock.calls.length > 0).toBe(sentry);

      await tickTo(TICK_MS, 2);
      expect(ctl.pipelineCalls).toEqual(['c1']);
    });
  }

  it('condition 4: the revert cannot touch a row another machine has since marked', async () => {
    g.threads = ['c1'];
    const theirs = '2026-11-12T10:00:30.000123Z';
    g.plan = [async () => {
      Object.assign(row('c1')!, { posted: true, posted_at: theirs }); // another machine's mark lands meanwhile
      return googleError(403);
    }];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(row('c1')).toMatchObject({ posted: true, posted_at: theirs, video_id: 'v1' });
    expect(tableReqs('DELETE')).toHaveLength(0);
  });

  for (const [name, plan] of [
    ['401', { status: 401, reason: 'authError' }],
    ['429', { status: 429, reason: 'rateLimitExceeded' }],
    ['403 quotaExceeded', { status: 403, reason: 'quotaExceeded' }],
    ['403 rateLimitExceeded (R1)', { status: 403, reason: 'rateLimitExceeded' }],
  ] as const) {
    it(`a ${name} keeps the answer owed on the row, by its token, and ends this tick's posting; a later tick posts it`, async () => {
      seedPosted('T1', { posted_youtube_id: 'bot-1' });
      g.replies.set('T1', [
        { id: 'bot-1', author: 'Dr Brad', channel: 'UC_brad', text: 'first answer', publishedAt: '2026-11-12T09:10:00.000Z' },
        { id: 'T1.r2', author: 'Viewer', channel: 'UC_viewer', text: `${MARKER} and what about at night?`, publishedAt: '2026-11-12T09:50:00.000Z' },
      ]);
      g.threads = ['c1', 'c2', 'c3'];
      g.plan = [plan];
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);

      expect(g.posts).toHaveLength(1);
      expect(ctl.pipelineCalls).toEqual(['c1']); // no model call for c2, c3 or the follow-up
      expect(row('c1')).toMatchObject({ posted: false, posted_at: null, posted_youtube_id: null, reply_text: g.posts[0].text });
      expect(tableReqs('DELETE')).toHaveLength(0);
      const keep = tableReqs('PATCH').find((r) => (JSON.parse(r.body) as { reply_text?: string }).reply_text === g.posts[0].text);
      expect(keep?.params.get('posted_at')).toBe(`eq.${markToken(markReqs()[0])}`);
      expect(g.calls.filter((c) => c === 'GET /youtube/v3/comments')).toHaveLength(0); // no follow-up scan

      await tickTo(TICK_MS, 2);
      expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
      expect(g.posts[1]).toEqual(g.posts[0]); // the kept answer, posted as generated
      expect(ctl.pipelineCalls.filter((c) => c === 'c1')).toHaveLength(1);
    });
  }
});

// ---------------------------------------------------------------------------
// The owner's conditions
// ---------------------------------------------------------------------------

const UNKNOWN = 'YouTube bot: post outcome unknown';
const UNKNOWN_400 = 'YouTube bot: post outcome unknown (unreadable 400)';

/** Google answered with a status, then the body stream broke (a reset socket, or the deadline mid-body). */
const brokenBody = (status: number) => async () => new Response(
  new ReadableStream({ start(c) { c.error(new TypeError(`terminated ${GOOGLE_BODY}`)); } }), { status });

describe('Codex review: a status whose body cannot be read keeps its status', () => {
  /** Every console and Sentry argument, as text: the stream error carries the Google-body sentinel. */
  const reported = () => [
    ...(['log', 'warn', 'error', 'info'] as const).flatMap((l) => vi.mocked(console[l]).mock.calls.flat()),
    ...spy.captureException.mock.calls.flat(),
    ...spy.captureMessage.mock.calls.flat(),
  ].map(dump).join('\n');

  for (const status of [401, 429]) {
    it(`a ${status} with a broken body still keeps the answer owed by its token and halts the tick`, async () => {
      g.threads = ['c1', 'c2'];
      g.plan = [brokenBody(status)];
      const tokenCalls = () => g.calls.filter((c) => c === 'POST /token').length;
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);

      expect(ctl.pipelineCalls).toEqual(['c1']); // no model call for c2
      expect(row('c1')).toMatchObject({ posted: false, reply_text: expect.any(String) });
      expect(tickLogs()[0]).toMatchObject({ halted: 'accountWide' }); // N2
      const keep = tableReqs('PATCH').find((r) => (JSON.parse(r.body) as { reply_text?: unknown }).reply_text);
      expect(keep?.params.get('posted_at')).toBe(`eq.${markToken(markReqs()[0])}`);

      await tickTo(TICK_MS, 2);
      if (status === 401) expect(tokenCalls()).toBe(2); // the bad token was dropped
      expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
      expect(reported()).not.toContain(GOOGLE_BODY);
    });
  }

  // A 400 may be processingFailure, which Google may have taken (Q4): without its body it is unknown.
  for (const status of [200, 400]) {
    it(`a ${status} with a broken body is unknown: the mark is kept and counted`, async () => {
      g.threads = ['c1'];
      g.plan = [brokenBody(status)];
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);

      expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: null, video_id: 'v1' });
      expect(tickLogs()[0]).toMatchObject({ posted: 0, unknown: 1, dailyTotal: 1 });
      expect(reported()).not.toContain(GOOGLE_BODY);
      // N2: the status tells an unreadable 2xx from an unreadable 400 in triage.
      // N1: an unreadable 400 has its own fixed message, so Sentry gives it its own issue.
      expect(spy.captureMessage).toHaveBeenCalledWith(status === 400 ? UNKNOWN_400 : UNKNOWN, expect.objectContaining({
        tags: { feature: 'youtube-bot', subsystem: 'post', why: 'unreadable', status: String(status) },
      }));
    });
  }

  // N3: a readable 400 with no reason code (a proxy's HTML page) may hide processingFailure: unknown, not refused.
  it('a readable 400 whose body is not JSON is unknown: the mark is kept, counted, never posted again', async () => {
    g.threads = ['c1'];
    g.plan = [async () => new Response(`<html>Bad Request ${GOOGLE_BODY}</html>`, { status: 400 })];
    const bot = await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: null, video_id: 'v1' });
    expect(tickLogs()[0]).toMatchObject({ posted: 0, unknown: 1, dailyTotal: 1 });
    expect((await bot.readPostingCaps()).dailyCount).toBe(1);
    expect(spy.captureMessage).toHaveBeenCalledWith(UNKNOWN_400, expect.objectContaining({
      level: 'error', // (b): an unreadable 400 alerts
      tags: { feature: 'youtube-bot', subsystem: 'post', why: 'unreadable', status: '400' },
    }));
    expect(reported()).not.toContain(GOOGLE_BODY);

    await tickTo(TICK_MS, 2);
    expect(g.posts).toHaveLength(1);
  });

  it('(b) a 5xx unknown stays a warning', async () => {
    g.threads = ['c1'];
    g.plan = [{ status: 503 }];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(spy.captureMessage).toHaveBeenCalledWith(UNKNOWN, expect.objectContaining({
      level: 'warning', tags: { feature: 'youtube-bot', subsystem: 'post', why: '5xx' },
    }));
    expect(spy.captureMessage).not.toHaveBeenCalledWith(UNKNOWN_400, expect.anything());
  });

  it('a readable JSON 400 with a real reason stays refused: the mark is reverted, not counted', async () => {
    g.threads = ['c1'];
    g.plan = [{ status: 400, reason: 'invalidCommentText' }];
    const bot = await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(row('c1')).toMatchObject({ posted: false, posted_at: null, video_id: null });
    expect((await bot.readPostingCaps()).dailyCount).toBe(0);
    expect(tickLogs()[0]).toMatchObject({ posted: 0, unknown: 0, skipped: 1 });
  });
});

/** A 400 with no reason code: unknown, mark kept (N3). */
const html400 = async () => new Response('<html>Bad Request</html>', { status: 400 });

describe('(c) the second unreadable 400 in one tick ends its posting', () => {
  const seedFollowUp = (thread: string) => {
    seedPosted(thread, { posted_youtube_id: `bot-${thread}` });
    g.replies.set(thread, [
      { id: `bot-${thread}`, author: 'Dr Brad', channel: 'UC_brad', text: 'first answer', publishedAt: '2026-11-12T09:10:00.000Z' },
      { id: `${thread}.r2`, author: 'Viewer', channel: 'UC_viewer', text: `${MARKER} and what about at night?`, publishedAt: '2026-11-12T09:50:00.000Z' },
    ]);
  };

  it('two in one tick: the second halts, no further model call or follow-up; both marks kept and counted', async () => {
    seedFollowUp('T1');
    g.threads = ['c1', 'c2', 'c3'];
    g.plan = [html400, html400];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(ctl.pipelineCalls).toEqual(['c1', 'c2']); // no model call for c3 or the follow-up
    expect(g.calls.filter((c) => c === 'GET /youtube/v3/comments')).toHaveLength(0); // no follow-up scan
    for (const id of ['c1', 'c2']) expect(row(id)).toMatchObject({ posted: true, posted_youtube_id: null });
    expect(tickLogs()[0]).toMatchObject({ posted: 0, unknown: 2, followUpsUnknown: 0, halted: 'unreadable400' });

    // The next tick starts fresh: c3 and the follow-up are answered.
    await tickTo(TICK_MS, 2);
    expect(row('c3')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
    expect(row('T1.r2')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
  });

  // US-15 AC71 (lead H49): an account-wide refusal ends this tick's posting, follow-ups included; the next tick posts.
  it('an account-wide refusal skips this tick\'s follow-ups only', async () => {
    seedFollowUp('T1');
    g.threads = ['c1'];
    g.plan = [{ status: 403, reason: 'quotaExceeded' }];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(g.calls.filter((c) => c === 'GET /youtube/v3/comments')).toHaveLength(0);
    expect(tickLogs()[0]).toMatchObject({ followUpsPosted: 0, halted: 'accountWide' });

    await tickTo(TICK_MS, 2);
    expect(row('T1.r2')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
    expect(tickLogs()[1]).not.toHaveProperty('halted');
  });

  it('one, then a success: the tick goes on, follow-ups included', async () => {
    seedFollowUp('T1');
    g.threads = ['c1', 'c2'];
    g.plan = [html400];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: null });
    expect(row('c2')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
    expect(row('T1.r2')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
    expect(tickLogs()[0]).toMatchObject({ posted: 1, unknown: 1, followUpsPosted: 1 });
    expect(tickLogs()[0]).not.toHaveProperty('halted'); // N2: absent when the tick ran to its end
  });

  it('one top-level, then one follow-up: the second halts the follow-up pass', async () => {
    seedFollowUp('T1');
    seedFollowUp('T2');
    g.threads = ['c1'];
    g.plan = [html400, html400];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(ctl.pipelineCalls).toHaveLength(2); // c1 and one follow-up; none for the other
    expect(tickLogs()[0]).toMatchObject({ unknown: 1, followUpsUnknown: 1, followUpsPosted: 0, halted: 'unreadable400' });
  });

  it('the count resets each tick: one per tick never halts', async () => {
    g.threads = ['c1'];
    g.plan = [html400];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    g.threads = ['c2', 'c3'];
    g.plan = [html400];
    await tickTo(TICK_MS, 2);

    expect(row('c2')).toMatchObject({ posted: true, posted_youtube_id: null });
    expect(row('c3')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
  });

  it('unreadable 2xx and 5xx answers do not count toward it', async () => {
    g.threads = ['c1', 'c2', 'c3', 'c4'];
    g.plan = [html400, async () => new Response('<html>ok</html>', { status: 200 }), { status: 503 }];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(ctl.pipelineCalls).toEqual(['c1', 'c2', 'c3', 'c4']);
    expect(row('c4')).toMatchObject({ posted: true, posted_youtube_id: expect.any(String) });
  });
});

describe('R3: a 401 drops the cached Google token', () => {
  it('the next tick asks Google for a fresh token', async () => {
    g.threads = ['c1'];
    g.plan = [{ status: 401, reason: 'authError' }];
    const tokenCalls = () => g.calls.filter((c) => c === 'POST /token').length;
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(tokenCalls()).toBe(1);

    await tickTo(TICK_MS, 2);
    expect(tokenCalls()).toBe(2);
  });
});

describe('condition 1: two machines, one comment, one public reply', () => {
  it('both claim at the same moment: one claims and posts, the other skips', async () => {
    g.threads = ['c1'];
    await bootMachine();
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 2);

    expect(g.posts).toHaveLength(1);
    expect(ctl.pipelineCalls).toEqual(['c1']);
    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: 'posted-1' });
  });

  it('both hold a claim (cleanup freed the first) and mark at once: exactly one verifies and posts; the other leaves the row alone', async () => {
    g.threads = ['c1'];
    ctl.hold = [];
    await bootMachine(); // machine A
    await vi.advanceTimersByTimeAsync(FIRST_TICK_MS);
    await vi.waitFor(() => expect(ctl.hold).toHaveLength(1), { timeout: 3000, interval: 1 });
    db.table = db.table.filter((r) => r.youtube_comment_id !== 'c1'); // cleanup removed A's plain claim

    await bootMachine(); // machine B claims it again
    await vi.advanceTimersByTimeAsync(FIRST_TICK_MS);
    await vi.waitFor(() => expect(ctl.hold).toHaveLength(2), { timeout: 3000, interval: 1 });
    const before = db.requests.length;

    for (const release of ctl.hold!.splice(0)) release(); // both answers arrive together
    await vi.waitFor(() => expect(tickLogs()).toHaveLength(2), { timeout: 3000, interval: 1 });

    expect(g.posts).toHaveLength(1);
    expect(markReqs()).toHaveLength(2);
    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: 'posted-1' });
    const raceWrites = db.requests.slice(before).filter((r) => r.path === '/rest/v1/youtube_bot_log' && r.method !== 'GET' && r.method !== 'HEAD' && !isCleanup(r));
    // Two marks and the winner's success write; the loser neither unclaims nor alters the row.
    expect(raceWrites.map((r) => r.method)).toEqual(['PATCH', 'PATCH', 'PATCH']);
    expect(tickLogs().map((l) => l.posted).sort()).toEqual([0, 1]);
  });
});

describe('token collision: the mark is matched by the claim row, not only its token', () => {
  it('two machines draw the same token on different claim rows (a re-inserted claim): only the live row\'s owner posts', async () => {
    draw.fixed = 500_000_000; // both tokens collide: same frozen millisecond, same draw
    g.threads = ['c1'];
    ctl.hold = [];
    await bootMachine(); // machine A claims row 1
    await vi.advanceTimersByTimeAsync(FIRST_TICK_MS);
    await vi.waitFor(() => expect(ctl.hold).toHaveLength(1), { timeout: 3000, interval: 1 });
    db.table = db.table.filter((r) => r.youtube_comment_id !== 'c1'); // cleanup removed A's claim

    await bootMachine(); // machine B claims the comment again: row 2
    await vi.advanceTimersByTimeAsync(FIRST_TICK_MS);
    await vi.waitFor(() => expect(ctl.hold).toHaveLength(2), { timeout: 3000, interval: 1 });
    vi.setSystemTime(NOW.getTime() + 2 * FIRST_TICK_MS); // both marks in one millisecond

    const [releaseA, releaseB] = ctl.hold!.splice(0);
    releaseA(); // A marks first, so a comment-wide WHERE would take B's row
    releaseB();
    await vi.waitFor(() => expect(tickLogs()).toHaveLength(2), { timeout: 3000, interval: 1 });

    const tokens = markReqs().map(markToken);
    expect(tokens).toHaveLength(2);
    expect(tokens[0]).toBe(tokens[1]);
    expect(g.posts).toHaveLength(1);
    expect(db.table.filter((r) => r.youtube_comment_id === 'c1')).toEqual([
      expect.objectContaining({ id: 2, posted: true, posted_youtube_id: 'posted-1' }),
    ]);
  });
});

describe('US-15 AC68: a YouTube comment or follow-up is handled once, whatever the outcome', () => {
  it('a follow-up the model skipped is not run again after 200 newer skips (chat-health W46)', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    g.replies.set('T1', [
      { id: 'bot-1', author: 'Dr Brad', channel: 'UC_brad', text: 'first answer', publishedAt: '2026-11-12T09:10:00.000Z' },
      { id: 'T1.r2', author: 'Viewer', channel: 'UC_viewer', text: `${MARKER} and what about at night?`, publishedAt: '2026-11-12T09:50:00.000Z' },
    ]);
    ctl.skip = true;
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(ctl.pipelineCalls).toEqual(['T1']);

    // A busy day: 200 newer comments are claimed and skipped (too short, greetings, declined).
    for (let i = 0; i < 200; i++) seedClaim(`skip-${i}`, 0);
    await tickTo(TICK_MS, 2);
    await tickTo(TICK_MS, 3);

    expect(ctl.pipelineCalls).toEqual(['T1']);
    expect(row('T1.r2')).toMatchObject({ posted: false });
    expect(g.posts).toHaveLength(0);
  });

  it('cleanup forgets only claims older than COMMENT_MAX_AGE_DAYS plus a day; posted rows stay', async () => {
    seedClaim('old-skip', 8 * 86_400_000 + 60_000);
    seedClaim('week-skip', 7 * 86_400_000);
    seedPosted('old-post', { processed_at: new Date(NOW.getTime() - 90 * 86_400_000).toISOString() });
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(db.table.map((r) => r.youtube_comment_id).sort()).toEqual(['old-post', 'week-skip']);
  });

  // An earlier follow-up the bot handled no longer holds the thread; one still being handled does (AC56, AC68).
  const BOT_1 = { id: 'bot-1', author: 'Dr Brad', channel: 'UC_brad', text: 'first answer', publishedAt: '2026-11-12T09:10:00.000Z' };
  const viewerReply = (n: number, text: string, publishedAt: string) =>
    ({ id: `T1.r${n}`, author: 'Viewer', channel: 'UC_viewer', text, publishedAt });
  const R2 = 'thanks doc, that was really helpful';
  const R3 = 'now I have chest pain and feel dizzy';
  const R4 = 'should I take it with food or not';

  it('a skipped follow-up no longer holds its thread: a later addressed reply is evaluated on the next tick, once', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    const thread = [BOT_1, viewerReply(2, R2, '2026-11-12T09:50:00.000Z')];
    g.replies.set('T1', thread);
    ctl.skip = true;
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(ctl.pipelineTexts).toEqual([R2]);

    thread.push(viewerReply(3, R3, '2026-11-12T10:20:00.000Z'));
    ctl.skip = false;
    await tickTo(TICK_MS, 2);
    expect(ctl.pipelineTexts).toEqual([R2, R3]);
    expect(g.posts).toHaveLength(1);

    await tickTo(TICK_MS, 3);
    expect(ctl.pipelineTexts).toEqual([R2, R3]);
    expect(g.posts).toHaveLength(1);
  });

  for (const listed of [true, false]) {
    it(`an answered follow-up plus a later one: the thread cap holds, no third reply (the bot's follow-up ${listed ? 'listed' : 'not listed yet'})`, async () => {
      seedPosted('T1', { posted_youtube_id: 'bot-1' });
      const thread = [BOT_1, viewerReply(2, `${MARKER} and what about at night?`, '2026-11-12T09:50:00.000Z')];
      g.replies.set('T1', thread);
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(g.posts).toHaveLength(1);

      if (listed) thread.push({ id: 'posted-1', author: 'Dr Brad', channel: 'UC_brad', text: 'second answer', publishedAt: '2026-11-12T10:01:00.000Z' });
      thread.push(viewerReply(3, R3, '2026-11-12T10:20:00.000Z'));
      await tickTo(TICK_MS, 2);
      await tickTo(TICK_MS, 3);
      expect(ctl.pipelineCalls).toHaveLength(1);
      expect(g.posts).toHaveLength(1);
      expect(row('T1.r3')).toBeUndefined();
    });
  }

  it('two ticks never evaluate the same reply twice: each skipped reply runs once, oldest first', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    g.replies.set('T1', [
      BOT_1,
      viewerReply(2, R2, '2026-11-12T09:20:00.000Z'),
      viewerReply(3, R3, '2026-11-12T09:30:00.000Z'),
      viewerReply(4, R4, '2026-11-12T09:40:00.000Z'),
    ]);
    ctl.skip = true;
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(ctl.pipelineTexts).toEqual([R2]);
    await tickTo(TICK_MS, 2);
    expect(ctl.pipelineTexts).toEqual([R2, R3]);
    await tickTo(TICK_MS, 3);
    await tickTo(TICK_MS, 4);
    expect(ctl.pipelineTexts).toEqual([R2, R3, R4]);
    expect(g.posts).toHaveLength(0);
  });

  it('a follow-up claimed with no decision yet (another machine running it) still holds the thread', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    seedClaim('T1.r2', 60_000);
    g.replies.set('T1', [BOT_1, viewerReply(2, R2, '2026-11-12T09:20:00.000Z'), viewerReply(3, R3, '2026-11-12T09:30:00.000Z')]);
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);

    expect(ctl.pipelineCalls).toHaveLength(0);
    expect(row('T1.r3')).toBeUndefined();
  });

  it('cost bound: the 4th addressed follow-up in a thread makes no model call; a different thread is unaffected', async () => {
    const R5 = 'and does the dose change with age';
    const T2_TEXT = 'is this safe for my kidneys too';
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    g.replies.set('T1', [
      BOT_1,
      viewerReply(2, R2, '2026-11-12T09:20:00.000Z'),
      viewerReply(3, R3, '2026-11-12T09:30:00.000Z'),
      viewerReply(4, R4, '2026-11-12T09:40:00.000Z'),
      viewerReply(5, R5, '2026-11-12T09:50:00.000Z'),
    ]);
    ctl.skip = true;
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    await tickTo(TICK_MS, 2);
    await tickTo(TICK_MS, 3);
    expect(ctl.pipelineTexts).toEqual([R2, R3, R4]);

    seedPosted('T2', { posted_youtube_id: 'bot-2' });
    g.replies.set('T2', [
      { id: 'bot-2', author: 'Dr Brad', channel: 'UC_brad', text: 'first answer', publishedAt: '2026-11-12T09:10:00.000Z' },
      { id: 'T2.r2', author: 'Viewer', channel: 'UC_viewer', text: T2_TEXT, publishedAt: '2026-11-12T09:50:00.000Z' },
    ]);
    await tickTo(TICK_MS, 4);
    await tickTo(TICK_MS, 5);
    expect(ctl.pipelineTexts).toEqual([R2, R3, R4, T2_TEXT]);
    expect(row('T1.r5')).toBeUndefined();
    expect(tickLogs()[4].followUpGates).toMatchObject({ 'thread-evaluations-cap': 1 });
  });

  it('a follow-up on a video with no article is done: it does not hold its thread', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    const thread = [BOT_1, viewerReply(2, R2, '2026-11-12T09:50:00.000Z')];
    g.replies.set('T1', thread);
    ctl.noVideo = true;
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(ctl.pipelineCalls).toHaveLength(0);
    expect(row('T1.r2')?.classification).toEqual(expect.any(String));

    ctl.noVideo = false;
    thread.push(viewerReply(3, R3, '2026-11-12T10:20:00.000Z'));
    await tickTo(TICK_MS, 2);
    expect(ctl.pipelineTexts).toEqual([R3]);
    expect(g.posts).toHaveLength(1);
  });

  it('a follow-up whose post YouTube refused is done: it does not hold its thread', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    const thread = [BOT_1, viewerReply(2, R2, '2026-11-12T09:50:00.000Z')];
    g.replies.set('T1', thread);
    g.plan = [{ status: 403, reason: 'forbidden' }];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(row('T1.r2')).toMatchObject({ posted: false, classification: expect.any(String) });

    thread.push(viewerReply(3, R3, '2026-11-12T10:20:00.000Z'));
    await tickTo(TICK_MS, 2);
    expect(ctl.pipelineTexts).toEqual([R2, R3]);
    expect(row('T1.r3')).toMatchObject({ posted: true });
  });

  it('issue 2328: a follow-up refused account-wide keeps its answer; the next tick posts it under its thread with no model run, and it is the thread\'s one follow-up', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    const thread = [BOT_1, viewerReply(2, R2, '2026-11-12T09:50:00.000Z')];
    g.replies.set('T1', thread);
    g.plan = [{ status: 403, reason: 'quotaExceeded' }];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(row('T1.r2')).toMatchObject({ posted: false, reply_text: g.posts[0].text });

    thread.push(viewerReply(3, R3, '2026-11-12T10:20:00.000Z'));
    await tickTo(TICK_MS, 2);
    expect(g.posts).toEqual([g.posts[0], g.posts[0]]);
    expect(g.posts[1].parentId).toBe('T1');
    expect(row('T1.r2')).toMatchObject({ posted: true, posted_youtube_id: 'posted-2' });
    expect(ctl.pipelineTexts).toEqual([R2]); // no second run on r2, and no third reply in the thread
    expect(tickLogs()[1].followUpGates).toMatchObject({ 'thread-cap': 1 });
  });
});

describe('issue 2328 (US-27 AC5, US-15 AC68): an account-wide refusal keeps the answer, so a comment gets one model run', () => {
  const QUOTA = { status: 403, reason: 'quotaExceeded' } as const;
  const rowsFor = (id: string) => db.table.filter((r) => r.youtube_comment_id === id);

  function seedOwed(id: string, text: string, ageMs = 0): void {
    db.table.push({
      id: db.nextId++, youtube_comment_id: id, posted: false, video_id: 'v1', posted_at: null, posted_youtube_id: null,
      user_channel: 'Viewer', user_comment: `${MARKER} the comment`, reply_text: text, classification: 'QUESTION',
      router_handles: [], processed_at: new Date(NOW.getTime() - ageMs).toISOString(),
    });
  }
  const BOT = { id: 'bot-1', author: 'Dr Brad', channel: 'UC_brad', text: 'first answer', publishedAt: '2026-11-12T09:10:00.000Z' };
  const WITHDRAWN = { posted: false, reply_text: null, user_comment: null, classification: 'KEPT_WITHDRAWN' };
  const brad = (id: string, publishedAt: string) => ({ id, author: 'Dr Brad', channel: 'UC_brad', text: 'my own reply', publishedAt });
  const viewer = (id: string, publishedAt: string) => ({ id, author: 'Viewer', channel: 'UC_viewer', text: 'and at night?', publishedAt });

  describe('US-27 AC6: before a kept answer posts, the bot checks it may still speak there', () => {
    for (const [name, setup] of [
      ['the top-level comment was deleted', () => g.gone.add('c1')],
      ['the thread no longer takes replies', () => g.closed.add('c1')],
      ['the owner replied to the comment meanwhile', () => g.replies.set('c1', [brad('c1.b1', '2026-11-12T09:30:00.000Z')])],
      ['the video reached its cap', () => { for (let i = 0; i < 30; i++) seedPosted(`p${i}`, { posted_at: '2026-11-01T00:00:00.000Z' }); }],
    ] as const) {
      it(`top-level: ${name}: withdrawn, never posted, no model run`, async () => {
        seedOwed('c1', 'kept answer');
        setup();
        await bootMachine();
        await tickTo(FIRST_TICK_MS, 1);
        expect(g.posts).toHaveLength(0);
        expect(row('c1')).toMatchObject(WITHDRAWN);
        await tickTo(TICK_MS, 2);
        expect(g.posts).toHaveLength(0);
        expect(ctl.pipelineCalls).toEqual([]);
      });
    }

    for (const [name, replies] of [
      ['the owner replied in the thread meanwhile', [BOT, viewer('T1.r2', '2026-11-12T09:50:00.000Z'), brad('T1.b2', '2026-11-12T09:55:00.000Z')]],
      ['the follow-up was deleted', [BOT]],
    ] as const) {
      it(`follow-up: ${name}: withdrawn, never posted`, async () => {
        seedPosted('T1', { posted_youtube_id: 'bot-1' });
        g.replies.set('T1', [...replies]);
        seedOwed('T1.r2', 'kept answer');
        await bootMachine();
        await tickTo(FIRST_TICK_MS, 1);
        expect(g.posts).toHaveLength(0);
        expect(row('T1.r2')).toMatchObject(WITHDRAWN);
        expect(ctl.pipelineCalls).toEqual([]);
      });
    }

    it('the bot\'s own earlier reply in the thread is not the owner\'s: the kept follow-up posts', async () => {
      seedPosted('T1', { posted_youtube_id: 'bot-1' });
      g.replies.set('T1', [BOT, viewer('T1.r2', '2026-11-12T09:50:00.000Z')]);
      seedOwed('T1.r2', 'kept answer');
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(g.posts).toEqual([{ parentId: 'T1', text: 'kept answer' }]);
    });

    it('a check Google cannot answer keeps the answer for a later tick', async () => {
      seedOwed('c1', 'kept answer');
      let failed = false;
      vi.mocked(fetch).mockImplementation(async (input, init) => {
        const u = new URL(String(input));
        if (!failed && u.pathname === '/youtube/v3/commentThreads' && u.searchParams.has('id')) {
          failed = true;
          return new Response('{}', { status: 503 });
        }
        return googleFetch(input, init);
      });
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(g.posts).toHaveLength(0);
      expect(row('c1')).toMatchObject({ posted: false, reply_text: 'kept answer' });
      await tickTo(TICK_MS, 2);
      expect(g.posts).toEqual([{ parentId: 'c1', text: 'kept answer' }]);
    });
  });

  describe('US-27 AC6 review: one failed check never lets new comments run ahead of the kept answers', () => {
    for (const read of ['thread', 'replies'] as const) {
      it(`an account-wide refusal on the ${read} read halts the tick: the next kept answer is not tried, no new comment is claimed or run`, async () => {
        seedOwed('c1', 'kept one');
        seedOwed('c2', 'kept two');
        g.threads = ['c3'];
        (read === 'thread' ? g.threadFail : g.repliesFail).set('c1', { status: 403, reason: 'rateLimitExceeded' });
        await bootMachine();
        await tickTo(FIRST_TICK_MS, 1);
        expect(g.posts).toHaveLength(0);
        expect(row('c1')).toMatchObject({ posted: false, reply_text: 'kept one' });
        expect(row('c2')).toMatchObject({ posted: false, reply_text: 'kept two' });
        expect(row('c3')).toBeUndefined();
        expect(ctl.pipelineCalls).toEqual([]);
        expect(tickLogs()[0]).toMatchObject({ halted: 'accountWide' });
      });
    }

    it('a 401 on a kept-answer read drops the cached token: the next tick fetches a new one', async () => {
      seedOwed('c1', 'kept one');
      g.threadFail.set('c1', { status: 401, reason: 'authError' });
      const tokenCalls = () => g.calls.filter((c) => c === 'POST /token').length;
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(tickLogs()[0]).toMatchObject({ halted: 'accountWide' });
      expect(tokenCalls()).toBe(1);
      g.threadFail.clear();
      await tickTo(TICK_MS, 2);
      expect(tokenCalls()).toBe(2);
      expect(g.posts).toEqual([{ parentId: 'c1', text: 'kept one' }]);
    });

    it('any other failed check keeps that answer and moves on: the next kept answer posts, then new comments run', async () => {
      seedOwed('c1', 'kept one');
      seedOwed('c2', 'kept two');
      g.threads = ['c3'];
      g.threadFail.set('c1', { status: 503, reason: 'backendError' });
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(row('c1')).toMatchObject({ posted: false, reply_text: 'kept one' });
      expect(g.posts[0]).toEqual({ parentId: 'c2', text: 'kept two' });
      expect(ctl.pipelineCalls).toEqual(['c3']);
      expect(row('c3')).toMatchObject({ posted: true });
    });
  });

  it('US-27 AC6: a kept answer more than 24 hours past its claim is withdrawn with a warning; one under 24 hours posts', async () => {
    seedOwed('c1', 'late answer', 25 * 3_600_000);
    seedOwed('c2', 'kept answer', 23 * 3_600_000);
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(row('c1')).toMatchObject(WITHDRAWN);
    expect(g.posts).toEqual([{ parentId: 'c2', text: 'kept answer' }]);
    const call = spy.captureMessage.mock.calls.find((c) => c[0] === 'YouTube bot: kept answer expired unposted');
    expect(call?.[1]).toMatchObject({ level: 'warning', extra: { count: 1, commentIds: ['c1'] } });
    expect(dump(call)).not.toContain(MARKER);
  });

  it('US-27 AC6: a thread whose replies run past one page is withdrawn: the bot cannot see every reply', async () => {
    seedOwed('c1', 'kept answer');
    g.morePages.add('c1');
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(g.posts).toHaveLength(0);
    expect(row('c1')).toMatchObject(WITHDRAWN);
  });

  it('US-27 AC6: a machine holding a stale kept read cannot mark a row another machine withdrew', async () => {
    seedOwed('c1', 'kept answer');
    const stale = { ...row('c1')! };
    Object.assign(row('c1')!, { reply_text: null, user_comment: null, classification: 'KEPT_WITHDRAWN' }); // A withdrew it
    db.fail = (r) => {
      if (r.method !== 'GET' || r.params.get('reply_text') !== 'not.is.null' || r.params.has('processed_at')) return null;
      const cols = r.params.get('select')!.split(',');
      return new Response(JSON.stringify([Object.fromEntries(cols.map((c) => [c, (stale as Record<string, unknown>)[c]]))]), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    await bootMachine(); // B, with the stale read
    await tickTo(FIRST_TICK_MS, 1);
    expect(markReqs()).toHaveLength(1);
    expect(markReqs()[0].params.get('reply_text')).toBe('not.is.null');
    expect(g.posts).toHaveLength(0);
    expect(row('c1')).toMatchObject({ posted: false, posted_at: null, classification: 'KEPT_WITHDRAWN' });
  });

  describe('US-27 AC6, second review', () => {
    it('the mark token spreads over 10^9 microseconds: two draws 100 microseconds apart at one instant differ', async () => {
      const { markToken } = await import('./youtube-bot-store.server');
      const now = NOW.getTime();
      expect(markToken(now, 500_000_100)).not.toBe(markToken(now, 500_000_200));
      expect(markToken(now, 0)).toBe('2026-11-12T10:00:00.000000Z');
      expect(markToken(now, 999_999_999)).toBe('2026-11-12T10:16:39.999999Z'); // forward only, under 17 minutes
    });

    it('two machines mark one kept answer at the same instant with draws 100 microseconds apart: the second does not verify and posts nothing', async () => {
      const { markToken } = await import('./youtube-bot-store.server');
      seedOwed('c1', 'kept answer');
      const owedAtStart = { ...row('c1')! };
      // Machine B read the row as kept, and marks with this draw. Machine A marked it at the same instant, just
      // before, with a draw 100 lower, and is posting; its mark stays.
      draw.fixed = 500_000_200;
      db.fail = (r) => {
        if (r.method === 'PATCH' && r.params.get('posted') === 'eq.false') {
          Object.assign(row('c1')!, { posted: true, posted_at: markToken(Date.now(), 500_000_100) });
          return null;
        }
        if (r.method !== 'GET' || r.params.get('reply_text') !== 'not.is.null' || r.params.has('processed_at')) return null;
        const cols = r.params.get('select')!.split(',');
        return new Response(JSON.stringify([Object.fromEntries(cols.map((c) => [c, (owedAtStart as Record<string, unknown>)[c]]))]), { status: 200, headers: { 'content-type': 'application/json' } });
      };
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(markReqs()).toHaveLength(1);
      expect(g.posts).toHaveLength(0); // B's read-back finds A's token, not its own: lost
    });

    it('a kept follow-up in a thread whose other follow-up the bot already answered is withdrawn: the thread cap holds', async () => {
      seedPosted('T1', { posted_youtube_id: 'bot-1' });
      seedPosted('T1.r3', { posted_youtube_id: null }); // answered, its reply not listed yet
      g.replies.set('T1', [BOT, viewer('T1.r2', '2026-11-12T09:50:00.000Z'), viewer('T1.r3', '2026-11-12T09:52:00.000Z')]);
      seedOwed('T1.r2', 'kept answer');
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(g.posts).toHaveLength(0);
      expect(row('T1.r2')).toMatchObject(WITHDRAWN);
    });

    it('a withdrawn kept answer\'s stored turn is set back to not posted; other turns are untouched', async () => {
      seedOwed('c1', 'kept answer');
      g.replies.set('c1', [brad('c1.b1', '2026-11-12T09:30:00.000Z')]);
      const ctx = { platform: 'youtube', videoId: 'v1', followUpCommentId: null, postedYoutubeId: null, posted: true, skipReason: null };
      db.events.push({ id: 1, router_context: { ...ctx, commentId: 'c1' } }, { id: 2, router_context: { ...ctx, commentId: 'c9' } });
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(row('c1')).toMatchObject(WITHDRAWN);
      expect(db.events[0].router_context).toMatchObject({ commentId: 'c1', posted: false, skipReason: 'kept answer withdrawn: owner-replied' });
      expect(db.events[1].router_context).toMatchObject({ commentId: 'c9', posted: true });
    });

    it('withdrawals spend no post budget: with one post left, two expired kept answers do not starve a newer one', async () => {
      for (let i = 0; i < 49; i++) seedPosted(`p${i}`, { video_id: `v${i + 10}`, posted_at: NOW.toISOString() });
      seedOwed('c1', 'late one', 25 * 3_600_000);
      seedOwed('c2', 'late two', 25 * 3_600_000);
      seedOwed('c3', 'kept answer');
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(row('c1')).toMatchObject(WITHDRAWN);
      expect(row('c2')).toMatchObject(WITHDRAWN);
      expect(g.posts).toEqual([{ parentId: 'c3', text: 'kept answer' }]);
    });
  });

  describe('US-27 AC6, re-check', () => {
    const isKeptRead = (r: Req) => r.method === 'GET' && r.params.get('reply_text') === 'not.is.null' && !r.params.has('processed_at');
    const isWithdrawWrite = (r: Req) => r.method === 'PATCH' && r.body.includes('KEPT_WITHDRAWN');
    const expiredWarnings = () => spy.captureMessage.mock.calls.filter((c) => c[0] === 'YouTube bot: kept answer expired unposted');
    const withdrawnLogs = () => logLines().filter((l) => l.includes('youtube_bot_kept_withdrawn'));

    it('a failed read of the kept answers ends the tick: no new comment is claimed, no model runs', async () => {
      g.threads = ['c3'];
      db.fail = (r) => (isKeptRead(r) ? new Response(JSON.stringify({ message: 'synthetic' }), { status: 400 }) : null); // not a retried status
      await bootMachine();
      await vi.advanceTimersByTimeAsync(FIRST_TICK_MS);
      await vi.waitFor(() => expect(spy.captureException).toHaveBeenCalled(), { timeout: 3000, interval: 1 });
      expect(row('c3')).toBeUndefined();
      expect(ctl.pipelineCalls).toEqual([]);
      expect(g.posts).toHaveLength(0);
    });

    it('a withdraw another machine beat (it marked and posted meanwhile) logs nothing, warns nothing, and leaves the turn posted', async () => {
      seedOwed('c1', 'kept answer', 25 * 3_600_000); // this machine decides: expired
      const ctx = { platform: 'youtube', commentId: 'c1', videoId: 'v1', followUpCommentId: null, postedYoutubeId: null, posted: true };
      db.events.push({ id: 1, router_context: { ...ctx } });
      db.fail = (r) => {
        if (isWithdrawWrite(r)) Object.assign(row('c1')!, { posted: true, posted_youtube_id: 'bot-x', posted_at: NOW.toISOString() }); // B won
        return null;
      };
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: 'bot-x', reply_text: 'kept answer' });
      expect(withdrawnLogs()).toEqual([]);
      expect(expiredWarnings()).toHaveLength(0);
      expect(db.events[0].router_context).toMatchObject({ posted: true });
    });

    it('the expiry warning is sent once, when the withdraw is confirmed: two failed withdraw writes send none', async () => {
      seedOwed('c1', 'kept answer', 25 * 3_600_000);
      let failures = 2;
      db.fail = (r) => (isWithdrawWrite(r) && failures-- > 0 ? new Response(JSON.stringify({ message: 'synthetic' }), { status: 503 }) : null);
      await bootMachine();
      await tickTo(FIRST_TICK_MS, 1);
      await tickTo(TICK_MS, 2);
      expect(expiredWarnings()).toHaveLength(0);
      expect(row('c1')).toMatchObject({ reply_text: 'kept answer' });
      await tickTo(TICK_MS, 3);
      await tickTo(TICK_MS, 4);
      expect(row('c1')).toMatchObject(WITHDRAWN);
      expect(expiredWarnings()).toHaveLength(1);
      expect(withdrawnLogs()).toHaveLength(1);
    });
  });

  it('US-27 AC6: a kept answer the cleanup deletes unposted raises a Sentry warning with ids and a count only', async () => {
    seedOwed('c1', `kept ${MARKER} answer`, 9 * 86_400_000);
    db.fail = (r) => (r.method === 'GET' && r.params.get('reply_text') === 'not.is.null' && !r.params.has('processed_at')
      ? new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }) : null); // not posted first
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(row('c1')).toBeUndefined();
    const call = spy.captureMessage.mock.calls.find((c) => c[0] === 'YouTube bot: kept answer expired unposted');
    expect(call?.[1]).toMatchObject({ level: 'warning', extra: { count: 1, commentIds: ['c1'] } });
    expect(dump(call)).not.toContain(MARKER);
    expect(dump(call)).not.toContain('Viewer');
  });

  it('refused on tick 1, accepted on tick 2: one reply, one model run, one claim row, the turn stored once', async () => {
    g.threads = ['c1'];
    g.plan = [QUOTA];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    await tickTo(TICK_MS, 2);

    expect(ctl.pipelineCalls).toEqual(['c1']);
    expect(rowsFor('c1')).toEqual([expect.objectContaining({ posted: true, posted_youtube_id: 'posted-2', reply_text: g.posts[0].text })]);
    expect(g.posts[1]).toEqual(g.posts[0]);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]).toMatchObject({ postedYoutubeId: null });
    expect(tickLogs()[1]).toMatchObject({ posted: 1, dailyTotal: 1 });
  });

  it('refused on three ticks in a row: no second model run, and no new comment is run while Google refuses; the kept answer posts on recovery', async () => {
    g.threads = ['c1', 'c2'];
    g.plan = [QUOTA, QUOTA, QUOTA];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    await tickTo(TICK_MS, 2);
    await tickTo(TICK_MS, 3);

    expect(ctl.pipelineCalls).toEqual(['c1']);
    expect(g.posts).toHaveLength(3);
    expect(new Set(g.posts.map((p) => p.text)).size).toBe(1);
    expect(row('c1')).toMatchObject({ posted: false, reply_text: g.posts[0].text });
    expect(row('c2')).toBeUndefined(); // never claimed: the retry halted each tick first
    expect(tickLogs().map((l) => l.halted)).toEqual(['accountWide', 'accountWide', 'accountWide']);

    await tickTo(TICK_MS, 4);
    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: 'posted-4' });
    expect(g.posts[3]).toEqual(g.posts[0]);
    expect(ctl.pipelineCalls).toEqual(['c1', 'c2']);
    expect(row('c2')).toMatchObject({ posted: true });
  });

  it('a kept answer that Google then refuses for the comment itself is done: not retried, no model run', async () => {
    g.threads = ['c1'];
    g.plan = [QUOTA, { status: 400, reason: 'badRequest', message: "Not all comments can be replied to. Check the comment thread's canReply field." }];
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    await tickTo(TICK_MS, 2);
    expect(row('c1')).toMatchObject({ posted: false, reply_text: null, user_comment: null, classification: 'POST_REFUSED' });

    await tickTo(TICK_MS, 3);
    expect(g.posts).toHaveLength(2);
    expect(ctl.pipelineCalls).toEqual(['c1']);
  });

  it('a failed mark on a kept answer keeps it: the next tick posts it, with no model run', async () => {
    seedOwed('c1', 'kept answer');
    let failed = false;
    db.fail = (r) => {
      if (failed || !(r.method === 'PATCH' && r.params.get('posted') === 'eq.false')) return null;
      failed = true;
      return new Response(JSON.stringify({ message: 'synthetic' }), { status: 503 });
    };
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(g.posts).toHaveLength(0);
    expect(row('c1')).toMatchObject({ posted: false, reply_text: 'kept answer' });

    await tickTo(TICK_MS, 2);
    expect(g.posts).toEqual([{ parentId: 'c1', text: 'kept answer' }]);
    expect(ctl.pipelineCalls).toEqual([]);
  });

  it('two machines retry one kept answer at once: the claim is the lock, one reply', async () => {
    seedOwed('c1', 'kept answer');
    // Whichever machine reads second still sees the row as owed, as if both read before either marked.
    const owedAtStart = { ...row('c1')! };
    let owedReads = 0;
    db.fail = (r) => {
      if (r.method !== 'GET' || r.params.get('reply_text') !== 'not.is.null' || ++owedReads < 2) return null;
      const cols = r.params.get('select')!.split(',');
      return new Response(JSON.stringify([Object.fromEntries(cols.map((c) => [c, (owedAtStart as Record<string, unknown>)[c]]))]), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    await bootMachine();
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 2);

    expect(markReqs()).toHaveLength(2); // both tried
    expect(g.posts).toEqual([{ parentId: 'c1', text: 'kept answer' }]);
    expect(rowsFor('c1')).toEqual([expect.objectContaining({ posted: true, posted_youtube_id: 'posted-1' })]);
    expect(ctl.pipelineCalls).toEqual([]);
  });

  it('the daily cap holds for kept answers: none is posted with no budget left', async () => {
    for (let i = 0; i < 50; i++) seedPosted(`p${i}`, { video_id: `v${i + 10}`, posted_at: NOW.toISOString() });
    seedOwed('c1', 'kept answer');
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    expect(g.posts).toHaveLength(0);
    expect(row('c1')).toMatchObject({ posted: false, reply_text: 'kept answer' });
  });
});

describe('condition 3: a crash between the mark and the post', () => {
  it('leaves posted=true with no id: counted in both caps, kept by unclaim and cleanup, never retried', async () => {
    g.threads = ['c1'];
    g.plan = ['hang']; // the process dies with the post in flight
    db.claimsBornOld = true;
    const a = await bootMachine();
    await vi.advanceTimersByTimeAsync(FIRST_TICK_MS);
    await vi.waitFor(() => expect(g.posts).toHaveLength(1), { timeout: 3000, interval: 1 });
    a.stopYouTubeBot();

    expect(row('c1')).toMatchObject({ posted: true, posted_youtube_id: null, video_id: 'v1' });
    const b = await bootMachine(); // the restarted process
    const store = await import('./youtube-bot-store.server');
    await store.unclaimComment('c1', row('c1')!.id);
    await store.cleanupSkippedRows();
    expect(row('c1')).toBeDefined();
    expect(await b.readPostingCaps()).toMatchObject({ dailyCount: 1, videoPostCounts: new Map([['v1', 1]]) });

    await tickTo(FIRST_TICK_MS, 1);
    await tickTo(TICK_MS, 2);
    expect(g.posts).toHaveLength(1);
    expect(ctl.pipelineCalls).toEqual(['c1']);
  });
});

describe('condition 5: no viewer or answer text, and no Google body, in the mark, the logs or Sentry', () => {
  it('holds on success, unknown, refusal, account-wide refusal, a failed mark and a follow-up', async () => {
    seedPosted('T1', { posted_youtube_id: 'bot-1' });
    g.replies.set('T1', [
      { id: 'bot-1', author: 'Dr Brad', channel: 'UC_brad', text: 'first answer', publishedAt: '2026-11-12T09:10:00.000Z' },
      { id: 'T1.r2', author: 'Viewer', channel: 'UC_viewer', text: `${MARKER} and what about at night?`, publishedAt: '2026-11-12T09:50:00.000Z' },
    ]);
    g.threads = ['c1', 'c2', 'c3', 'c4', 'c5'];
    g.plan = ['ok', 'timeout', { status: 503 }, { status: 403, reason: 'forbidden' }, { status: 400, reason: 'processingFailure' }, 'timeout'];
    let failedMark = false;
    db.fail = (r) => {
      if (failedMark || !(r.method === 'PATCH' && r.params.get('youtube_comment_id') === 'eq.c5' && r.params.get('posted') === 'eq.false')) return null;
      failedMark = true;
      return new Response(JSON.stringify({ message: `synthetic ${MARKER}` }), { status: 503 });
    };
    await bootMachine();
    await tickTo(FIRST_TICK_MS, 1);
    g.threads = ['c6'];
    g.plan = [{ status: 429, reason: 'rateLimitExceeded' }];
    await tickTo(TICK_MS, 2);

    const out = [
      ...(['log', 'warn', 'error', 'info'] as const).flatMap((l) => vi.mocked(console[l]).mock.calls.flat()),
      ...spy.captureException.mock.calls.flat(),
      ...spy.captureMessage.mock.calls.flat(),
    ].map(dump).join('\n');
    expect(out).not.toContain(MARKER);
    expect(out).not.toContain(GOOGLE_BODY);
    // The mark and every other release carry no viewer or answer text; only the success write and the owed
    // release (the answer kept for a later tick, as the success write would keep it, issue 2328) store it.
    const successWrite = (q: Req) => q.body.includes('posted_youtube_id');
    const owedWrite = (q: Req) => !successWrite(q) && q.body.includes('"reply_text":"');
    expect(db.requests.filter(owedWrite)).toHaveLength(1); // the 429 above kept its answer
    for (const r of db.requests.filter((q) => q.path === '/rest/v1/youtube_bot_log' && q.method !== 'GET' && !successWrite(q) && !owedWrite(q))) {
      expect(r.body).not.toContain(MARKER);
    }
    expect(g.posts.length).toBeGreaterThan(3); // the paths above really ran
  });
});

describe('condition 6: the deploy window', () => {
  it("today's claim and caps treat a posted=true row with no id as posted: no claim, counted", async () => {
    seedPosted('c1', { posted_youtube_id: null, user_channel: null, user_comment: null, reply_text: null, posted_at: '2026-11-12T09:00:00.000123Z' });
    const bot = await bootMachine();
    const store = await import('./youtube-bot-store.server');
    // A comment already claimed answers null without a refused insert, so the database logs no error for it.
    expect(await store.claimComment('c1')).toBeNull();
    const claim = db.requests.filter((r) => r.method === 'POST').at(-1);
    expect(claim?.prefer).toContain('resolution=ignore-duplicates');
    expect(claim?.params.get('on_conflict')).toBe('youtube_comment_id');
    expect(await bot.readPostingCaps()).toMatchObject({ dailyCount: 1, videoPostCounts: new Map([['v1', 1]]) });
  });
});
