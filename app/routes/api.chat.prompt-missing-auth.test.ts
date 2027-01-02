/**
 * US-15 AC65 (review round 2): with the chat system prompt missing, a chat POST
 * is refused before authentication, so it creates no guest auth user, profile
 * or session and takes no dedup claim. DELETE still authenticates and still
 * enforces ownership. The real getSignedIn, getGuest, getOrCreateGuestSession and
 * claimChatTurn run; only the Supabase clients underneath are fakes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FakeQuery } from '../lib/supabase-query.test-helpers';

const GUEST = '87654321-4321-4321-8321-cba987654321';
const FOREIGN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

type Query = { client: 'admin' | 'user'; table: string; op: string; filters: Array<[string, unknown]> };
const h = vi.hoisted(() => {
  process.env.SHOPIFY_API_SECRET = 'test-secret-plain';
  return {
    read: (): string => 'synthetic prompt',
    queries: [] as Query[],
    createUser: vi.fn(async () => ({ data: { user: { id: '87654321-4321-4321-8321-cba987654321' } }, error: null })),
    parents: [] as Array<{ id: string; user_id: string }>,
    sessionReadError: null as { code: string } | null,
    principal: '',
    callAnthropic: vi.fn(async () => { throw new Error('no model call in this test'); }),
    streamAnthropic: vi.fn(async () => { throw new Error('no model call in this test'); }),
    classify: vi.fn(async () => ({ classification: 'SKIP', latencyMs: 0 })),
    route: vi.fn(),
    getAuthenticatedUser: vi.fn(async () => null),
    appProxy: vi.fn(async () => ({})),
  };
});

/** One fake query builder for both clients; it records every finished query. */
function builder(client: 'admin' | 'user', table: string) {
  const filters: Array<[string, unknown]> = [];
  let op = 'select';
  let one = false;
  const q: FakeQuery = {};
  for (const m of ['order', 'limit', 'range', 'select'] as const) q[m] = () => q;
  for (const m of ['single', 'maybeSingle'] as const) q[m] = () => { one = true; return q; };
  for (const m of ['insert', 'upsert', 'update', 'delete'] as const) q[m] = () => { op = m; return q; };
  q.eq = (k: string, v: unknown) => { filters.push([k, v]); return q; };
  q.then = (resolve, reject) => Promise.resolve().then(() => {
    h.queries.push({ client, table, op, filters: [...filters] });
    if (table === 'guest_chat_sessions' && op === 'insert') return { data: { session_token: 'tok-new' }, error: null };
    if (table === 'guest_chat_sessions' && h.sessionReadError) return { data: null, error: h.sessionReadError };
    if (client === 'user' && table === 'chat_conversations') {
      const match = (row: Record<string, string>) => row.user_id === h.principal && filters.every(([k, v]) => row[k] === v);
      if (op === 'delete') { h.parents = h.parents.filter((row) => !match(row)); return { data: null, error: null }; }
      const rows = h.parents.filter(match);
      return { data: one ? rows[0] ?? null : rows, error: null };
    }
    return { data: null, error: null };
  }).then(resolve, reject);
  return q;
}

vi.mock('../lib/supabase-client.server', () => ({
  supabaseAdmin: { from: (table: string) => builder('admin', table), auth: { admin: { createUser: h.createUser, deleteUser: vi.fn() } } },
  createUserClient: (userId: string) => { h.principal = userId; return { from: (table: string) => builder('user', table) }; },
}));
vi.mock('../lib/supabase-guest.server', async (original) => {
  const real = await original<typeof import('../lib/supabase-guest.server')>();
  return { ...real, getOrCreateGuestSession: vi.fn(real.getOrCreateGuestSession) };
});
vi.mock('../lib/chat-dedup.server', async (original) => {
  const real = await original<typeof import('../lib/chat-dedup.server')>();
  return { ...real, claimChatTurn: vi.fn(real.claimChatTurn) };
});
vi.mock('fs', async (original) => {
  const real = await original<typeof import('fs')>();
  const readFileSync = ((file: string, ...rest: unknown[]) =>
    String(file).endsWith('app/lib/chat-system-prompt.md') ? h.read() : (real.readFileSync as (...a: unknown[]) => unknown)(file, ...rest)) as typeof real.readFileSync;
  return { ...real, readFileSync, default: { ...real, readFileSync } };
});
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: h.appProxy } } }));
vi.mock('../lib/product-events.server', () => ({ recordServerEvent: vi.fn(async () => {}) }));
vi.mock('../lib/route-helpers.server', async (original) => ({
  ...await original<typeof import('../lib/route-helpers.server')>(),
  getAuthenticatedUser: h.getAuthenticatedUser,
}));
vi.mock('../lib/anthropic.server', async (original) => ({
  ...await original<typeof import('../lib/anthropic.server')>(),
  callAnthropicWithUsage: h.callAnthropic,
  streamAnthropicWithUsage: h.streamAnthropic,
}));
vi.mock('../lib/chat-classifier.server', () => ({ classifyMessage: h.classify, shouldFireRouter: () => false }));
vi.mock('../lib/chat-router.server', async (original) => ({
  ...await original<typeof import('../lib/chat-router.server')>(),
  routeQuery: h.route, reportRouterFailure: vi.fn(),
}));

const fetchSpy = vi.fn(async () => { throw new Error('no network in this test'); });
// One client IP per test: the guest-creation limit (10 per IP per hour) is process state.
let ipSeq = 0;
beforeEach(() => {
  ipSeq++;
  vi.stubGlobal('fetch', fetchSpy);
  h.queries.length = 0;
  h.parents = [{ id: GUEST, user_id: GUEST }, { id: FOREIGN, user_id: FOREIGN }];
  h.principal = '';
  h.sessionReadError = null;
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const absent = () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };

async function send(read: () => string, method: 'POST' | 'DELETE', body: Record<string, unknown>, context?: object) {
  h.read = read;
  const { action } = await import('./api.chat');
  const request = new Request('https://drstanfield.com/api/chat', { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${ipSeq}` } });
  return action({ request, params: {}, context } as unknown as Parameters<typeof action>[0]);
}
async function spies() {
  const { getOrCreateGuestSession } = await import('../lib/supabase-guest.server');
  const { claimChatTurn } = await import('../lib/chat-dedup.server');
  return { guestSession: vi.mocked(getOrCreateGuestSession), claim: vi.mocked(claimChatTurn) };
}
const writes = () => h.queries.filter((q) => q.op !== 'select');

describe('US-15 AC65: a refused chat POST creates nothing', () => {
  it.each([
    ['widget, no token (localFirst: true)', { localFirst: true }],
    ['transcript surface, no token (localFirst: false), the claimChatTurn path', { localFirst: false }],
    ['transcript surface with a token', { localFirst: false, sessionToken: 'tok-old' }],
  ])('%s: 503, no auth, no guest session, no claim, no write, no model call', async (_case, extra) => {
    const res = await send(absent, 'POST', { message: 'how am I doing?', history: [], ...extra });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ success: false, error: 'Chat is temporarily disabled' });
    const { guestSession, claim } = await spies();
    expect(h.getAuthenticatedUser).not.toHaveBeenCalled();
    expect(h.appProxy).not.toHaveBeenCalled();
    expect(guestSession).not.toHaveBeenCalled();
    expect(h.createUser).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    expect(h.queries).toEqual([]);
    expect(h.classify).not.toHaveBeenCalled();
    expect(h.route).not.toHaveBeenCalled();
    expect(h.callAnthropic).not.toHaveBeenCalled();
    expect(h.streamAnthropic).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('eleven refused POSTs from one IP still answer 503, never the guest limit 429', async () => {
    for (let i = 0; i < 11; i++) {
      const res = await send(absent, 'POST', { message: 'hi', localFirst: false });
      expect(res.status).toBe(503);
    }
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it('control: with the prompt loaded, the transcript POST authenticates and takes the claim', async () => {
    await send(() => 'synthetic prompt', 'POST', { message: 'how am I doing?', localFirst: false });
    const { guestSession, claim } = await spies();
    expect(h.getAuthenticatedUser).toHaveBeenCalledTimes(1);
    expect(guestSession).toHaveBeenCalledTimes(1);
    expect(claim).toHaveBeenCalledTimes(1);
  });
});

describe('US-15 AC65: DELETE with the prompt missing authenticates and enforces ownership', () => {
  it('deleting your own conversation works', async () => {
    const res = await send(absent, 'DELETE', { conversationId: GUEST });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const { guestSession } = await spies();
    expect(h.getAuthenticatedUser).toHaveBeenCalledTimes(1);
    expect(guestSession).toHaveBeenCalledTimes(1);
    expect(writes()).toContainEqual({ client: 'user', table: 'chat_conversations', op: 'delete', filters: [['id', GUEST], ['user_id', GUEST]] });
    expect(h.parents.map((p) => p.id)).toEqual([FOREIGN]);
  });

  it("deleting another user's conversation is refused, as on main", async () => {
    const res = await send(absent, 'DELETE', { conversationId: FOREIGN });
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ success: false, error: 'Conversation not found' });
    const { guestSession } = await spies();
    expect(guestSession).toHaveBeenCalledTimes(1);
    expect(writes().filter((q) => q.table === 'chat_conversations')).toEqual([]);
    expect(h.parents.map((p) => p.id)).toEqual([GUEST, FOREIGN]);
  });
});

describe('US-15 AC65: GET history stays ungated on purpose', () => {
  it('prompt missing: a GET with a token returns 200 and the list, with no model call', async () => {
    h.read = absent;
    const { loader } = await import('./api.chat');
    const request = new Request('https://drstanfield.com/api/chat?sessionToken=tok-stale', { headers: { 'x-forwarded-for': `203.0.113.${ipSeq}` } });
    const res = await loader({ request, params: {} } as unknown as Parameters<typeof loader>[0]);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, isGuest: true, sessionToken: 'tok-new' });
    expect(body.conversations.map((c: { id: string }) => c.id)).toEqual([GUEST]);
    const { guestSession } = await spies();
    expect(guestSession).toHaveBeenCalledTimes(1); // a stale token gets a new guest session, as with the prompt loaded
    expect(h.classify).not.toHaveBeenCalled();
    expect(h.callAnthropic).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('US-15 AC6c: a guest session read that fails', () => {
  it.each(['GET', 'POST', 'DELETE'] as const)('%s: 500 with no session token, no new guest and no write', async (method) => {
    h.sessionReadError = { code: '57014' };
    const { loader } = await import('./api.chat');
    const res = method === 'GET'
      ? await loader({ request: new Request('https://drstanfield.com/api/chat?sessionToken=tok-old'), params: {} } as unknown as Parameters<typeof loader>[0])
      : await send(() => 'synthetic prompt', method, { sessionToken: 'tok-old', conversationId: GUEST, message: 'how am I doing?' });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: method === 'GET' ? 'Internal error' : 'Failed to process message' });
    expect(h.createUser).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });
});

describe('US-15 AC45b: a guest session is made for a turn the server answers', () => {
  const prompt = () => 'synthetic prompt';
  const ip = () => `203.0.113.${ipSeq}`;
  const quota = async () => {
    const { webChatTurns } = await import('../lib/rate-limiter');
    const { ipBucket } = await import('../lib/ip-key.server');
    return { ip: webChatTurns.ip.remaining(ipBucket(ip())), machine: webChatTurns.machine.remaining('machine') };
  };
  const guests = () => h.createUser.mock.calls.length;

  it.each([
    ['an empty message', '', 'message required'],
    ['a message that is not text', 42, 'message required'],
    ['a message that is too long', 'x'.repeat(8001), 'Message too long (max 8000 chars)'],
  ])('%s: 400, no guest session, no turn counted', async (_case, message, error) => {
    for (const localFirst of [true, false]) {
      const res = await send(prompt, 'POST', { message, localFirst });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ success: false, error });
    }
    expect(h.queries).toEqual([]);
    expect(guests()).toBe(0);
    expect(await quota()).toEqual({ ip: 200, machine: 10_000 });
  });

  it.each([['the address', 'ip', 200], ['the machine', 'machine', 10_000]] as const)('no turns left for %s: 429 and no guest session', async (_case, which, n) => {
    const { webChatTurns } = await import('../lib/rate-limiter');
    const { ipBucket } = await import('../lib/ip-key.server');
    if (which === 'ip') webChatTurns.ip.take(ipBucket(ip()), n);
    else webChatTurns.machine.take('machine', n);
    const before = await quota();
    const res = await send(prompt, 'POST', { message: 'hi', localFirst: true });
    expect(res.status).toBe(429);
    expect(guests()).toBe(0);
    expect(await quota()).toEqual(before);
  });

  it('a turn that gets no guest session counts no turn', async () => {
    for (let i = 0; i < 10; i++) await send(prompt, 'POST', { message: 'hi', localFirst: true });
    expect(guests()).toBe(10);
    expect(await quota()).toEqual({ ip: 190, machine: 9_990 });
    expect((await send(prompt, 'POST', { message: 'hi', localFirst: true })).status).toBe(429);
    expect(guests()).toBe(10);
    expect(await quota()).toEqual({ ip: 190, machine: 9_990 });
  });

  it.each([[true], [false]])('the signature is checked first (localFirst: %s): no turn counted, no guest session', async (localFirst) => {
    const refusal = new Response(null, { status: 400 });
    h.appProxy.mockRejectedValueOnce(refusal);
    h.getAuthenticatedUser.mockRejectedValueOnce(refusal);
    await expect(send(prompt, 'POST', { message: '', localFirst })).rejects.toBe(refusal);
    expect(guests()).toBe(0);
    expect(await quota()).toEqual({ ip: 200, machine: 10_000 });
    h.appProxy.mockReset().mockResolvedValue({});
    h.getAuthenticatedUser.mockReset().mockResolvedValue(null);
  });

  it('a turn the server answers makes one guest session and counts one turn', async () => {
    await send(prompt, 'POST', { message: 'hi', localFirst: true });
    expect(guests()).toBe(1);
    expect(await quota()).toEqual({ ip: 199, machine: 9_999 });
  });
});

describe('US-15 AC9a: a history read with no session token', () => {
  async function read(query: string, customer = '7001') {
    const { signedQuery, proxyPairs } = await import('../lib/app-proxy.test-helpers');
    const { loader } = await import('./api.chat');
    const request = new Request(`https://drstanfield.com/api/chat${signedQuery([...proxyPairs(customer), ...new URLSearchParams(query)] as [string, string][], 'test-secret-plain')}`);
    return loader({ request, params: {} } as unknown as Parameters<typeof loader>[0]);
  }

  it('a signed-in visitor on the tool page gets the empty list and no guest session', async () => {
    const res = await read('localFirst=1');
    expect(await res.json()).toEqual({ success: true, conversations: [], isGuest: true });
    expect((await read(`localFirst=1&conversationId=${GUEST}`)).status).toBe(404);
    expect(h.appProxy).toHaveBeenCalledTimes(2);
    expect(h.createUser).not.toHaveBeenCalled();
    expect(h.queries).toEqual([]);
  });

  it('a signed-in customer on the site chat gets their own chats', async () => {
    const { createUserClient } = await import('../lib/supabase-client.server');
    h.getAuthenticatedUser.mockResolvedValueOnce({ userId: FOREIGN, customerId: '7001', client: createUserClient(FOREIGN), admin: null } as never);
    const body = await (await read('')).json();
    expect(body.conversations.map((c: { id: string }) => c.id)).toEqual([FOREIGN]);
    expect(h.createUser).not.toHaveBeenCalled();
  });

  it('a session token still opens its chats on the tool page', async () => {
    const body = await (await read('localFirst=1&sessionToken=tok-old')).json();
    expect(body.conversations.map((c: { id: string }) => c.id)).toEqual([GUEST]);
  });
});

describe('US-15 AC7f: a history read with its session token in the body', () => {
  const list = async (res: Response) => ((await res.json()).conversations as { id: string }[]).map((c) => c.id);
  const get = async (query: string) => {
    const { loader } = await import('./api.chat');
    return loader({ request: new Request(`https://drstanfield.com/api/chat?${query}`, { headers: { 'x-forwarded-for': `203.0.113.${ipSeq}` } }), params: {} } as unknown as Parameters<typeof loader>[0]);
  };

  it.each([[true], [false]])('answers as the GET does (localFirst: %s), and counts no turn', async (localFirst) => {
    const read = (extra: object) => send(() => 'synthetic prompt', 'POST', { read: true, sessionToken: 'tok-old', localFirst, ...extra });
    const query = `sessionToken=tok-old${localFirst ? '&localFirst=1' : ''}`;
    const body = await read({});
    expect(body.status).toBe(200);
    expect(await list(body)).toEqual([GUEST]);
    expect(await list(await get(query))).toEqual([GUEST]);
    for (const [id, status] of [[GUEST, 200], [FOREIGN, 404], ['not-an-id', 400]] as const) {
      const [post, plain] = [await read({ conversationId: id }), await get(`${query}&conversationId=${id}`)];
      expect(post.status, id).toBe(status);
      expect(plain.status, id).toBe(status);
      expect(await post.json(), id).toEqual(await plain.json());
    }
    const { webChatTurns } = await import('../lib/rate-limiter');
    expect(webChatTurns.machine.remaining('machine')).toBe(10_000);
    expect(h.classify).not.toHaveBeenCalled();
  });

  it('works while chat turns are off, as the GET does', async () => {
    expect(await list(await send(absent, 'POST', { read: true, sessionToken: 'tok-old' }))).toEqual([GUEST]);
    vi.stubEnv('CHAT_ENABLED', 'false');
    try {
      expect(await list(await send(() => 'synthetic prompt', 'POST', { read: true, sessionToken: 'tok-old' }))).toEqual([GUEST]);
      expect((await send(() => 'synthetic prompt', 'POST', { message: 'hi' })).status).toBe(503);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a failed read answers and reports as the GET does, a failed turn in its own words', async () => {
    h.sessionReadError = { code: '57014' };
    const { captureException } = await import('@sentry/react-router');
    const failed = async (run: () => Promise<Response>) => {
      vi.mocked(captureException).mockClear();
      const res = await run();
      return [res.status, (await res.json()).error, vi.mocked(captureException).mock.calls];
    };
    const report = (words: string) => [[new Error(words), { tags: { feature: 'chat' } }]];
    const post = (body: object) => () => send(() => 'synthetic prompt', 'POST', { sessionToken: 'tok-old', message: 'typed words', ...body });
    const read = [500, 'Internal error', report('Chat: Loader failed')];
    expect(await failed(post({ read: true }))).toEqual(read);
    expect(await failed(() => get('sessionToken=tok-old'))).toEqual(read);
    expect(await failed(post({}))).toEqual([500, 'Failed to process message', report('Chat: Action failed')]);
  });

  it.each([
    ['no JSON', (): string => '{', 400], ['no object', (): string => '[]', 400], ['a malformed chat id', (): string => '{"conversationId":"x"}', 400],
    ['over 2 MB', () => ' '.repeat(2 * 1024 * 1024 + 1), 413],
    ['cut off', () => new ReadableStream({ start: (c) => c.error(new Error('cut')) }), 413],
  ] as const)('with chat off, a body that is %s is refused for the body', async (_case, body, status) => {
    vi.stubEnv('CHAT_ENABLED', 'false');
    try {
      const { action } = await import('./api.chat');
      for (const method of ['POST', 'DELETE']) {
        const request = new Request('https://drstanfield.com/api/chat', { method, body: body(), duplex: 'half' } as RequestInit);
        expect((await action({ request, params: {} } as unknown as Parameters<typeof action>[0]) as Response).status).toBe(status);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('checks the signature first', async () => {
    const refusal = new Response(null, { status: 400 });
    h.getAuthenticatedUser.mockRejectedValueOnce(refusal);
    await expect(send(() => 'synthetic prompt', 'POST', { read: true, sessionToken: 'tok-old' })).rejects.toBe(refusal);
    expect(h.queries).toEqual([]);
  });

  it('the iPhone route has no read: it answers a turn', async () => {
    const app = { [Symbol.for('roadmap.us52.app-attested')]: true };
    const ask = (message?: string) => send(() => 'synthetic prompt', 'POST', { read: true, sessionToken: 'tok-old', message }, app);
    expect(await (await ask()).json()).toEqual({ success: false, error: 'message required' });
    expect(await (await ask('hi')).json()).not.toHaveProperty('conversations');
    expect(h.classify).toHaveBeenCalledTimes(1);
    expect(h.queries).toEqual([]);
  });

  it('a DELETE with read: true deletes', async () => {
    const res = await send(() => 'synthetic prompt', 'DELETE', { read: true, conversationId: GUEST, sessionToken: 'tok-old' });
    expect(await res.json()).toEqual({ success: true });
    expect(h.parents.map((p) => p.id)).toEqual([FOREIGN]);
  });

  it.each([['true'], [1]])('read: %j is no read', async (read) => {
    const res = await send(() => 'synthetic prompt', 'POST', { read, sessionToken: 'tok-old' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'message required' });
  });

  it.each([[true, GUEST], [false, FOREIGN]])('a signed-in customer with a guest token (localFirst: %s) gets the chats of %s', async (localFirst, owner) => {
    const { createUserClient } = await import('../lib/supabase-client.server');
    h.getAuthenticatedUser.mockResolvedValue({ userId: FOREIGN, customerId: '7001', client: createUserClient(FOREIGN), admin: null } as never);
    try {
      expect(await list(await send(() => 'synthetic prompt', 'POST', { read: true, sessionToken: 'tok-old', localFirst }))).toEqual([owner]);
    } finally {
      h.getAuthenticatedUser.mockReset().mockResolvedValue(null);
    }
  });

  it.each([[42], [true], [['tok-old']], [{ token: 'tok-old' }]])('a token that is not text (%j) is no token', async (sessionToken) => {
    const { guestSession } = await spies();
    const res = await send(() => 'synthetic prompt', 'POST', { read: true, sessionToken });
    expect(await res.json()).toEqual({ success: true, conversations: [], isGuest: true });
    expect(guestSession).not.toHaveBeenCalled();
    await send(() => 'synthetic prompt', 'POST', { message: 'hi', sessionToken });
    await send(() => 'synthetic prompt', 'DELETE', { conversationId: GUEST, sessionToken });
    expect(guestSession.mock.calls.map(([, token]) => token)).toEqual([null, null]);
  });
});
