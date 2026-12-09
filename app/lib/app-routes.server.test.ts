import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// US-52: the iPhone app's routes. The gate (AC1–AC4) with a fake Apple CA, the
// chat turn run by the widget's pipeline with nothing stored (AC5), and the
// web's lab extraction reused (AC7). Model calls are mocked: no spend.

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  guest: vi.fn(),
  audit: vi.fn(),
  getChatCompletion: vi.fn(),
  extract: vi.fn(),
  event: vi.fn(),
  rootPem: '',
}));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: null, createUserClient: supa.createUserClient }));
// api.chat.ts imports these from their defining modules (S-14).
const supa = vi.hoisted(() => ({
  logAudit: mocks.audit, getProfile: vi.fn(async () => null), updateSubscriptionPlan: vi.fn(),
  createUserClient: vi.fn(() => ({ from: mocks.from })),
  getOrCreateGuestSession: mocks.guest,
  GuestRateLimitError: class extends Error {},
}));
vi.mock('./supabase-identity.server', async (o) => ({ ...await o<object>(), logAudit: supa.logAudit }));
vi.mock('./supabase-guest.server', async (o) => ({ ...await o<object>(), getOrCreateGuestSession: supa.getOrCreateGuestSession, GuestRateLimitError: supa.GuestRateLimitError }));
vi.mock('./supabase-account.server', async (o) => ({ ...await o<object>(), getProfile: supa.getProfile, updateSubscriptionPlan: supa.updateSubscriptionPlan }));
vi.mock('./chat.server', async (original) => (await import('./chat-server.test-helpers')).chatServerStub(await original<typeof import('./chat.server')>(), {
  resolveChatContext: (inputs: unknown) => ({ userContextJson: JSON.stringify(inputs ?? null) }),
  buildConversationMessages: (history: unknown[], message: string) => [...history, { role: 'user', content: message }],
  loadMatchedArticlesFromHandles: () => ({ content: 'x', titles: ['ApoB explained'], skipped: [], reduced: [] }),
  surfacePosture: (surface: string) => surface,
  getChatCompletion: mocks.getChatCompletion,
  generateTitle: () => 't',
}));
vi.mock('./chat-router.server', async (original) => ({
  ...await original<typeof import('./chat-router.server')>(),
  routeQuery: vi.fn(async () => ({ handles: ['apob'], latencyMs: 0, cacheHit: false, usage: { inputTokens: 0, cacheReadTokens: 0 } })),
  reportRouterFailure: vi.fn(),
}));
vi.mock('./product-events.server', async (original) => ({
  ...await original<typeof import('./product-events.server')>(),
  recordServerEvent: mocks.event,
}));
vi.mock('./chat-classifier.server', () => ({ classifyMessage: async () => ({ routerSkipped: false, classification: 'ROUTE', latencyMs: 0 }), shouldFireRouter: () => true }));
vi.mock('./anthropic.server', async (original) => ({
  ...await original<typeof import('./anthropic.server')>(),
  extractOrClassify: mocks.extract,
}));
vi.mock('./app-attest.server', async (original) => {
  const real = await original<typeof import('./app-attest.server')>();
  // The test CA stands in for Apple's root; everything else is real.
  return { ...real, attestConfig: (env?: NodeJS.ProcessEnv) => { const c = real.attestConfig(env); return c && { ...c, rootPem: mocks.rootPem }; } };
});

import { appChallenge, appChat, appLabImport, appRegister as register } from './app-routes.server';
import { appLimits, type KeyStore, type UseOutcome } from './app-gate.server';
import { ipBucket } from './ip-key.server';
import { fakeDevice } from './app-attest.test-helpers';
import { requestClientData } from './app-attest.server';
import { MAX_TRACKED_KEYS, machineFiles } from './rate-limiter';
import { recordComposition } from '../../packages/health-core/src/record-plan';

const APP_ID = 'TEAM123456.com.drstanfield.healthroadmap';
const device = fakeDevice(APP_ID);
mocks.rootPem = device.rootPem;
/** A second phone behind the same IP (its row is put in the store directly). */
const other = fakeDevice(APP_ID);
const BASE = 'https://health-tool-edu.fly.dev';
const saved = { ...process.env };

/** An in-memory store with the SQL function's semantics. */
function memoryStore(): KeyStore & { rows: Map<string, { publicKey: string; environment: 'production' | 'development'; count: number; uses: Record<string, number> }>; fail?: boolean } {
  const rows = new Map();
  const store = {
    rows,
    fail: false,
    async get(keyId: string) { if (store.fail) throw new Error('down'); const r = rows.get(keyId); return r ? { publicKey: r.publicKey, environment: r.environment } : null; },
    async insert(k: { keyId: string; publicKeyPem: string; environment: 'production' | 'development' }) {
      if (store.fail) throw new Error('down');
      if (rows.has(k.keyId)) return 'exists' as const;
      rows.set(k.keyId, { publicKey: k.publicKeyPem, environment: k.environment, count: 0, uses: { chat: 0, lab: 0 } });
      return 'ok' as const;
    },
    async use(keyId: string, counter: number, kind: 'chat' | 'lab', cap: number): Promise<UseOutcome> {
      if (store.fail) throw new Error('down');
      const r = rows.get(keyId);
      if (!r) return 'unknown';
      if (counter <= r.count) return 'stale';
      r.count = counter;
      if (r.uses[kind] + 1 > cap) return 'limit';
      r.uses[kind] += 1;
      return 'ok';
    },
  };
  return store;
}

let store: ReturnType<typeof memoryStore>;
let counter: number;

async function registered() {
  const { challenge } = await appChallenge(new Request(`${BASE}/api/app/v1/attest/challenge`, { method: 'POST' })).json();
  const res = await register(new Request(`${BASE}/api/app/v1/attest/register`, {
    method: 'POST', headers: { 'fly-client-ip': '203.0.113.9' },
    body: JSON.stringify({ keyId: device.keyId, attestation: device.attest(challenge).toString('base64'), challenge }),
  }), store);
  return res;
}

function signed(path: string, body: object, o: { counter?: number; tamper?: boolean; ip?: string; by?: typeof device; keyId?: string } = {}) {
  const raw = Buffer.from(JSON.stringify(body));
  const c = o.counter ?? ++counter;
  const by = o.by ?? device;
  const assertion = by.assert(requestClientData('POST', path, raw), c, APP_ID);
  return new Request(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'x-app-attest-key': o.keyId ?? by.keyId, 'x-app-attest-assertion': assertion, 'fly-client-ip': o.ip ?? '203.0.113.9' },
    body: o.tamper ? Buffer.from(JSON.stringify({ ...body, message: 'other' })) : raw,
  });
}

const chatBody = { message: 'What is ApoB?', history: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'hello' }], guestInputs: { unitSystem: 'si', medications: [], screenings: [], sex: 'female' }, stream: true };

async function lines(res: Response) {
  return (await res.text()).trimEnd().split('\n').map((l) => JSON.parse(l));
}

beforeEach(async () => {
  Object.assign(process.env, { APP_ATTEST_TEAM_ID: 'TEAM123456', SHOPIFY_API_SECRET: 'test-secret' });
  delete process.env.APP_ATTEST_DEV_BYPASS;
  delete process.env.CHAT_SURFACE;
  for (const c of [appLimits.failures, appLimits.keyFailures, appLimits.register, appLimits.registered, appLimits.challenges, appLimits.ip.chat, appLimits.ip.lab, appLimits.machine.chat, appLimits.machine.lab, appLimits.dev.chat, appLimits.dev.lab, machineFiles]) c.reset();
  store = memoryStore();
  counter = 0;
  mocks.getChatCompletion.mockReset().mockImplementation(async (_s: unknown, _m: unknown, _edits: boolean, onEvent?: (e: unknown) => void) => {
    onEvent?.({ type: 'text', text: 'Synthetic answer' });
    return { content: 'Synthetic answer', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }, isFallback: false, stopReason: 'end_turn' };
  });
  mocks.extract.mockReset().mockResolvedValue({
    classification: 'lab_report', reportDate: '2026-10-01', unrecognized: [], document: null,
    values: [{ metric: 'ldl', valueSI: 3.1, displayValue: 3.1, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' },
      { metric: 'hba1c', valueSI: 40, displayValue: 40, displayUnit: 'mmol/mol', displaySystem: 'si', confidence: 'high', recordedAt: '2025-04-02' }],
    additionalValues: [], refusedValues: [{ metric: 'creatinine', value: 80, unit: '', reason: 'unit' }],
  });
  mocks.from.mockReset();
  mocks.guest.mockReset();
  mocks.audit.mockReset();
  mocks.event.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  process.env = { ...saved };
  vi.restoreAllMocks();
});

describe('US-52 AC1: registration', () => {
  it('stores a key whose attestation checks out, once', async () => {
    expect((await registered()).status).toBe(200);
    expect(store.rows.has(device.keyId)).toBe(true);
    const again = await registered();
    expect(again.status).toBe(409);
    expect((await again.json()).reason).toBe('key_exists');
  });

  it('refuses a forged challenge and caps attempts per IP', async () => {
    const res = await register(new Request(`${BASE}/x`, { method: 'POST', headers: { 'fly-client-ip': '198.51.100.1' }, body: JSON.stringify({ keyId: device.keyId, attestation: 'AA==', challenge: 'nope' }) }), store);
    expect(res.status).toBe(401);
    for (let i = 0; i < 9; i++) await register(new Request(`${BASE}/x`, { method: 'POST', headers: { 'fly-client-ip': '198.51.100.1' }, body: '{}' }), store);
    const capped = await register(new Request(`${BASE}/x`, { method: 'POST', headers: { 'fly-client-ip': '198.51.100.1' }, body: '{}' }), store);
    expect(capped.status).toBe(429);
  });
});

describe('US-52 AC1a: a challenge is spent on first use', () => {
  const reg = (challenge: string, attestation: string, ip: string) => register(new Request(`${BASE}/api/app/v1/attest/register`, {
    method: 'POST', headers: { 'fly-client-ip': ip }, body: JSON.stringify({ keyId: device.keyId, attestation, challenge }),
  }), store);
  const fresh = async () => (await appChallenge(new Request(`${BASE}/api/app/v1/attest/challenge`, { method: 'POST' })).json()).challenge as string;

  it('registers once per challenge, even after the key row is gone', async () => {
    const challenge = await fresh();
    expect((await reg(challenge, device.attest(challenge).toString('base64'), '198.51.100.20')).status).toBe(200);
    store.rows.clear();
    const again = await reg(challenge, device.attest(challenge).toString('base64'), '198.51.100.21');
    expect(again.status).toBe(401);
    expect((await again.json()).reason).toBe('bad_challenge');
    expect(store.rows.size).toBe(0);
  });

  it('spends the challenge on a failed attempt too', async () => {
    const challenge = await fresh();
    expect((await reg(challenge, 'AA==', '198.51.100.22')).status).toBe(401);
    const after = await reg(challenge, device.attest(challenge).toString('base64'), '198.51.100.23');
    expect((await after.json()).reason).toBe('bad_challenge');
    expect(store.rows.size).toBe(0);
  });

  it('spends the challenge on a malformed attempt too (Codex R1)', async () => {
    const challenge = await fresh();
    const malformed = await register(new Request(`${BASE}/api/app/v1/attest/register`, {
      method: 'POST', headers: { 'fly-client-ip': '198.51.100.26' }, body: JSON.stringify({ keyId: 'not a key id', challenge }),
    }), store);
    expect(malformed.status).toBe(400);
    const after = await reg(challenge, device.attest(challenge).toString('base64'), '198.51.100.27');
    expect((await after.json()).reason).toBe('bad_challenge');
    expect(store.rows.size).toBe(0);
  });

  it('refuses another spelling of a spent challenge', async () => {
    const challenge = await fresh();
    expect((await reg(challenge, device.attest(challenge).toString('base64'), '198.51.100.24')).status).toBe(200);
    store.rows.clear();
    // Node's base64url decoder skips padding and stray characters: the same bytes, another string.
    const alias = `${challenge}==`;
    const res = await reg(alias, device.attest(alias).toString('base64'), '198.51.100.25');
    expect((await res.json()).reason).toBe('bad_challenge');
    expect(store.rows.size).toBe(0);
  });
});

describe('US-52 AC1/AC2: the gate', () => {
  it('refuses an unsigned request before any model call', async () => {
    const res = await appChat(new Request(`${BASE}/api/app/v1/chat`, { method: 'POST', body: JSON.stringify(chatBody) }), store);
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe('missing_assertion');
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('refuses an unknown key without reading the body', async () => {
    const req = signed('/api/app/v1/chat', chatBody);
    const res = await appChat(req, store);
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe('unknown_key');
    expect(req.bodyUsed).toBe(false);
  });

  it('refuses an altered body, a replayed counter and another path', async () => {
    await registered();
    expect((await (await appChat(signed('/api/app/v1/chat', chatBody, { tamper: true }), store)).json()).reason).toBe('bad_signature');
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { counter: 5 }), store)).status).toBe(200);
    expect((await (await appChat(signed('/api/app/v1/chat', chatBody, { counter: 5 }), store)).json()).reason).toBe('stale_counter');
    const labSigned = signed('/api/app/v1/lab-import', chatBody, { counter: 9 });
    const moved = new Request(`${BASE}/api/app/v1/chat`, { method: 'POST', headers: labSigned.headers, body: await labSigned.arrayBuffer() });
    expect((await (await appChat(moved, store)).json()).reason).toBe('bad_signature');
    expect(mocks.getChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('stops reading after an IP\'s unverified refusals reach the 200 backstop (US-52 AC4a, AC4c)', async () => {
    await registered();
    for (let i = 0; i < 200; i++) expect((await appChat(signed('/api/app/v1/chat', chatBody, { tamper: true }), store)).status).toBe(401);
    const req = signed('/api/app/v1/chat', chatBody);
    const res = await appChat(req, store);
    expect(res.status).toBe(429);
    expect(req.bodyUsed).toBe(false);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('reserves the failure budget before reading: 400 parallel forged requests read at most 200 bodies (US-52 AC4a)', async () => {
    await registered();
    const reqs = Array.from({ length: 400 }, () => signed('/api/app/v1/lab-import', chatBody, { tamper: true }));
    const res = await Promise.all(reqs.map((r) => appLabImport(r, store)));
    expect(reqs.filter((r) => r.bodyUsed).length).toBe(200);
    expect(res.filter((r) => r.status === 401).length).toBe(200);
    expect(res.filter((r) => r.status === 429).length).toBe(200);
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it('reserves the failure budget before the key read: 400 parallel unknown keys make at most 200 reads (US-52 AC4a)', async () => {
    let reads = 0;
    const get = store.get.bind(store);
    store.get = async (keyId: string) => { reads++; return get(keyId); };
    const res = await Promise.all(Array.from({ length: 400 }, () => appChat(signed('/api/app/v1/chat', chatBody), store)));
    expect(reads).toBe(200);
    expect(res.filter((r) => r.status === 429).length).toBe(200);
  });

  it('hands the reservation back for a request that passes, so good requests never spend the budget (US-52 AC4a)', async () => {
    await registered();
    for (let i = 0; i < 60; i++) expect((await appChat(signed('/api/app/v1/chat', chatBody), store)).status).toBe(200);
    expect(appLimits.failures.remaining(ipBucket('203.0.113.9'))).toBe(200);
  });

  it('a refund from a request pending across the window never reopens the next window (US-52 AC4a, Codex round 2 C1)', async () => {
    await registered();
    let release!: () => void;
    const get = store.get.bind(store);
    store.get = async (keyId: string) => { await new Promise<void>((r) => { release = r; }); return get(keyId); };
    const start = Date.now();
    const pending = appChat(signed('/api/app/v1/chat', { ...chatBody, stream: false }), store);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    // A minute past the day: the window opened at the reservation, a few ms after `start`.
    const now = vi.spyOn(Date, 'now').mockReturnValue(start + 24 * 60 * 60_000 + 60_000);
    try {
      store.get = get;
      for (let i = 0; i < 200; i++) expect((await appChat(signed('/api/app/v1/chat', chatBody, { tamper: true }), store)).status).toBe(401);
      release();
      expect((await pending).status).toBe(200);
      expect((await appChat(signed('/api/app/v1/chat', chatBody, { tamper: true }), store)).status).toBe(429);
    } finally {
      now.mockRestore();
    }
  });

  it('charges an oversized body to the failure budget, still a 413 (Codex re-check R2)', async () => {
    await registered();
    const big = { message: 'x'.repeat(2 * 1024 * 1024 + 10) };
    appLimits.failures.take(ipBucket('203.0.113.9'), 199);
    expect((await appChat(signed('/api/app/v1/chat', big), store)).status).toBe(413);
    let reads = 0;
    const get = store.get.bind(store);
    store.get = async (keyId: string) => { reads++; return get(keyId); };
    const req = signed('/api/app/v1/chat', big);
    const res = await appChat(req, store);
    expect(res.status).toBe(429);
    expect(reads).toBe(0);
    expect(req.bodyUsed).toBe(false);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('does not charge a dropped upload to the failure budget (re-check adversary R1)', async () => {
    await registered();
    const ok = signed('/api/app/v1/chat', chatBody);
    const broken = () => new Request(ok.url, {
      method: 'POST', headers: ok.headers, duplex: 'half',
      body: new ReadableStream({ pull(c) { c.error(new Error('connection reset')); } }),
    } as RequestInit);
    for (let i = 0; i < 60; i++) expect((await appChat(broken(), store)).status).toBe(400);
    expect(appLimits.failures.remaining(ipBucket('203.0.113.9'))).toBe(200);
  });

  it('answers 503, never a pass, with no team id, a store outage or on the brand surface', async () => {
    await registered();
    delete process.env.APP_ATTEST_TEAM_ID;
    expect((await appChat(signed('/api/app/v1/chat', chatBody), store)).status).toBe(503);
    process.env.APP_ATTEST_TEAM_ID = 'TEAM123456';
    store.fail = true;
    const down = await appChat(signed('/api/app/v1/chat', chatBody), store);
    expect(down.status).toBe(503);
    expect((await down.json()).reason).toBe('unavailable');
    // An outage is not abuse: its reservation is handed back (US-52 AC4a).
    expect(appLimits.failures.remaining(ipBucket('203.0.113.9'))).toBe(200);
    store.fail = false;
    process.env.CHAT_SURFACE = 'brand';
    expect((await appChat(signed('/api/app/v1/chat', chatBody), store)).status).toBe(503);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });
});

describe('US-52 AC3: the simulator bypass', () => {
  const dev = (path: string, body: object) => new Request(`${BASE}${path}`, { method: 'POST', headers: { 'x-app-attest-dev': 'sim-1', 'fly-client-ip': '203.0.113.9' }, body: JSON.stringify(body) });

  it('is refused in production even with the flag on', async () => {
    process.env.APP_ATTEST_DEV_BYPASS = '1';
    process.env.NODE_ENV = 'production';
    const res = await appChat(dev('/api/app/v1/chat', chatBody), store);
    expect(res.status).toBe(401);
    expect((await res.json()).reason).toBe('dev_bypass_refused');
    delete process.env.NODE_ENV;
    expect((await appChat(dev('/api/app/v1/chat', chatBody), store)).status).toBe(401);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('is refused without the flag, and accepted with it in development', async () => {
    process.env.NODE_ENV = 'development';
    expect((await appChat(dev('/api/app/v1/chat', chatBody), store)).status).toBe(401);
    process.env.APP_ATTEST_DEV_BYPASS = '1';
    expect((await appChat(dev('/api/app/v1/chat', chatBody), store)).status).toBe(200);
  });
});

describe('US-52 AC4: limits', () => {
  it('stops a key at its daily cap, before the model', async () => {
    await registered();
    for (let i = 0; i < 60; i++) expect((await appChat(signed('/api/app/v1/chat', { ...chatBody, stream: false }), store)).status).toBe(200);
    const over = await appChat(signed('/api/app/v1/chat', chatBody), store);
    expect(over.status).toBe(429);
    expect(mocks.getChatCompletion).toHaveBeenCalledTimes(60);
    // A key at its cap is not abuse: the failure budget is untouched (US-52 AC4a).
    expect(appLimits.failures.remaining(ipBucket('203.0.113.9'))).toBe(200);
  });

  it('charges a development key the flag no longer allows to the failure budget (R10, US-52 AC4a)', async () => {
    await registered();
    for (const row of store.rows.values()) row.environment = 'development';
    const res = await appChat(signed('/api/app/v1/chat', chatBody), store);
    expect(res.status).toBe(401);
    expect(appLimits.failures.remaining(ipBucket('203.0.113.9'))).toBe(199);
  });

  it('a request the IP or machine limit refuses spends no key use, but its counter is spent (US-52 AC4b)', async () => {
    await registered();
    const row = () => store.rows.get(device.keyId)!;
    appLimits.ip.chat.take(ipBucket('203.0.113.9'), appLimits.ip.chat.remaining(ipBucket('203.0.113.9')));
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { counter: 3 }), store)).status).toBe(429);
    expect(row().uses.chat).toBe(0);
    expect(row().count).toBe(3);
    appLimits.ip.chat.reset();
    expect((await (await appChat(signed('/api/app/v1/chat', chatBody, { counter: 3 }), store)).json()).reason).toBe('stale_counter');
    appLimits.machine.chat.take('machine', appLimits.machine.chat.remaining('machine'));
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { counter: 4 }), store)).status).toBe(429);
    expect(row().uses.chat).toBe(0);
    expect(row().count).toBe(4);
    // The machine refusal handed back the IP unit it had taken.
    expect(appLimits.ip.chat.remaining(ipBucket('203.0.113.9'))).toBe(200);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('a request the key refuses spends no IP or machine unit (US-52 AC4b)', async () => {
    await registered();
    store.rows.get(device.keyId)!.uses.chat = 60;
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { counter: 7 }), store)).status).toBe(429);
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { counter: 7 }), store)).status).toBe(401);
    expect(appLimits.ip.chat.remaining(ipBucket('203.0.113.9'))).toBe(200);
    expect(appLimits.machine.chat.remaining('machine')).toBe(appLimits.machine.chat.remaining('nobody'));
  });

  it('a store outage at the key step spends no IP or machine unit (US-52 AC4b, adversary R8)', async () => {
    await registered();
    store.use = async () => { throw new Error('down'); };
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { counter: 7 }), store)).status).toBe(503);
    expect(appLimits.ip.chat.remaining(ipBucket('203.0.113.9'))).toBe(200);
    expect(appLimits.machine.chat.remaining('machine')).toBe(appLimits.machine.chat.remaining('nobody'));
  });

  it('keys IPv6 on the /64', () => {
    expect(ipBucket('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(ipBucket('2001:db8:1:2:bbbb:cccc:dddd:eeee')).toBe('2001:db8:1:2::/64');
    expect(ipBucket('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipBucket('203.0.113.9')).toBe('203.0.113.9');
    expect(ipBucket('::ffff:203.0.113.9')).toBe('203.0.113.9');
  });
});

describe('US-52 AC4c: a verified key\'s failures are its own', () => {
  const IP = '203.0.113.9';
  const addOther = () => store.rows.set(other.keyId, {
    publicKey: crypto.createPublicKey(other.privateKey).export({ type: 'spki', format: 'pem' }).toString(),
    environment: 'production', count: 0, uses: { chat: 0, lab: 0 },
  });

  it('a key\'s own failures lock only that key; another key on the same IP still works (US-52 AC4c)', async () => {
    await registered();
    addOther();
    expect((await appChat(signed('/api/app/v1/chat', { ...chatBody, stream: false }, { counter: 5 }), store)).status).toBe(200);
    for (let i = 0; i < 20; i++) expect((await (await appChat(signed('/api/app/v1/chat', chatBody, { counter: 5 }), store)).json()).reason).toBe('stale_counter');
    // Its 20 failures handed the IP's units back.
    expect(appLimits.failures.remaining(ipBucket(IP))).toBe(200);
    // Locked, its next request is the over-limit 429 with no key read and no body read, and it
    // hands the IP's unit back, so a retry loop cannot burn the neighbours' backstop. A forged request naming it gets the same.
    let reads = 0;
    const get = store.get.bind(store);
    store.get = async (keyId: string) => { reads++; return get(keyId); };
    const lockedReq = signed('/api/app/v1/chat', chatBody, { counter: 6 });
    const locked = await appChat(lockedReq, store);
    expect(locked.status).toBe(429);
    expect((await locked.json()).reason).toBe('limit');
    const forgedReq = signed('/api/app/v1/chat', chatBody, { by: other, keyId: device.keyId });
    expect((await appChat(forgedReq, store)).status).toBe(429);
    expect(reads).toBe(0);
    expect(lockedReq.bodyUsed).toBe(false);
    expect(forgedReq.bodyUsed).toBe(false);
    expect(appLimits.failures.remaining(ipBucket(IP))).toBe(200);
    // The neighbour behind the same IP is untouched.
    expect((await appChat(signed('/api/app/v1/chat', { ...chatBody, stream: false }, { counter: 1, by: other }), store)).status).toBe(200);
    // The locked key's refusal reserved no shared unit: only the two passes spent one.
    expect(appLimits.ip.chat.remaining(ipBucket(IP))).toBe(198);
  });

  it('forged requests naming a victim\'s keyId never touch the victim\'s key budget (US-52 AC4c)', async () => {
    await registered();
    // Signed by another key, sent under the victim's key id: the signature fails first.
    for (let i = 0; i < 30; i++) {
      const res = await appChat(signed('/api/app/v1/chat', chatBody, { by: other, keyId: device.keyId }), store);
      expect((await res.json()).reason).toBe('bad_signature');
    }
    expect(appLimits.keyFailures.remaining(device.keyId)).toBe(20);
    expect(appLimits.failures.remaining(ipBucket(IP))).toBe(170);
    expect((await appChat(signed('/api/app/v1/chat', { ...chatBody, stream: false }, { ip: '198.51.100.40' }), store)).status).toBe(200);
  });
});

describe('US-52 AC4c: the key\'s unit and a burst', () => {
  const IP = '203.0.113.9';

  it('hands the key\'s unit back on a limit and on a store outage at the key step (US-52 AC4c)', async () => {
    await registered();
    store.rows.get(device.keyId)!.uses.chat = 60;
    for (let i = 0; i < 25; i++) expect((await appChat(signed('/api/app/v1/chat', chatBody), store)).status).toBe(429);
    expect(appLimits.keyFailures.remaining(device.keyId)).toBe(20);
    store.use = async () => { throw new Error('down'); };
    for (let i = 0; i < 25; i++) expect((await appChat(signed('/api/app/v1/chat', chatBody), store)).status).toBe(503);
    expect(appLimits.keyFailures.remaining(device.keyId)).toBe(20);
  });

  it('a parallel burst of one key\'s stale replays charges exactly 20; the rest get 429 and hold no shared or IP unit (US-52 AC4c)', async () => {
    await registered();
    expect((await appChat(signed('/api/app/v1/chat', { ...chatBody, stream: false }, { counter: 5 }), store)).status).toBe(200);
    const res = await Promise.all(Array.from({ length: 50 }, () => appChat(signed('/api/app/v1/chat', chatBody, { counter: 5 }), store)));
    const reasons = await Promise.all(res.map(async (r) => `${r.status} ${(await r.json()).reason}`));
    expect(reasons.filter((r) => r === '401 stale_counter').length).toBe(20);
    expect(reasons.filter((r) => r === '429 limit').length).toBe(30);
    expect(appLimits.keyFailures.remaining(device.keyId)).toBe(0);
    expect(appLimits.failures.remaining(ipBucket(IP))).toBe(200);
    // Only the one good turn holds a shared unit.
    expect(appLimits.ip.chat.remaining(ipBucket(IP))).toBe(199);
    expect(appLimits.machine.chat.remaining('machine')).toBe(appLimits.machine.chat.remaining('nobody') - 1);
  });
});

describe('US-52 AC1b: only failing registrations spend the IP\'s attempts', () => {
  const IP = '198.51.100.50';
  const fresh = async () => (await appChallenge(new Request(`${BASE}/api/app/v1/attest/challenge`, { method: 'POST' })).json()).challenge as string;
  const good = async () => {
    const challenge = await fresh();
    return register(new Request(`${BASE}/api/app/v1/attest/register`, {
      method: 'POST', headers: { 'fly-client-ip': IP },
      body: JSON.stringify({ keyId: device.keyId, attestation: device.attest(challenge).toString('base64'), challenge }),
    }), store);
  };
  const bad = () => register(new Request(`${BASE}/api/app/v1/attest/register`, { method: 'POST', headers: { 'fly-client-ip': IP }, body: '{}' }), store);

  it('successful registrations from one IP pass the old 10 (US-52 AC1b)', async () => {
    for (let i = 0; i < 12; i++) {
      store.rows.clear();
      expect((await good()).status).toBe(200);
    }
    expect(appLimits.register.remaining(ipBucket(IP))).toBe(10);
  });

  it('failing attempts still stop at 10, successes in between spending none (US-52 AC1b)', async () => {
    for (let i = 0; i < 3; i++) { store.rows.clear(); expect((await good()).status).toBe(200); }
    for (let i = 0; i < 10; i++) expect((await bad()).status).toBe(401);
    expect((await bad()).status).toBe(429);
    store.rows.clear();
    expect((await good()).status).toBe(429);
  });

  it('a store outage spends no registration attempt (US-52 AC1b)', async () => {
    store.fail = true;
    for (let i = 0; i < 12; i++) expect((await good()).status).toBe(503);
    expect(appLimits.register.remaining(ipBucket(IP))).toBe(10);
    expect(appLimits.registered.remaining(ipBucket(IP))).toBe(50);
  });

  it('a success past the success cap is refused and stores nothing (US-52 AC1b)', async () => {
    appLimits.registered.take(ipBucket(IP), 50);
    expect((await good()).status).toBe(429);
    expect(store.rows.size).toBe(0);
    expect(appLimits.register.remaining(ipBucket(IP))).toBe(9);
  });
});

describe('US-52 AC4f: the gate with its limit maps full of other callers', () => {
  /** Fill a map to its bound with other callers' live entries. */
  const fill = (map: { take: (key: string, n: number) => boolean }, n = MAX_TRACKED_KEYS) => { for (let i = 0; i < n; i++) map.take(`other-${i}`, 1); };
  const reg = (challenge: string, attestation: string, ip: string) => register(new Request(`${BASE}/api/app/v1/attest/register`, {
    method: 'POST', headers: { 'fly-client-ip': ip }, body: JSON.stringify({ keyId: device.keyId, attestation, challenge }),
  }), store);
  const fresh = async () => (await appChallenge(new Request(`${BASE}/api/app/v1/attest/challenge`, { method: 'POST' })).json()).challenge as string;

  it('a new IP is served though the failure map is full; an IP at its 200 stays limited while in the map', async () => {
    await registered();
    appLimits.failures.take('198.51.100.88', 200); // at its backstop
    fill(appLimits.failures, MAX_TRACKED_KEYS - 1);
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { ip: '198.51.100.88' }), store)).status).toBe(429);
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { ip: '198.51.100.77' }), store)).status).toBe(200);
  });

  it('a new IP registers though the registration map is full', async () => {
    fill(appLimits.register);
    expect((await registered()).status).toBe(200);
  });

  it('the machine cap still refuses at its number with the failure map full', async () => {
    await registered();
    fill(appLimits.failures);
    appLimits.machine.chat.take('machine', appLimits.machine.chat.remaining('machine'));
    expect((await appChat(signed('/api/app/v1/chat', chatBody, { ip: '198.51.100.66' }), store)).status).toBe(429);
    expect(mocks.getChatCompletion).not.toHaveBeenCalled();
  });

  it('at its bound the spent-challenge set forgets its oldest entry; a new challenge registers, and the same key again is 409 (US-52 AC1, AC16)', async () => {
    const spent = await fresh();
    expect((await reg(spent, 'AA==', '198.51.100.30')).status).toBe(401); // spends it
    expect((await reg(spent, device.attest(spent).toString('base64'), '198.51.100.31')).status).toBe(401); // held: refused
    fill(appLimits.challenges); // the set reaches its bound: the oldest entry, `spent`, is forgotten
    const challenge = await fresh();
    expect((await reg(challenge, device.attest(challenge).toString('base64'), '198.51.100.33')).status).toBe(200);
    const replay = await reg(spent, device.attest(spent).toString('base64'), '198.51.100.32');
    expect(replay.status).toBe(409); // the challenge passes again, and the key row answers
    expect((await replay.json()).reason).toBe('key_exists');
    expect(store.rows.size).toBe(1);
  });

  it('a forgotten challenge used again with a key not registered takes the ordinary registration path (US-52 AC1a limit, AC16)', async () => {
    const spent = await fresh();
    expect((await reg(spent, 'AA==', '198.51.100.40')).status).toBe(401); // spends it
    fill(appLimits.challenges); // at the bound: `spent`, the oldest entry, is forgotten
    const again = await reg(spent, device.attest(spent).toString('base64'), '198.51.100.41');
    expect(again.status).toBe(200); // checked and registered as any new key
    expect(store.rows.has(device.keyId)).toBe(true);
  });
});

describe('US-52 AC5: the chat turn', () => {
  it('runs the widget pipeline and streams, storing nothing', async () => {
    await registered();
    const res = await appChat(signed('/api/app/v1/chat', { ...chatBody, canApplyEdits: true, sessionToken: 'x' }), store);
    expect(res.headers.get('content-type')).toBe('application/x-ndjson');
    const out = await lines(res);
    expect(out.find((l) => l.type === 'sources')).toEqual({ type: 'sources', titles: ['ApoB explained'] });
    expect(out.find((l) => l.type === 'text')).toEqual({ type: 'text', text: 'Synthetic answer' });
    const done = out.at(-1);
    expect(done).toMatchObject({ type: 'done', success: true, content: 'Synthetic answer' });
    // The widget's history and context reached the model; no form edits for the app.
    const [, messages, canApplyEdits] = mocks.getChatCompletion.mock.calls[0];
    expect(messages).toEqual([...chatBody.history, { role: 'user', content: 'What is ApoB?' }]);
    expect(canApplyEdits).toBe(false);
    // D9: no guest session, no row, no audit.
    expect(mocks.guest).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
});

describe('US-67 AC1: the app asks for the form tools with edits: 1', () => {
  const proposal = { kind: 'field', field: 'ldlC', displayValue: 3.4, unitSystem: 'si', date: null };

  it('US-67 AC1: edits 1 gets the form tools, the profile tool, the app words and its own inputs, storing nothing', async () => {
    await registered();
    mocks.getChatCompletion.mockImplementation(async () => ({
      content: '', usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0 }, isFallback: false,
      stopReason: 'end_turn', proposedEdits: [proposal], roadmapRun: { applied: 1, rejected: 0 },
    }));
    const out = await lines(await appChat(signed('/api/app/v1/chat', { ...chatBody, edits: 1 }), store));
    expect(out.at(-1)).toMatchObject({ type: 'done', success: true, proposedEdits: [proposal] });
    const [, , canApplyEdits, , opts] = mocks.getChatCompletion.mock.calls[0];
    expect(canApplyEdits).toBe(true);
    expect(opts).toEqual({ purpose: 'CHAT', subscriptionTool: false, guestInputs: chatBody.guestInputs, profileEdits: true, app: true, compose: recordComposition }); // US-77 AC15: the record composition
    // D9: no guest session, no row, no audit, and no run_roadmap usage row (product_events).
    expect(mocks.guest).not.toHaveBeenCalled();
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.event).not.toHaveBeenCalled();
  });

  it.each([
    ['no edits', {}],
    ['edits true', { edits: true }],
    ['edits "1"', { edits: '1' }],
    ['edits 2', { edits: 2 }],
    ['the widget\'s flags', { canApplyEdits: true, canApplyProfileEdits: true }],
  ])('US-67 AC1: an app with %s gets no form tools', async (_name, flags) => {
    await registered();
    await lines(await appChat(signed('/api/app/v1/chat', { ...chatBody, ...flags }), store));
    const [, , canApplyEdits, , opts] = mocks.getChatCompletion.mock.calls[0];
    expect(canApplyEdits).toBe(false);
    expect(opts).toEqual({ purpose: 'CHAT' });
  });
});

describe('US-52 AC7: lab import', () => {
  const body = { pages: [{ type: 'text', content: 'LDL 3.1 mmol/L' }], unitSystem: 'si', ownDates: true, refusedRows: true };

  it('runs the web extraction and returns proposed values, dated ones kept', async () => {
    await registered();
    const res = await appLabImport(signed('/api/app/v1/lab-import', body), store);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.data.values.map((v: { metric: string }) => v.metric)).toEqual(['ldl', 'hba1c']);
    expect(json.data.refusedValues).toHaveLength(1);
    expect(mocks.extract).toHaveBeenCalledWith(body.pages, { purpose: 'LABS', timeoutMs: 90_000, retryRateLimit: true, oneDeadline: true, onRetry: expect.any(Function) });
  });

  // US-52 AC7c: the phone gives up after 120 s idle; the web's retry of a
  // timed-out attempt made the worst case 60 + 1 + 60 s (Brad's 18-file import).
  it('US-52 AC7c: a timed-out extraction is not retried; the phone gets a 500 with plain words well inside its limit', async () => {
    const real = await vi.importActual<typeof import('./anthropic.server')>('./anthropic.server');
    mocks.extract.mockImplementation(real.extractOrClassify);
    process.env.ANTHROPIC_API_KEY = 'test-key-dummy';
    await registered();
    const timeouts = vi.spyOn(AbortSignal, 'timeout');
    // The model never answers: each attempt runs to its own timeout in fake time.
    const fetchMock = vi.fn(async () => {
      vi.setSystemTime(Date.now() + (timeouts.mock.calls.at(-1)![0] as number));
      throw new DOMException('signal timed out', 'TimeoutError');
    });
    vi.stubGlobal('fetch', fetchMock);
    const start = Date.now();
    try {
      const res = await appLabImport(signed('/api/app/v1/lab-import', body), store);
      // A 5xx: the phone treats it as "may mend" and shows these words with Try again
      // (LabUploadSheet.swift `status >= 500`; AppAttestClient shows `error` verbatim).
      expect(res.status).toBeGreaterThanOrEqual(500);
      expect(await res.json()).toEqual({ success: false, error: 'The server took too long to read this report. Please try again.' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      // Real time runs here: the one window is the 90 s budget less the ms already spent.
      expect(timeouts).toHaveBeenCalledTimes(1);
      expect(timeouts.mock.calls[0][0]).toBeGreaterThan(89_000);
      expect(timeouts.mock.calls[0][0]).toBeLessThanOrEqual(90_000);
      expect(Date.now() - start).toBeLessThan(100_000);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });

  it('refuses an invalid body after the gate, without a model call', async () => {
    await registered();
    const res = await appLabImport(signed('/api/app/v1/lab-import', { pages: [] }), store);
    expect(res.status).toBe(400);
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it('stops at the shared per-machine file cap', async () => {
    await registered();
    machineFiles.take('machine', machineFiles.remaining('machine'));
    expect((await appLabImport(signed('/api/app/v1/lab-import', body), store)).status).toBe(429);
    expect(mocks.extract).not.toHaveBeenCalled();
  });
});

describe('US-52 AC4d: the lab upload\'s limits, all or nothing', () => {
  const body = { pages: [{ type: 'text', content: 'LDL 3.1 mmol/L' }], unitSystem: 'si', ownDates: true, refusedRows: true };
  const IP = ipBucket('203.0.113.9');
  const counts = () => ({
    keyUses: store.rows.get(device.keyId)!.uses.lab,
    ip: appLimits.ip.lab.remaining(IP),
    machine: appLimits.machine.lab.remaining('machine'),
    files: machineFiles.remaining('machine'),
    failures: appLimits.failures.remaining(IP),
    keyFailures: appLimits.keyFailures.remaining(device.keyId),
  });

  it('a file-cap refusal leaves every other counter where it was; the counter still advances (US-52 AC4d)', async () => {
    await registered();
    machineFiles.take('machine', machineFiles.remaining('machine'));
    const before = counts();
    const res = await appLabImport(signed('/api/app/v1/lab-import', body, { counter: 5 }), store);
    expect(res.status).toBe(429);
    expect((await res.json()).reason).toBe('limit');
    expect(counts()).toEqual(before);
    expect(store.rows.get(device.keyId)!.count).toBe(5);
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it('a success charges each counter exactly once (US-52 AC4d)', async () => {
    await registered();
    const before = counts();
    expect((await appLabImport(signed('/api/app/v1/lab-import', body), store)).status).toBe(200);
    expect(counts()).toEqual({
      ...before,
      keyUses: before.keyUses + 1, ip: before.ip - 1, machine: before.machine - 1, files: before.files - 1,
    });
    expect(mocks.extract).toHaveBeenCalledTimes(1);
  });

  it('a request the key refuses spends no file unit (US-52 AC4d)', async () => {
    await registered();
    store.rows.get(device.keyId)!.uses.lab = 30;
    const before = counts();
    expect((await appLabImport(signed('/api/app/v1/lab-import', body), store)).status).toBe(429);
    expect(counts()).toEqual(before);
  });

  it('a store outage and a stale counter hand the file unit back (US-52 AC4d)', async () => {
    await registered();
    const files = machineFiles.remaining('machine');
    const use = store.use;
    store.use = async () => { throw new Error('down'); };
    expect((await appLabImport(signed('/api/app/v1/lab-import', body, { counter: 5 }), store)).status).toBe(503);
    expect(machineFiles.remaining('machine')).toBe(files);
    store.use = use;
    store.rows.get(device.keyId)!.count = 9;
    const stale = await appLabImport(signed('/api/app/v1/lab-import', body, { counter: 9 }), store);
    expect((await stale.json()).reason).toBe('stale_counter');
    expect(machineFiles.remaining('machine')).toBe(files);
    expect(mocks.extract).not.toHaveBeenCalled();
  });

  it('a chat success spends no file unit (US-52 AC4d)', async () => {
    await registered();
    const files = machineFiles.remaining('machine');
    expect((await appChat(signed('/api/app/v1/chat', { ...chatBody, stream: false }), store)).status).toBe(200);
    expect(machineFiles.remaining('machine')).toBe(files);
  });
});

it('the test key is a real P-256 key', () => {
  expect(crypto.createPublicKey(device.privateKey).asymmetricKeyDetails?.namedCurve).toBe('prime256v1');
});
