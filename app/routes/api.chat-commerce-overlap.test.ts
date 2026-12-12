/**
 * US-15 AC107: a signed-in turn starts the router as soon as the
 * classifier answers, while the orders lookup is still in flight, and the
 * orders still reach the system blocks. The classifier, router, orders
 * lookup and model are fakes: no paid call, no Shopify call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const usage = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };
const mocks = vi.hoisted(() => ({
  auth: vi.fn(), from: vi.fn(), route: vi.fn(), classify: vi.fn(), orders: vi.fn(),
  blocksOpts: [] as Array<{ orderSummary?: string }>,
  completions: 0,
}));
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn(), init: vi.fn(), close: vi.fn() }));
vi.mock('../lib/route-helpers.server', async (original) => ({
  ...await original<typeof import('../lib/route-helpers.server')>(),
  getAuthenticatedUser: mocks.auth,
  getCustomerOrders: mocks.orders,
}));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('../lib/supabase-identity.server', async (o) => ({ ...await o<object>(), logAudit: vi.fn() }));
vi.mock('../lib/supabase-guest.server', async (o) => ({ ...await o<object>(),
  getOrCreateGuestSession: vi.fn(async () => ({ sessionId: '87654321-4321-4321-8321-cba987654321', sessionToken: 'tok' })) }));
vi.mock('../lib/supabase-account.server', async (o) => ({ ...await o<object>(), getProfile: vi.fn(async () => null), updateSubscriptionPlan: vi.fn() }));
vi.mock('../lib/supabase-client.server', async (o) => ({ ...await o<object>(), createUserClient: vi.fn(() => ({ from: mocks.from })) }));
vi.mock('../lib/chat.server', async (original) => (await import('../lib/chat-server.test-helpers')).chatServerStub(await original<typeof import('../lib/chat.server')>(), {
  buildSystemBlocks: (_ctx: string, opts: { orderSummary?: string }) => { mocks.blocksOpts.push(opts); return []; },
  getChatCompletion: async () => {
    mocks.completions++;
    return { content: 'Synthetic answer', usage, isFallback: false, stopReason: 'end_turn' };
  },
}));
vi.mock('../lib/chat-router.server', async (original) => ({
  ...await original<typeof import('../lib/chat-router.server')>(),
  routeQuery: mocks.route, reportRouterFailure: vi.fn(),
}));
vi.mock('../lib/chat-classifier.server', async (original) => ({
  ...await original<typeof import('../lib/chat-classifier.server')>(),
  classifyMessage: mocks.classify,
}));

import { action } from './api.chat';

const id = '12345678-1234-4234-8234-123456789abc';
const classifierSays = (classification: string) =>
  mocks.classify.mockResolvedValue({ classification, routerSkipped: classification !== 'ROUTE' && classification !== 'ERROR', latencyMs: 0, cacheHit: false, raw: classification, usage, error: null });

beforeEach(() => {
  mocks.blocksOpts = [];
  mocks.completions = 0;
  mocks.route.mockReset().mockResolvedValue({ handles: [], rawJson: null, usage, latencyMs: 1, cacheHit: false, error: null });
  mocks.from.mockReset().mockImplementation(() => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'single', 'maybeSingle', 'update', 'delete', 'insert']) q[m] = () => q;
    q.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: { id }, error: null }).then(resolve);
    return q;
  });
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

/** Each test posts its own words, so a turn one test leaves held never makes the next one busy. */
function post(message: string) {
  const request = new Request('https://health-tool-app.fly.dev/api/chat?shop=drstanfield.myshopify.com&logged_in_customer_id=7001&timestamp=1&signature=abc', {
    method: 'POST', body: JSON.stringify({ message }), headers: { 'content-type': 'application/json' },
  });
  return action({ request, params: {} } as Parameters<typeof action>[0]);
}

/** An orders lookup the test answers by hand, for a customer the orders cache has not seen. */
let nextCustomer = 7001;
function heldOrders() {
  mocks.auth.mockResolvedValue({ client: { from: mocks.from }, userId: id, customerId: String(nextCustomer++), admin: {} });
  let answer!: (summary: string) => void;
  mocks.orders.mockReturnValue(new Promise<string>((done) => { answer = done; }));
  return (summary: string) => answer(summary);
}

describe('US-15 AC107: the router does not wait for the orders lookup', () => {
  it('ROUTE: the router is asked while the orders lookup is still in flight; the orders still reach the prompt', async () => {
    classifierSays('ROUTE');
    const answerOrders = heldOrders();
    const reply = post('Synthetic question about sleep');
    await vi.waitFor(() => expect(mocks.orders).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(mocks.route).toHaveBeenCalledTimes(1));
    // Nothing past the lookups has run yet: the turn still waits for the orders.
    expect(mocks.blocksOpts).toHaveLength(0);
    expect(mocks.completions).toBe(0);
    answerOrders('Order #1001 (synthetic)');
    expect((await reply).status).toBe(200);
    expect(mocks.blocksOpts[0].orderSummary).toBe('Order #1001 (synthetic)');
    expect(mocks.completions).toBe(1);
  });

  it('SKIP: still no router request, and the turn still waits for the orders', async () => {
    classifierSays('SKIP');
    const answerOrders = heldOrders();
    const reply = post('Synthetic hello');
    await vi.waitFor(() => expect(mocks.orders).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(mocks.completions).toBe(0);
    answerOrders('');
    expect((await reply).status).toBe(200);
    expect(mocks.route).not.toHaveBeenCalled();
    expect(mocks.completions).toBe(1);
  });
});
