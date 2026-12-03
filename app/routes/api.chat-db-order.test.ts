import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaimsState } from '../lib/single-use-claims.test-helpers';

// The database calls a site-chat turn makes, in order, and the answer, for
// success, a conversation not found, auth failure, a dedup hit, the rate limit
// and a model failure: the ownership check before any transcript read (US-15
// AC6a), the app-proxy 400 (AC9), the turn cap (AC45), the dedup claim (AC63)
// and the rows each path leaves (AC70). Every user-client call takes a fake
// 30 ms. No paid call.

const claims = vi.hoisted(() => ({ state: null as null | ClaimsState }));
const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  auth: vi.fn(),
  appProxy: vi.fn(),
  getChatCompletion: vi.fn(),
  takeWebChatTurn: vi.fn(() => true),
  log: [] as string[],
}));
vi.mock('../lib/supabase-client.server', async (actual) => {
  const helpers = await import('../lib/single-use-claims.test-helpers');
  claims.state ??= helpers.newClaimsState();
  const admin = helpers.claimsAdmin(claims.state);
  return {
    ...(await actual<object>()),
    supabaseAdmin: { from: (table: string) => {
      const q = admin.from(table) as unknown as { insert: (row: never) => unknown; delete: () => unknown };
      if (table !== 'single_use_claims') return q;
      return { insert: (row: never) => { mocks.log.push('claim:insert'); return q.insert(row); }, delete: () => { mocks.log.push('claim:delete'); return q.delete(); } };
    } },
    createUserClient: supa.createUserClient,
  };
});
vi.mock('../lib/route-helpers.server', async (original) => ({
  ...await original<typeof import('../lib/route-helpers.server')>(),
  getAuthenticatedUser: mocks.auth,
}));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: mocks.appProxy } } }));
vi.mock('../lib/rate-limiter', async (original) => ({
  ...await original<typeof import('../lib/rate-limiter')>(),
  takeWebChatTurn: mocks.takeWebChatTurn,
}));
const supa = vi.hoisted(() => ({
  logAudit: vi.fn(), getProfile: vi.fn(async () => null), updateSubscriptionPlan: vi.fn(),
  createUserClient: vi.fn(() => ({ from: mocks.from })),
  getOrCreateGuestSession: vi.fn(async () => ({ sessionId: '87654321-4321-4321-8321-cba987654321', sessionToken: 'tok' })),
  GuestRateLimitError: class extends Error {},
}));
vi.mock('../lib/supabase-identity.server', async (o) => ({ ...await o<object>(), logAudit: supa.logAudit }));
vi.mock('../lib/supabase-guest.server', async (o) => ({ ...await o<object>(), getOrCreateGuestSession: supa.getOrCreateGuestSession, GuestRateLimitError: supa.GuestRateLimitError }));
vi.mock('../lib/supabase-account.server', async (o) => ({ ...await o<object>(), getProfile: supa.getProfile, updateSubscriptionPlan: supa.updateSubscriptionPlan }));
vi.mock('../lib/chat.server', async (original) => (await import('../lib/chat-server.test-helpers')).chatServerStub(await original<typeof import('../lib/chat.server')>(), {
  buildConversationMessages: (_history: unknown, message: string) => [{ role: 'user', content: message }],
  getChatCompletion: mocks.getChatCompletion,
}));
vi.mock('../lib/chat-router.server', async (original) => ({
  ...await original<typeof import('../lib/chat-router.server')>(),
  routeQuery: vi.fn(),
  reportRouterFailure: vi.fn(),
}));
vi.mock('../lib/chat-classifier.server', async (original) => ({
  ...await original<typeof import('../lib/chat-classifier.server')>(),
  classifyMessage: async () => ({ routerSkipped: true, classification: 'SKIP', latencyMs: 0 }),
  shouldFireRouter: () => false,
}));

import { action } from './api.chat';
import { newClaimsState, resetClaimsState } from '../lib/single-use-claims.test-helpers';

const conv = '12345678-1234-4234-8234-123456789abc';
const userId = '11111111-1111-4111-8111-111111111111';
const QUESTION = 'Synthetic question about sleep';
const FAKE_MS = 30;
type Row = { table: string; row: Record<string, unknown> };
type Query = Record<string, (...args: never[]) => unknown>;
let inserts: Row[];
let messages: Array<Record<string, unknown>>;
let parentFound: boolean;
let inFlight: number;

const completion = { content: 'Synthetic answer', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }, isFallback: false, stopReason: 'end_turn' };

beforeEach(() => {
  resetClaimsState(claims.state ??= newClaimsState());
  vi.stubEnv('SHOPIFY_API_SECRET', 'test-secret-good');
  inserts = [];
  messages = [];
  parentFound = true;
  inFlight = 0;
  mocks.log.length = 0;
  mocks.takeWebChatTurn.mockReset().mockReturnValue(true);
  mocks.appProxy.mockReset();
  mocks.getChatCompletion.mockReset().mockResolvedValue(completion);
  mocks.auth.mockReset().mockResolvedValue({ client: { from: mocks.from }, userId, customerId: null, admin: null });
  mocks.from.mockReset().mockImplementation((table: string) => {
    const query: Query = {};
    let op = 'select';
    for (const method of ['select', 'eq', 'order', 'limit', 'single', 'maybeSingle']) query[method] = () => query;
    query.update = () => { op = 'update'; return query; };
    query.delete = () => { op = 'delete'; return query; };
    query.insert = (row: Record<string, unknown>) => {
      op = 'insert';
      inserts.push({ table, row });
      if (table === 'chat_messages') messages.push({ is_fallback: false, failure_mode: null, ...row, created_at: new Date().toISOString() });
      return query;
    };
    query.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      mocks.log.push(`${table}:${op}`);
      inFlight++;
      const data = table === 'chat_conversations'
        ? (op === 'select' ? (parentFound ? { id: conv } : null) : { id: conv })
        : table === 'chat_messages' ? messages.slice() : [];
      return new Promise((done) => setTimeout(() => {
        inFlight--;
        done({ data, error: null });
      }, FAKE_MS)).then(resolve, reject);
    };
    return query;
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function post(body: Record<string, unknown>) {
  const request = new Request('https://drstanfield.com/api/chat?logged_in_customer_id=123', {
    method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
  });
  return action({ request, params: {}, context: undefined } as Parameters<typeof action>[0]);
}

/** The fire-and-forget writes and the claim's release land after the reply. */
const settled = (calls: number) => vi.waitFor(() => {
  expect(mocks.log).toHaveLength(calls);
  expect(claims.state!.rows.size).toBe(0);
  expect(inFlight).toBe(0);
});

const userRows = () => inserts.filter((i) => i.table === 'chat_messages' && i.row.role === 'user');
const CLAIM = ['claim:insert', 'claim:delete'];
const RELEASE = 'claim:delete';
/** After the reply: the answer row and the timestamp, the release, then the match row once the answer row exists. */
const FIRE_AND_FORGET = ['chat_messages:insert', 'chat_conversations:update', RELEASE, 'chat_match_events:insert'];

describe('US-15 AC6a, AC63, AC70 — the database calls of a site-chat turn, pinned', () => {
  it('success in an existing conversation: check, history, claim, the question row, then the answer writes', async () => {
    const res = await post({ message: QUESTION, conversationId: conv });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, conversationId: conv, messageId: null, content: 'Synthetic answer', isFallback: false });
    await settled(9);
    // CLAIM: the claim and the store's sweep of stale claims; RELEASE after the reply.
    expect(mocks.log).toEqual(['chat_conversations:select', 'chat_messages:select', ...CLAIM, 'chat_messages:insert', ...FIRE_AND_FORGET]);
    expect(mocks.getChatCompletion).toHaveBeenCalledTimes(1);
    expect(userRows()).toHaveLength(1);
  });

  it('success with no conversation: claim, the conversation row, the question row, then the answer writes', async () => {
    const res = await post({ message: QUESTION });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, conversationId: conv, content: 'Synthetic answer' });
    await settled(8);
    expect(mocks.log).toEqual([...CLAIM, 'chat_conversations:insert', 'chat_messages:insert', ...FIRE_AND_FORGET]);
  });

  it('a conversation not found: the ownership check alone, a 404, no transcript read, no claim, no row', async () => {
    parentFound = false;
    const res = await post({ message: QUESTION, conversationId: conv });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: 'Conversation not found' });
    await vi.waitFor(() => expect(inFlight).toBe(0));
    expect(mocks.log).toEqual(['chat_conversations:select']);
    expect(claims.state!.inserts).toBe(0);
    expect(inserts).toEqual([]);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('an unsigned request: the app-proxy check throws its 400 before any database call', async () => {
    mocks.auth.mockReset().mockImplementation(async () => { throw new Response('Bad request', { status: 400 }); });
    const thrown = await post({ message: QUESTION, conversationId: conv }).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(Response);
    expect((thrown as Response).status).toBe(400);
    expect(mocks.log).toEqual([]);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('a dedup hit: check and history, then the stored reply; no claim, no row, no model call', async () => {
    const now = new Date().toISOString();
    messages = [
      { role: 'user', content: QUESTION, created_at: now, is_fallback: false, failure_mode: null },
      { role: 'assistant', content: 'Stored answer', created_at: now, is_fallback: false, failure_mode: null },
    ];
    const res = await post({ message: QUESTION, conversationId: conv });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, conversationId: conv, messageId: null, content: 'Stored answer' });
    expect(mocks.log).toEqual(['chat_conversations:select', 'chat_messages:select']);
    expect(inserts).toEqual([]);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('the rate limit: a 429 before any database call', async () => {
    mocks.takeWebChatTurn.mockReturnValue(false);
    const res = await post({ message: QUESTION, conversationId: conv });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ success: false, error: 'rate_limited' });
    expect(mocks.log).toEqual([]);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('a model failure: a 500, the question row stays, no answer writes', async () => {
    mocks.getChatCompletion.mockReset().mockRejectedValue(new Error('synthetic'));
    const res = await post({ message: QUESTION, conversationId: conv });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: 'Failed to process message' });
    await settled(6);
    expect(mocks.log).toEqual(['chat_conversations:select', 'chat_messages:select', ...CLAIM, 'chat_messages:insert', RELEASE]);
    expect(inserts.map((i) => `${i.table}:${i.row.role}`)).toEqual(['chat_messages:user']);
  });
});
