// US-32 AC72. The mock models committed decisions. Exercise locks in the scratch SQL script.
import crypto from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { action } from './mcp.$';
import { mcpEndpoint } from '../lib/mcp.server';
import { hash, packSealed, unpackSealed } from '../lib/mcp-seal.server';
import { connectionKey, resetMcpMemory, spendWrites, WRITES_PER_HOUR, type AccessPayload, type RefreshPayload } from '../lib/mcp-grants.server';
import { MemoryAdapter, MemoryCloud } from '../../packages/health-core/src/memory-adapter';
import { MCP_TOOLS } from '../../packages/health-core/src/mcp-tool-catalogue';

const store = vi.hoisted(() => ({
  events: vi.fn(), rpc: vi.fn(), lookup: vi.fn(), down: '', state: null as null | import('../lib/single-use-claims.test-helpers').ClaimsState,
}));
vi.mock('../lib/product-events.server', async actual => ({ ...await actual<object>(), recordServerEvent: store.events }));
vi.mock('../lib/supabase-client.server', async actual => {
  const { claimsAdmin, newClaimsState } = await import('../lib/single-use-claims.test-helpers');
  const state = store.state = newClaimsState();
  const admin = claimsAdmin(state);
  return { ...await actual<object>(), supabaseAdmin: {
    from: (table: string) => ({
      ...admin.from(table) as object,
      select: () => ({ eq: (_: string, key: string) => ({ abortSignal: () => {
        store.lookup(key);
        if (store.down) throw Error('offline');
        return { data: state.rows.has(key) ? [{ key }] : [], error: null };
      } }) }),
    }),
    rpc: (name: string, params: { p_ended: string; p_current: string; p_next: string; p_exp: number; p_end: boolean }) => ({ abortSignal(signal: AbortSignal) {
      store.rpc(name, params, signal);
      const { p_ended, p_current, p_next, p_exp } = params;
      const now = Date.now();
      const answer = (data: string) => ({ data, error: null });
      if (store.down === 'expired') return answer('expired');
      if (store.down === 'timeout') {
        signal.throwIfAborted();
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      }
      if (store.down === 'error') return { data: 'allow', error: {} };
      if (store.down === 'unknown') return answer('unknown');
      if (Number(p_exp) * 1000 <= now) return answer('expired');
      if (state.rows.has(p_ended)) return answer('ended');
      if (!state.rows.has(p_current)) state.rows.set(p_current, { kind: 'mcp-refresh', createdAt: now });
      if (store.down === 'lost') throw Error('lost');
      const next = state.rows.get(p_next);
      if (!next || now - next.createdAt <= 30_000) return answer('allow');
      if (!params.p_end) return answer('late');
      state.rows.set(p_ended, { kind: 'mcp-refresh-ended', createdAt: now });
      return answer('replay');
    } }),
  } };
});
import { resetClaimsState } from '../lib/single-use-claims.test-helpers';

const clientId = 'client';
const redirect = 'https://claude.ai/api/mcp/auth_callback';
const verifier = 'word'.repeat(16);
const origin = 'https://mcp.example.test';
const start = Date.parse('2026-12-17T12:00:00Z');
const exp = start / 1000 + 90 * 86400;
const grant = { clientId, provider: 'dropbox', rt: 'test-refresh' } as const;
const jti = '11111111-1111-4111-8111-111111111111';
let cloud: MemoryCloud;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(start);
  vi.stubEnv('MCP_REFRESH_ROTATION', 'on');
  vi.stubEnv('MCP_ISSUER', origin);
  vi.stubEnv('MCP_SEAL_KEYS', Buffer.alloc(32, 3).toString('base64'));
  vi.stubEnv('MCP_CLIENT_HMAC_KEY', Buffer.alloc(32, 4).toString('base64'));
  vi.stubEnv('DROPBOX_APP_KEY', 'app-key');
  vi.stubEnv('DROPBOX_APP_SECRET', 'app-secret');
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ access_token: 'test-access', expires_in: 14400 })));
  vi.clearAllMocks();
  store.down = '';
  cloud = new MemoryCloud();
  resetClaimsState(store.state!);
  resetMcpMemory();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function token(fields: Record<string, string>) {
  const request = new Request(origin + '/mcp/token', { method: 'POST', body: new URLSearchParams({ client_id: clientId, ...fields }) });
  return action({ request, params: { '*': 'token' }, context: {} } as never) as Promise<Response>;
}
type Pair = { access_token: string; refresh_token: string };
async function pair(response: Promise<Response>): Promise<Pair> {
  const res = await response;
  expect(res.status).toBe(200);
  return res.json();
}
function connect(id = jti) {
  const code = packSealed('code', clientId, { ...grant, redirectUri: redirect, codeChallenge: hash(verifier), jti: id, exp: start / 1000 + 60 });
  return pair(token({ grant_type: 'authorization_code', code, redirect_uri: redirect, code_verifier: verifier }));
}
const renew = (p: Pair) => token({ grant_type: 'refresh_token', refresh_token: p.refresh_token });
const advance = (p: Pair) => pair(renew(p));
const open = (p: Pair) => unpackSealed<RefreshPayload>('refresh', p.refresh_token)!;
const access = (p: Pair) => unpackSealed<AccessPayload>('access', p.access_token)!;
const tick = (ms: number) => vi.setSystemTime(Date.now() + ms);
function call(p: Pair, name: string, args: unknown = {}, method = 'tools/call') {
  return mcpEndpoint(new Request(origin + '/mcp', {
    method: 'POST', headers: { Authorization: 'Bearer ' + p.access_token },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { name, arguments: args } }),
  }), undefined, { makeAdapter: () => new MemoryAdapter(cloud) });
}
const event = (reason: string, detail?: string) => expect(store.events).toHaveBeenCalledWith('mcp_connect_failed', expect.objectContaining(detail ? { reason, detail } : { reason }));
async function late() {
  const one = await connect();
  const two = await advance(one);
  const three = await advance(two);
  tick(30_001);
  return { one, two, three };
}

it('issues generation one and preserves the original ninety-day expiry', async () => {
  const one = await connect();
  expect(open(one)).toEqual({ ...grant, exp, chain: jti, generation: 1 });
  expect(access(one)).toEqual({ ...grant, exp: start / 1000 + 3600, chain: jti });
  vi.stubEnv('MCP_REFRESH_ROTATION', undefined);
  tick(90 * 86400000 - 1000);
  const two = await advance(one);
  expect(open(two)).toEqual({ ...grant, exp, chain: jti, generation: 2 });
  expect(access(two).chain).toBe(jti);
  expect(store.rpc).toHaveBeenCalledWith('mcp_rotate_refresh', {
    p_current: expect.stringMatching(/^[a-f0-9]{64}$/), p_next: expect.stringMatching(/^[a-f0-9]{64}$/),
    p_ended: expect.stringMatching(/^[a-f0-9]{64}$/), p_exp: exp, p_end: false,
  }, expect.any(AbortSignal));
  tick(1000);
  expect((await renew(two)).status).toBe(400);
  expect(store.rpc).toHaveBeenCalledTimes(1);
});

it('two machines redeeming the same token receive equivalent successors', async () => {
  const one = await connect();
  const [a, b] = await Promise.all([advance(one), advance(one)]);
  expect(a.refresh_token).not.toBe(b.refresh_token);
  expect(open(a)).toEqual(open(b));
  expect(open(a).generation).toBe(2);
  expect(store.rpc.mock.calls[0][1]).toEqual(store.rpc.mock.calls[1][1]);
});

it('a lost response can be retried days later before successor use', async () => {
  const one = await connect();
  const two = await advance(one);
  resetMcpMemory();
  tick(7 * 86400000);
  expect(open(await advance(one))).toEqual(open(two));
});

it('successor use starts thirty seconds of grace that retries cannot extend', async () => {
  const one = await connect();
  const two = await advance(one);
  tick(60000);
  await advance(two);
  tick(29000);
  await advance(two);
  expect(open(await advance(one))).toEqual(open(two));
  tick(1000);
  await advance(one);
  tick(1);
  expect((await renew(one)).status).toBe(400);
  event('token-replayed');
});

it('off records first uses and counts late retries without ending an existing chain', async () => {
  const one = await connect();
  vi.stubEnv('MCP_REFRESH_ROTATION', 'off');
  const two = await advance(one);
  const three = await advance(two);
  tick(30_001);
  expect(open(await advance(one))).toEqual(open(two));
  event('token-replayed', 'late-allowed');
  expect(open(await advance(three)).generation).toBe(4);
  vi.stubEnv('MCP_REFRESH_ROTATION', 'on');
  expect((await renew(one)).status).toBe(400);
});

it('late replay ends every generation and stays ended even with rotation off', async () => {
  const { one, two, three } = await late();
  expect((await renew(one)).status).toBe(400);
  event('token-replayed');
  vi.stubEnv('MCP_REFRESH_ROTATION', 'off');
  for (const p of [one, two, three]) {
    expect(await (await renew(p)).json()).toEqual({ error: 'invalid_grant', error_description: 'Please reconnect' });
    const res = await call(p, 'add_measurement');
    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toContain('oauth-protected-resource');
  }
  event('token-dead-refresh', 'ended');
  for (const name of ['update_profile', 'correct_value', 'add_lab_values', 'file_results', 'import_documents']) {
    expect((await call(three, name, { confirm: 'word', commit: {} })).status).toBe(401);
  }
  expect(fetch).not.toHaveBeenCalled();
  store.lookup.mockClear();
  for (const name of ['read_record', 'get_plan', 'report_feedback', 'update_profile', 'import_documents']) {
    expect((await call(three, name)).status).toBe(200);
  }
  expect(store.lookup).not.toHaveBeenCalled();
});

it('a concurrent current refresh cannot revive an ended chain', async () => {
  const { one, three } = await late();
  const [old, current] = await Promise.all([renew(one), renew(three)]);
  expect([old.status, current.status]).toEqual([400, 400]);
  expect((await renew(three)).status).toBe(400);
});

it('another grant survives replay even for the same client', async () => {
  const other = await connect('22222222-2222-4222-8222-222222222222');
  const { one } = await late();
  expect((await renew(one)).status).toBe(400);
  expect(open(await advance(other)).generation).toBe(2);
});

it('legacy refreshes converge on one chain and cannot restart it', async () => {
  vi.stubEnv('MCP_REFRESH_ROTATION', 'off');
  const old = await connect();
  const copy = await advance(old);
  vi.stubEnv('MCP_REFRESH_ROTATION', 'on');
  const first = await advance(old);
  vi.stubEnv('MCP_SEAL_KEYS', Buffer.alloc(32, 5).toString('base64') + ',' + process.env.MCP_SEAL_KEYS);
  expect(open(await advance(copy))).toEqual(open(first));
  expect(open(first).generation).toBe(1);
  await advance(first);
  tick(30001);
  expect((await renew(copy)).status).toBe(400);
  expect((await renew(old)).status).toBe(400);
  expect((await renew(first)).status).toBe(400);
});

it('an unavailable store issues nothing and records the distinct refusal', async () => {
  const one = await connect();
  for (store.down of ['error', 'unknown']) {
    const res = await renew(one);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'temporarily_unavailable', error_description: 'Please retry shortly' });
    event('token-claim-unavailable');
  }
  const response = await call(one, 'add_measurement');
  expect((await response.json()).result.isError).toBe(true);
  expect(store.events).toHaveBeenCalledWith('mcp_tool_call', expect.objectContaining({ reason: 'other' }));
  expect(fetch).not.toHaveBeenCalled();
});

it('a committed refresh survives a lost database response', async () => {
  const one = await connect();
  store.down = 'lost';
  expect((await renew(one)).status).toBe(503);
  store.down = '';
  expect(open(await advance(one)).generation).toBe(2);
  expect(store.state!.rows.size).toBe(2);
});

it('tampering, wrong client, wrong audience and dead reviewer fail before claiming', async () => {
  const one = await connect();
  expect((await renew({ ...one, refresh_token: one.refresh_token + '.bad' })).status).toBe(400);
  expect((await token({ grant_type: 'refresh_token', client_id: 'other', refresh_token: one.refresh_token })).status).toBe(400);
  const dead = packSealed('refresh', clientId, { ...open(one), rt: '', rv: 'gone' });
  expect((await renew({ ...one, refresh_token: dead })).status).toBe(400);
  event('reviewer-generation');
  vi.stubEnv('MCP_ISSUER', origin + '/other');
  expect((await renew(one)).status).toBe(400);
  expect(store.rpc).not.toHaveBeenCalled();
});

it('rotation preserves quotas, provider identity, discovery and token response fields', async () => {
  const one = await connect();
  expect(spendWrites(connectionKey(access(one)), WRITES_PER_HOUR)).toBe(true);
  const two = await advance(one);
  expect(spendWrites(connectionKey(access(two)), 1)).toBe(false);
  expect(access(two)).toMatchObject(grant);
  expect(two).toEqual({ access_token: expect.any(String), refresh_token: expect.any(String), token_type: 'Bearer', expires_in: 3600, scope: 'health.read health.append' });
  const listed = await (await call(two, '', {}, 'tools/list')).json();
  expect(listed.result.tools.map((t: { name: string }) => t.name)).toEqual(MCP_TOOLS.map(t => t.name));
  expect(store.lookup).not.toHaveBeenCalled();
});

// Reuse the actual nonce only in this test to compare complete legacy wire bytes.
function legacyWire(type: 'access' | 'refresh', actual: string, expiry: number) {
  const nonce = Buffer.from(actual.split('.').at(-1)!, 'base64url').subarray(0, 12);
  const random = vi.spyOn(crypto, 'randomBytes').mockImplementationOnce(() => nonce);
  try {
    return packSealed(type, clientId, { ...grant, exp: expiry });
  } finally {
    random.mockRestore();
  }
}

it.each([undefined, 'ON', 'on '])('keeps legacy response bytes and skips the store with %s', async value => {
  vi.stubEnv('MCP_REFRESH_ROTATION', value);
  const one = await connect();
  for (const p of [one, await advance(one)]) {
    expect(JSON.stringify(p)).toBe(JSON.stringify({
      access_token: legacyWire('access', p.access_token, start / 1000 + 3600),
      refresh_token: legacyWire('refresh', p.refresh_token, exp),
      token_type: 'Bearer', expires_in: 3600, scope: 'health.read health.append',
    }));
  }
  await call(one, 'add_measurement');
  expect(store.lookup).not.toHaveBeenCalled();
  expect(store.rpc).not.toHaveBeenCalled();
});

it('rejects incomplete or malformed sealed fields before use', async () => {
  const one = await connect();
  for (const fields of [{ chain: undefined }, { chain: '' }, { chain: null }, { chain: 'bad' },
    ...[undefined, null, -1, 0, 1.5, '1', Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1].map(generation => ({ generation }))]) {
    const refresh_token = packSealed('refresh', clientId, { ...open(one), ...fields });
    expect((await renew({ ...one, refresh_token })).status).toBe(400);
  }
  event('token-dead-refresh', 'unseal-failed');
  const access_token = packSealed('access', clientId, { ...access(one), chain: null });
  expect((await call({ ...one, access_token }, 'read_record')).status).toBe(401);
  expect(store.rpc).not.toHaveBeenCalled();
});

it('admits a live write and lets the access hour finish after refresh expiry', async () => {
  const one = await connect();
  tick(90 * 86400000 - 1000);
  const last = await advance(one);
  tick(1000);
  const res = await call(last, 'add_measurement', { metricType: 'ldl', value: 3, recordedAt: new Date().toISOString().slice(0, 10) });
  expect((await res.json()).result.structuredContent).toBeDefined();
  expect(store.lookup).toHaveBeenCalledTimes(1);
});

it('sweeps both refresh kinds hourly and keeps the 91-day boundary', async () => {
  tick(100 * 86400000);
  const old = packSealed('refresh', clientId, { ...grant, exp: Date.now() / 1000 + 86400 });
  const p = { refresh_token: old, access_token: '' };
  const state = store.state!;
  for (const kind of ['mcp-refresh', 'mcp-refresh-ended']) {
    const createdAt = Date.now() - 91 * 86400000;
    state.rows.set(kind, { kind, createdAt });
    state.rows.set(kind + '-old', { kind, createdAt: createdAt - 1 });
  }
  await advance(p);
  await advance(p);
  expect(state.deleteFilters).toHaveLength(2);
  for (const kind of ['mcp-refresh', 'mcp-refresh-ended']) {
    expect(state.rows.has(kind)).toBe(true);
    expect(state.rows.has(kind + '-old')).toBe(false);
  }
  tick(3600000);
  await advance(p);
  expect(state.deleteFilters).toHaveLength(4);
});

it('uses the five-second deadline and treats database expiry as a dead grant', async () => {
  const one = await connect();
  store.down = 'timeout';
  const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(AbortSignal.abort());
  try {
    expect((await renew(one)).status).toBe(503);
    expect(timer).toHaveBeenCalledWith(5000);
    event('token-claim-unavailable');
  } finally {
    timer.mockRestore();
  }
  store.down = 'expired';
  expect((await renew(one)).status).toBe(400);
  event('token-dead-refresh', 'expired');
});
