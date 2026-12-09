import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// US-77 AC15: the iPhone app's turn, and only it, reads the record plan. The route picks the composition from
// the attestation marker the app's route sets in the server-built context, never from the request: no body
// field or header turns a web turn into an app turn. The context is the real builder's; no health value
// reaches a log line or Sentry.

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  complete: vi.fn(async () => ({
    content: 'Synthetic answer', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 },
    isFallback: false, stopReason: 'end_turn',
  })),
  sentry: vi.fn(),
  blocks: vi.fn(() => []),
}));
vi.mock('@sentry/react-router', async (o) => ({ ...await o<object>(), captureMessage: mocks.sentry, captureException: mocks.sentry, withScope: mocks.sentry, setExtra: mocks.sentry }));
vi.mock('../lib/route-helpers.server', async (original) => ({
  ...await original<typeof import('../lib/route-helpers.server')>(),
  getAuthenticatedUser: vi.fn(async () => null),
}));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
const supa = vi.hoisted(() => ({
  from: vi.fn(() => {
    const query: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'order', 'limit', 'single', 'maybeSingle', 'insert', 'update', 'delete']) query[m] = () => query;
    query.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve);
    return query;
  }),
}));
vi.mock('../lib/supabase-guest.server', async (o) => ({ ...await o<object>(), getOrCreateGuestSession: vi.fn(async () => ({ sessionId: '87654321-4321-4321-8321-cba987654321', sessionToken: 'tok' })) }));
vi.mock('../lib/supabase-client.server', () => ({ supabaseAdmin: null, createUserClient: vi.fn(() => ({ from: supa.from })) }));
vi.mock('../lib/chat.server', async (original) => {
  const real = await original<typeof import('../lib/chat.server')>();
  mocks.resolve.mockImplementation(real.resolveChatContext);
  return (await import('../lib/chat-server.test-helpers')).chatServerStub(real, { resolveChatContext: mocks.resolve, getChatCompletion: mocks.complete, buildSystemBlocks: mocks.blocks });
});
vi.mock('../lib/chat-router.server', async (original) => ({
  ...await original<typeof import('../lib/chat-router.server')>(),
  routeQuery: vi.fn(), reportRouterFailure: vi.fn(),
}));
vi.mock('../lib/chat-classifier.server', () => ({
  classifyMessage: async () => ({ routerSkipped: true, classification: 'SKIP', latencyMs: 0 }),
  shouldFireRouter: () => false,
}));

import { action } from './api.chat';
import { recordComposition } from '../../packages/health-core/src/record-plan';
import { recordWording } from '../../packages/health-core/src/chat-record-wording';

const logs: unknown[][] = [];
beforeEach(() => {
  logs.length = 0;
  for (const level of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, level).mockImplementation((...args) => { logs.push(args); });
});
afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks(); });

/** A record with values no log may hold: distinctive numbers, synthetic. */
const GUEST_INPUTS = { sex: 'male', birthYear: 1970, heightCm: 178.3, weightKg: 91.7, ldlC: 4.37, unitSystem: 'si', medications: [], screenings: [] };

async function post(body: Record<string, unknown>, opts: { context?: Record<symbol, unknown>; headers?: Record<string, string> } = {}) {
  const request = new Request('https://drstanfield.com/api/chat', {
    method: 'POST', body: JSON.stringify({ message: 'how is my plan', history: [], guestInputs: GUEST_INPUTS, ...body }),
    headers: { 'content-type': 'application/json', ...opts.headers },
  });
  const res = await action({ request, params: {}, context: opts.context } as unknown as Parameters<typeof action>[0]);
  await new Promise((resolve) => setImmediate(resolve));
  return res;
}

const APP = { [Symbol.for('roadmap.us52.app-attested')]: true };
/** The composition the route asked for, and the ids of the cards the model was given. */
const composed = () => {
  const [, composition] = mocks.resolve.mock.calls[0] as [unknown, unknown];
  const json = JSON.parse((mocks.resolve.mock.results[0].value as { userContextJson: string }).userContextJson);
  return { composition, ids: (json.currentSuggestions as Array<{ id: string }>).map((s) => s.id), derived: Object.keys(json.derivedValues) };
};

describe('US-77 AC15: the composition comes from the attestation marker alone', () => {
  it("the app's attested turn reads the record plan", async () => {
    expect((await post({}, { context: APP })).status).toBe(200);
    const { composition, derived } = composed();
    expect(composition).toBe(recordComposition);
    expect(derived).not.toContain('bmiCategory');
    expect(derived).not.toContain('nonHdlCholesterol');
    // US-77 AC16: and the record's words.
    expect((mocks.blocks.mock.calls[0] as unknown[])[1]).toMatchObject({ wording: recordWording });
  });

  it("the attested turn with edits: 1 gets the app's tools and run_roadmap words (opts.app); without it, no tools", async () => {
    await post({ edits: 1 }, { context: APP });
    const [, , edits, , opts] = mocks.complete.mock.calls[0] as unknown as [unknown, unknown, boolean, unknown, { app?: boolean; compose?: unknown }];
    expect(edits).toBe(true);
    expect(opts.app).toBe(true);
    expect(opts.compose).toBe(recordComposition);
    mocks.complete.mockClear();
    await post({}, { context: APP });
    const [, , noEdits, , bare] = mocks.complete.mock.calls[0] as unknown as [unknown, unknown, boolean, unknown, { app?: boolean; subscriptionTool?: boolean }];
    expect(noEdits).toBe(false);
    expect(bare.app).toBeUndefined();
    expect(bare.subscriptionTool).toBeUndefined();
  });

  it("the widget's turn reads the full plan", async () => {
    expect((await post({ localFirst: true, sessionToken: 'tok' })).status).toBe(200);
    expect(composed().composition).toBeUndefined();
    expect(composed().derived).toContain('bmiCategory');
  });

  const SPOOFS: Array<[string, Record<string, unknown>, Record<string, string>]> = [
    ['app: true', { app: true }, {}],
    ['composition: record', { composition: 'record' }, {}],
    ['edits: 1', { edits: 1 }, {}],
    ['a record-plan guestInputs key', { guestInputs: { ...GUEST_INPUTS, composition: 'record', record: true } }, {}],
    ['an attestation-like header', {}, { 'x-app-attested': '1', 'x-apple-attest': 'test-token-good', 'user-agent': 'HealthRoadmap/1.0 CFNetwork' }],
    ['the marker name as a field', { 'roadmap.us52.app-attested': true }, {}],
  ];
  it.each(SPOOFS)('a web request carrying %s still reads the full plan', async (_label, body, headers) => {
    expect((await post({ localFirst: true, sessionToken: 'tok', ...body }, { headers })).status).toBe(200);
    expect(composed().composition).toBeUndefined();
    const opts = (mocks.complete.mock.calls[0] as unknown[])[4] as { app?: boolean };
    expect(opts.app).toBeUndefined();
    expect((opts as { compose?: unknown }).compose).toBeUndefined();
    // US-77 AC16: the prompt's own words.
    expect(((mocks.blocks.mock.calls[0] as unknown[])[1] as { wording?: unknown }).wording).toBeUndefined();
  });

  it('no health value reaches a log line or Sentry on either turn', async () => {
    await post({}, { context: APP });
    await post({ localFirst: true, sessionToken: 'tok' });
    const text = JSON.stringify([logs, mocks.sentry.mock.calls]);
    for (const value of ['178.3', '91.7', '4.37']) expect(text).not.toContain(value);
  });
});
