import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// US-25 AC16c: the iPhone erase's reminders cancel. The chat route's App Attest
// gate with a fake Apple CA, then the web's own `cancelByToken`, mocked: what
// the phone sends reaches it as a bare tombstone, and the answer is a count.

const mocks = vi.hoisted(() => ({ cancel: vi.fn(), rootPem: '' }));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: null, createUserClient: vi.fn() }));
vi.mock('./reminder-v2.server', () => ({ cancelByToken: mocks.cancel }));
vi.mock('./app-attest.server', async (original) => {
  const real = await original<typeof import('./app-attest.server')>();
  return { ...real, attestConfig: (env?: NodeJS.ProcessEnv) => { const c = real.attestConfig(env); return c && { ...c, rootPem: mocks.rootPem }; } };
});

import { appReminderCancel, MAX_CANCEL_TOKENS } from './app-reminder-cancel.server';
import { appChat } from './app-routes.server';
import { appLimits, type KeyStore, type UseOutcome } from './app-gate.server';
import { fakeDevice } from './app-attest.test-helpers';
import { requestClientData } from './app-attest.server';

const APP_ID = 'TEAM123456.com.drstanfield.healthroadmap';
const device = fakeDevice(APP_ID);
mocks.rootPem = device.rootPem;
const BASE = 'https://health-tool-edu.fly.dev';
const PATH = '/api/app/v1/reminders-cancel';
const PUBLIC_KEY = crypto.createPublicKey(device.privateKey).export({ type: 'spki', format: 'pem' }).toString();
const saved = { ...process.env };

let counter = 0;
let uses: string[] = [];
let store: KeyStore;

/** The registered key, with the SQL function's counter rule. */
function keyStore(): KeyStore {
  let count = 0;
  return {
    async get(keyId) { return keyId === device.keyId ? { publicKey: PUBLIC_KEY, environment: 'production' } : null; },
    async insert() { return 'ok'; },
    async use(_keyId, c, kind, cap): Promise<UseOutcome> {
      if (c <= count) return 'stale';
      count = c;
      uses.push(kind);
      return cap > 0 ? 'ok' : 'limit';
    },
  };
}

function signed(body: unknown, o: { path?: string; assertion?: string | null } = {}) {
  const raw = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const path = o.path ?? PATH;
  const assertion = o.assertion === undefined ? device.assert(requestClientData('POST', path, raw), ++counter, APP_ID) : o.assertion;
  const headers: Record<string, string> = { 'x-app-attest-key': device.keyId, 'fly-client-ip': '203.0.113.9' };
  if (assertion !== null) headers['x-app-attest-assertion'] = assertion;
  return new Request(`${BASE}${path}`, { method: 'POST', headers, body: raw });
}

let logs: string[];
beforeEach(() => {
  Object.assign(process.env, { APP_ATTEST_TEAM_ID: 'TEAM123456', SHOPIFY_API_SECRET: 'test-secret' });
  delete process.env.APP_ATTEST_DEV_BYPASS;
  delete process.env.CHAT_SURFACE;
  for (const c of [appLimits.failures, appLimits.keyFailures, appLimits.ip.chat, appLimits.machine.chat, appLimits.dev.chat]) c.reset();
  mocks.cancel.mockReset().mockResolvedValue(undefined);
  store = keyStore();
  uses = [];
  logs = [];
  const keep = (...args: unknown[]) => { logs.push(args.map(String).join(' ')); };
  vi.spyOn(console, 'log').mockImplementation(keep);
  vi.spyOn(console, 'error').mockImplementation(keep);
  vi.spyOn(console, 'warn').mockImplementation(keep);
});

afterEach(() => {
  process.env = { ...saved };
  vi.restoreAllMocks();
});

describe('US-25 AC16c: the iPhone erase cancels its reminders through App Attest', () => {
  it('empties each token\'s schedule, row kept, and answers a count only', async () => {
    const res = await appReminderCancel(signed({ tokens: ['test-token-good', 'test-token-other'] }), store);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ success: true, count: 2 });
    expect(mocks.cancel.mock.calls).toEqual([['test-token-good', null], ['test-token-other', null]]);
    expect(text).not.toContain('test-token');
    expect(logs.join('\n')).not.toContain('test-token');
    expect(uses).toEqual(['chat']);
  });

  it('answers a token the store has and one it does not alike', async () => {
    // A fake store that tells them apart: only a known token's row has a schedule to empty.
    const rows = new Map([['test-token-good', ['colonoscopy']]]);
    mocks.cancel.mockImplementation(async (token: string) => { if (rows.has(token)) rows.set(token, []); });
    const known = await appReminderCancel(signed({ tokens: ['test-token-good'] }), store);
    const unknown = await appReminderCancel(signed({ tokens: ['test-token-none'] }), store);
    expect(rows.get('test-token-good')).toEqual([]);
    expect(rows.has('test-token-none')).toBe(false);
    expect([known.status, unknown.status]).toEqual([200, 200]);
    expect(await unknown.json()).toEqual(await known.json());
  });

  it('sends a repeated token once', async () => {
    const res = await appReminderCancel(signed({ tokens: ['test-token-good', 'test-token-good'] }), store);
    expect(await res.json()).toEqual({ success: true, count: 1 });
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
  });

  it('refuses a request with no assertion as the chat route does', async () => {
    const mine = await appReminderCancel(signed({ tokens: ['test-token-good'] }, { assertion: null }), store);
    const chat = await appChat(signed({ message: 'hi' }, { path: '/api/app/v1/chat', assertion: null }), store);
    expect(mine.status).toBe(401);
    expect(await mine.json()).toEqual(await chat.json());
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it('refuses a bad assertion, and one signed for another path', async () => {
    const bad = await appReminderCancel(signed({ tokens: ['test-token-good'] }, { assertion: 'AAAA' }), store);
    expect(bad.status).toBe(401);
    const raw = Buffer.from(JSON.stringify({ tokens: ['test-token-good'] }));
    const elsewhere = device.assert(requestClientData('POST', '/api/app/v1/chat', raw), ++counter, APP_ID);
    const wrong = await appReminderCancel(signed({ tokens: ['test-token-good'] }, { assertion: elsewhere }), store);
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).reason).toBe('bad_signature');
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it.each([
    ['too many tokens', { tokens: Array.from({ length: MAX_CANCEL_TOKENS + 1 }, (_, i) => `test-token-${i}`) }],
    ['no tokens', { tokens: [] }],
    ['an empty token', { tokens: [''] }],
    ['an over-long token', { tokens: ['a'.repeat(257)] }],
    ['a token that is not text', { tokens: [7] }],
    ['an extra field', { tokens: ['test-token-good'], email: 'someone@example.com' }],
    ['not JSON', 'tokens'],
  ])('refuses %s and cancels nothing', async (_name, body) => {
    const res = await appReminderCancel(signed(body), store);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'Invalid request' });
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it('a store failure is a 503 that says nothing of the token', async () => {
    mocks.cancel.mockRejectedValue(new Error('reminder_optin_v2 tombstone failed: test-token-good'));
    const res = await appReminderCancel(signed({ tokens: ['test-token-good'] }), store);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('test-token');
    expect(logs.join('\n')).not.toContain('test-token');
  });

  it('one token that fails, or is slow, does not keep the others on', async () => {
    let endSlow!: (e: Error) => void;
    const done: string[] = [];
    mocks.cancel.mockImplementation((token: string) => token === 'test-token-slow'
      ? new Promise<void>((_, reject) => { endSlow = reject; })
      : Promise.resolve().then(() => { done.push(token); }));
    const pending = appReminderCancel(signed({ tokens: ['test-token-slow', 'test-token-good', 'test-token-other'] }), store);
    await vi.waitFor(() => expect(done).toEqual(['test-token-good', 'test-token-other'])); // while the first still waits
    endSlow(new Error('reminder_optin_v2 tombstone failed: test-token-slow'));
    const res = await pending;
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('test-token');
    expect(logs.join('\n')).not.toContain('test-token');
  });

  it('is off on the brand surface', async () => {
    process.env.CHAT_SURFACE = 'brand';
    const res = await appReminderCancel(signed({ tokens: ['test-token-good'] }), store);
    expect(res.status).toBe(503);
    expect(mocks.cancel).not.toHaveBeenCalled();
  });
});
