import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fixture, leaf, signer } from './android.test-helpers';
import { challengeValid, newChallenge } from './app-attest.server';
import { androidLimits as limits } from './android-routes.server';
import { appLimits } from './app-gate.server';
import type { IpKey } from './ip-key.server';
import { MAX_TRACKED_KEYS, webChatTurns } from './rate-limiter';
import { ipBucket } from './ip-key.server';
import * as issue from '../routes/api.android.v1.attest.challenge';
import * as register from '../routes/api.android.v1.attest.register';
import * as chat from '../routes/api.android.v1.chat';

const mock = vi.hoisted(() => ({
  roots: [] as string[], classify: vi.fn(), ai: vi.fn(), docs: vi.fn(), from: vi.fn(), rpc: vi.fn(), insert: vi.fn(), read: vi.fn(),
  download: vi.fn(), log: vi.fn(),
}));
vi.mock('./android-roots.server', () => ({ androidRoots: mock.roots }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: mock }));
vi.mock('./chat-system-prompt.server', () => ({ chatDocs: mock.docs }));
vi.mock('../shopify.server', () => ({ authenticate: {} }));
vi.mock('./chat.server', async () => (await import('./chat-server.test-helpers')).chatServerStub(
  { MAX_MESSAGE_LENGTH: 1000 }, { getChatCompletion: mock.ai }));
vi.mock('./chat-router-stage.server', () => ({
  classifyTurn: mock.classify,
  routeTurn: async () => ({ routerResult: null, matched: null, routerDoneAt: Date.now() }),
}));
vi.mock('./android-status.server', async original => {
  const { statusCache } = await original<typeof import('./android-status.server')>();
  return { statusCache, androidStatus: () => cache() };
});
import { statusCache } from './android-status.server';
let cache: ReturnType<typeof statusCache>;
let row: { key_id: string; public_key: string } | undefined;
let last: number, used: number, day: number;
const now = Date.UTC(2027, 0, 1, 23, 59);
const base = 'https://example.invalid/api/android/v1/';
const post = (path: string, body = '{}', headers = {}) => new Request(base + path, { method: 'POST', headers, body });
const status = (entries: object = { ff: { status: 'REVOKED' } }) => Response.json({ entries });
let expectedCalls: number;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(now);
  vi.stubEnv('ANDROID_APP_ENABLED', 'on');
  vi.stubEnv('ANDROID_SIGNER_SHA256', signer.toString('hex'));
  vi.stubEnv('SHOPIFY_API_SECRET', 'unit-test');
  vi.stubEnv('CHAT_SURFACE', 'doctor');
  vi.stubEnv('CHAT_ENABLED', 'true');
  vi.stubGlobal('fetch', mock.download);
  vi.spyOn(console, 'log').mockImplementation(mock.log);
  mock.docs.mockReturnValue({ kind: 'ready' });
  mock.download.mockImplementation(async () => status());
  mock.classify.mockResolvedValue({ turn: { current: 'invented', recent: [] }, classifier: { classification: 'ROUTE' } });
  mock.ai.mockResolvedValue({ content: 'answer', usage: {}, isFallback: false });
  mock.from.mockImplementation(table => {
    expect(table).toBe('android_attest_keys');
    return { insert: mock.insert, select: () => ({ eq: (_: string, id: string) => ({ maybeSingle: () => mock.read(id) }) }) };
  });
  mock.read.mockImplementation(async id => ({ data: row?.key_id === id ? row : null }));
  mock.insert.mockImplementation(async key => {
    if (row) return { error: { code: '23505' } };
    row = key;
    return {};
  });
  mock.rpc.mockImplementation(async (name, args) => {
    expect(name).toBe('android_attest_use');
    expect(args.p_key_id).toBe(row?.key_id);
    if (args.p_count <= last) return { data: 'stale' };
    last = args.p_count;
    const today = new Date().getUTCDate();
    if (day !== today) { day = today; used = 0; }
    return { data: used < args.p_cap ? (++used, 'ok') : 'limit' };
  });
  expectedCalls = last = used = day = 0;
  row = undefined;
  cache = statusCache();
  mock.roots.length = 0;
  mock.roots.push('test');
  Object.values(limits).forEach(q => q.reset());
});
afterEach(() => {
  try {
    expect(mock.ai).toHaveBeenCalledTimes(expectedCalls);
    expect(mock.classify).toHaveBeenCalledTimes(expectedCalls);
    // A turn that reached the shared chat handler logs its timing: numbers and fixed codes only.
    const gate = mock.log.mock.calls.filter(([line]) => !String(line).startsWith('{"evt":"chat_timing"'));
    for (const call of gate) expect(call).toEqual([expect.stringMatching(/^[a-z]+$/)]);
  } finally {
    vi.restoreAllMocks();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  }
});

async function token() {
  const response = await issue.action({ request: post('attest/challenge') });
  expect(response.status).toBe(200);
  return (await response.json()).challenge as string;
}
function submit(challenge: string, x5c?: string[]) {
  return register.action({ request: post('attest/register', JSON.stringify({ challenge, x5c })) });
}
async function enroll(challenge = '', debug = false) {
  challenge ||= await token();
  const proof = fixture({ challenge: Buffer.from(challenge, 'base64url'), digests: debug ? [Buffer.alloc(32)] : undefined });
  mock.roots.push(...proof.roots);
  return submit(challenge, proof.chain);
}
async function ready() {
  const res = await enroll();
  expect(res.status).toBe(200);
  expect((await res.json()).keyId).toBe(row?.key_id);
  expect(Object.keys(row!).sort()).toEqual(['key_id', 'public_key']);
}
const body = '{"message":"invented"}';
function signed(n: string | number, change: Record<string,string> = {}) {
  const digest = createHash('sha256').update(body).digest('hex');
  const message = ['android', 'POST', '/api/android/v1/chat', n, digest].join('\n');
  return post('chat', body, {
    'x-android-key': row!.key_id, 'x-android-counter': String(n),
    'x-android-signature': sign('sha256', Buffer.from(change.message ?? message), leaf.privateKey).toString('base64'),
  });
}
async function turn(request: Request, code: number) {
  const res = await chat.action({ request });
  expect(res.status).toBe(code);
  if (code === 200) expectedCalls++;
  return (await res.json()).reason;
}

it.each(['unset', 'true', '1', 'ON', 'brand', 'roots', 'signer', 'malformed', 'secret'])('US-84 off before work for %s', async mode => {
  if (mode === 'roots') mock.roots.length = 0;
  else if (mode === 'brand') vi.stubEnv('CHAT_SURFACE', 'brand');
  else if (mode === 'secret') vi.stubEnv('SHOPIFY_API_SECRET', undefined);
  else if (mode === 'signer' || mode === 'malformed') vi.stubEnv('ANDROID_SIGNER_SHA256', mode === 'signer' ? undefined : '00');
  else vi.stubEnv('ANDROID_APP_ENABLED', mode === 'unset' ? undefined : mode);
  for (const route of [issue, register, chat]) {
    const request = post('test');
    expect((await route.action({ request })).status).toBe(503);
    expect(request.bodyUsed).toBe(false);
    expect((await route.loader({ request: new Request(base) })).status).toBe(503);
  }
  for (const spy of [mock.docs, mock.download, mock.from, mock.rpc]) expect(spy).not.toHaveBeenCalled();
});

it('rejects cross-platform, noncanonical, expired and spent challenges', async () => {
  const c = await token();
  expect(challengeValid(c)).toBe(false);
  for (const bad of [newChallenge(), '', c + '=', c.slice(1), (c[0] === 'A' ? 'B' : 'A') + c.slice(1)]) {
    expect((await submit(bad)).status).toBe(401);
  }
  expect((await submit(c)).status).toBe(400);
  expect((await enroll(c)).status).toBe(401);
  const expired = await token();
  vi.setSystemTime(now + 300001);
  expect((await enroll(expired)).status).toBe(401);
  expect(mock.download).not.toHaveBeenCalled();
});

it('admits a challenge once under contention and refuses at capacity without eviction', async () => {
  const c = await token();
  const responses = await Promise.all([enroll(c), enroll(c)]);
  expect(responses.map(r => r.status).sort()).toEqual([200,401]);
  expect(mock.insert).toHaveBeenCalledOnce();
  for (let i = 1; i < MAX_TRACKED_KEYS; i++) limits.spent.take(String(i));
  expect((await enroll()).status).toBe(401);
  expect((await enroll(c)).status).toBe(401);
  expect(mock.insert).toHaveBeenCalledOnce();
});

it.each(['production', undefined, 'test'])('no dev bypass in %s', async env => {
  vi.stubEnv('NODE_ENV', env);
  vi.stubEnv('APP_ATTEST_DEV_BYPASS', '1');
  const c = await token();
  expect((await enroll(c, true)).status).toBe(401);
  expect((await enroll(c)).status).toBe(401);
  await turn(post('chat', body, { 'x-app-attest-dev': 'dev' }), 401);
  expect(mock.insert).not.toHaveBeenCalled();
});

it.each(['REVOKED','SUSPENDED','other'])('blocks every listed status %s', async value => {
  mock.download.mockResolvedValueOnce(status({ '00:AC': { status: value } }));
  expect((await enroll()).status).toBe(401);
  expect(mock.insert).not.toHaveBeenCalled();
});

it.each(['network', 'timeout', 'http', 'syntax', 'shape', 'empty', 'old'])('registration fails closed on %s', async kind => {
  mock.download.mockImplementationOnce(async (_url, options) => {
    if (kind === 'network') throw Error();
    if (kind === 'timeout') return new Promise((_, reject) => options.signal.addEventListener('abort', reject));
    if (kind === 'http') return Response.json({ entries: { ff: { status: 'REVOKED' } } }, { status: 201 });
    if (kind === 'syntax') return new Response('{');
    if (kind === 'shape') return status({ aa: {} });
    if (kind === 'empty') return status({});
    const res = status();
    res.headers.set('age', String(2 * 86400));
    return res;
  });
  expect((await enroll()).status).toBe(503);
  expect((await enroll()).status).toBe(503);
  expect(mock.insert).not.toHaveBeenCalled();
  expect(mock.download.mock.calls[0][0]).toBe('https://android.googleapis.com/attestation/status');
  if (kind === 'timeout') expect(mock.download.mock.calls[0][1].signal?.aborted).toBe(true);
}, 7000);

it('US-84 AC2 rereads the list hourly, serves an earlier one through an outage for two days, and chat outlives both', async () => {
  const res = status();
  res.headers.set('age', '42257');
  mock.download.mockResolvedValueOnce(res);
  await Promise.all([ready(), cache(), cache()]);
  vi.setSystemTime(now + 3599999);
  await cache();
  expect(mock.download).toHaveBeenCalledOnce();
  vi.setSystemTime(now + 3600000);
  mock.download.mockRejectedValue(Error());
  expect([...await cache()]).toEqual(['ff']);
  vi.setSystemTime(now + 2 * 86400_000 - 42257_000 - 1);
  await cache();
  vi.setSystemTime(now + 2 * 86400_000 - 42257_000);
  expect((await enroll()).status).toBe(503);
  mock.roots.splice(0, mock.roots.length, 'rotated');
  await turn(signed(1), 200);
  expect(mock.download).toHaveBeenCalledTimes(3);
});

it('US-84 AC2 an older copy of the list never replaces a newer one, and is not asked for again within the hour', async () => {
  const listed = async (serial: string, age: number) => {
    const res = status({ [serial]: { status: 'REVOKED' } });
    res.headers.set('age', String(age));
    mock.download.mockResolvedValueOnce(res);
    return [...await cache()];
  };
  expect(await listed('aa', 0)).toEqual(['aa']);
  vi.setSystemTime(now + 3600_000);
  expect(await listed('bb', 7200)).toEqual(['aa']);
  vi.setSystemTime(now + 3600_000 + 60_000);
  expect([...await cache()]).toEqual(['aa']);
  expect(mock.download).toHaveBeenCalledTimes(2);
});

it('US-84 AC2 a list that turns two days old within the hour is read again', async () => {
  const old = status();
  old.headers.set('age', String(2 * 86400 - 60));
  mock.download.mockResolvedValueOnce(old);
  await cache();
  vi.setSystemTime(now + 61_000);
  mock.download.mockRejectedValueOnce(Error());
  await expect(cache()).rejects.toThrow();
  expect(mock.download).toHaveBeenCalledTimes(2);
});

it('US-84 AC4 a full table of other addresses never locks out a new one', async () => {
  for (const table of [limits.attempts, limits.failures, limits.ip]) {
    for (let i = 0; i < MAX_TRACKED_KEYS; i++) table.take(`other-${i}` as IpKey, 1);
  }
  const alert = vi.spyOn(console, 'error').mockImplementation(() => {});
  await ready();
  await turn(signed(1), 200);
  for (const name of ['android registration tries per IP', 'android turns per IP']) {
    expect(alert).toHaveBeenCalledWith(`In-memory limit map full: ${name}`);
  }
});

it('US-84 refuses status redirects', async () => {
  mock.download.mockImplementationOnce(async (_, options) => {
    if (options.redirect === 'error') throw Error();
    return status();
  });
  expect((await enroll()).status).toBe(503);
  expect(mock.insert).not.toHaveBeenCalled();
});

it('serializes duplicate counters and refuses out of order after duplicate registration', async () => {
  await ready();
  const replies = await Promise.all([1,1].map(n => chat.action({ request: signed(n) })));
  expect(replies.map(x => x.status).sort()).toEqual([200,401]);
  expectedCalls++;
  expect((await replies.find(x => x.status === 401)!.json()).reason).toBe('stale');
  await turn(signed(3), 200);
  expect((await enroll()).status).toBe(409);
  expect(limits.attempts.remaining(ipBucket(undefined))).toBe(9);
  expect(await turn(signed(2), 401)).toBe('stale');
  expect(mock.classify.mock.calls[0][0]).toBe('invented');
  expect(mock.insert).toHaveBeenCalledTimes(2);
});

it('binds every field, validates counters before lookup and refuses oversized bodies', async () => {
  await ready();
  for (const n of ['0','-1','NaN','01','1.5','9007199254740992']) await turn(signed(n),401);
  expect(mock.read).not.toHaveBeenCalled();
  const fields = ['android','POST','/api/android/v1/chat','1',createHash('sha256').update(body).digest('hex')];
  for (let i = 0; i < fields.length; i++) {
    const changed = [...fields];
    changed[i] += 'x';
    await turn(signed(1, { message: changed.join('\n') }),401);
  }
  const large = signed(1);
  large.headers.set('content-length', String(2 * 1024 * 1024 + 1));
  await turn(large,413);
  const changed = signed(1);
  await turn(new Request(changed, { body: body + ' ' }), 401);
  const wrongPath = signed(1);
  await turn(post('other', body, wrongPath.headers), 401);
  const badEncoding = signed(1);
  badEncoding.headers.append('x-android-signature', '!');
  await turn(badEncoding, 401);
  expect(mock.rpc).not.toHaveBeenCalled();
});

it('spends the limited counter across midnight and isolates shared limits', async () => {
  await ready();
  const ip = ipBucket(undefined);
  const before = () => [appLimits.ip.chat.remaining(ip), appLimits.machine.chat.remaining('machine'),
    webChatTurns.ip.remaining(ip), webChatTurns.machine.remaining('machine')];
  const baseline = before();
  for (let i = 1; i <= 60; i++) await turn(signed(i),200);
  await turn(signed(61),429);
  vi.setSystemTime(now + 60000);
  await turn(signed(61),401);
  await turn(signed(62),200);
  expect(limits.ip.remaining(ip)).toBe(139);
  expect(limits.machine.remaining('machine')).toBe(439);
  limits.ip.take(ip,139);
  await turn(signed(63),429);
  limits.ip.reset();
  limits.machine.take('machine',439);
  await turn(signed(64),429);
  expect(last).toBe(64);
  expect(used).toBe(1);
  expect(before()).toEqual(baseline);
});

it('refuses unavailable storage, chat switch and missing prompt', async () => {
  mock.insert.mockRejectedValueOnce(Error('private'));
  expect((await enroll()).status).toBe(503);
  await ready();
  mock.read.mockRejectedValueOnce(Error());
  await turn(signed(1),503);
  mock.rpc.mockRejectedValueOnce(Error());
  await turn(signed(1),503);
  mock.docs.mockReturnValueOnce({ kind: 'missing' });
  await turn(signed(1),503);
  vi.stubEnv('CHAT_ENABLED','false');
  await turn(signed(1),503);
  expect(mock.read).toHaveBeenCalledTimes(2);
});

it('pins the database contract without executing it', () => {
  const sql = readFileSync('supabase/rls-policies.sql','utf8').split('Android chat keys (US-84)')[1];
  for (const fragment of ['android_attest_keys ENABLE ROW LEVEL SECURITY','android_attest_keys FROM PUBLIC, anon, authenticated',
    'WHERE key_id = p_key_id FOR UPDATE','p_count <= r.sign_count', "AT TIME ZONE 'utc'", 'SET sign_count = p_count',
    'used + CASE WHEN used < p_cap THEN 1 ELSE 0 END', "WHEN used < p_cap THEN 'ok' ELSE 'limit'",
    'android_attest_use(text, bigint, integer) FROM PUBLIC, anon, authenticated']) expect(sql).toContain(fragment);
});

it('holds registration and failure budgets, with no lookup after exhaustion', async () => {
  const ip = ipBucket(undefined);
  await ready();
  expect(limits.registered.remaining(ip)).toBe(49);
  expect(limits.attempts.remaining(ip)).toBe(10);
  limits.registered.take(ip, 49);
  expect((await enroll()).status).toBe(429);
  limits.attempts.take(ip, 9);
  limits.registered.reset();
  expect((await enroll()).status).toBe(429);
  expect(mock.insert).toHaveBeenCalledOnce();
  await turn(signed(1), 200);
  for (let i = 0; i < 20; i++) await turn(signed(1), 401);
  await turn(signed(2), 429);
  expect(mock.read).toHaveBeenCalledTimes(21);
  limits.keyFailures.reset();
  expect(limits.failures.remaining(ip)).toBe(200);
  limits.failures.take(ip,199);
  await turn(signed(2, { message: 'bad' }),401);
  await turn(signed(2),429);
  expect(mock.read).toHaveBeenCalledTimes(22);
});

it('refuses wrong methods, unknown keys and invalid registration bodies', async () => {
  for (const handler of [issue, register, chat]) {
    expect((await handler.loader({ request: new Request(base) })).status).toBe(405);
  }
  expect((await register.action({ request: post('attest/register', '{') })).status).toBe(400);
  expect((await register.action({ request: post('attest/register', 'x'.repeat(65537)) })).status).toBe(413);
  await ready();
  mock.read.mockResolvedValueOnce({ data: null });
  const req = signed(1);
  await turn(req,401);
  expect(req.bodyUsed).toBe(false);
  mock.rpc.mockResolvedValueOnce({ data: 'unknown' });
  await turn(signed(1),401);
  mock.rpc.mockResolvedValueOnce({ data: 'unexpected' });
  await turn(signed(1),503);
});
