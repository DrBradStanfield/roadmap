import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fixture, leaf, signer } from './android.test-helpers';
import { challengeValid, newChallenge } from './app-attest.server';
import { androidLimits as limits } from './android-routes.server';
import { appLimits } from './app-gate.server';
import type { IpKey } from './ip-key.server';
import { MAX_TRACKED_KEYS, machineFiles, webChatTurns } from './rate-limiter';
import { ipBucket } from './ip-key.server';
import * as issue from '../routes/api.android.v1.attest.challenge';
import * as register from '../routes/api.android.v1.attest.register';
import { labReadPlaces, LAB_BODY_CAP } from './lab-read-places.server';
import * as lab from '../routes/api.android.v1.lab-read';
import * as chat from '../routes/api.android.v1.chat';

const mock = vi.hoisted(() => ({
  roots: [] as string[], classify: vi.fn(), ai: vi.fn(), docs: vi.fn(), from: vi.fn(), rpc: vi.fn(), insert: vi.fn(), read: vi.fn(),
  extract: vi.fn(), download: vi.fn(), log: vi.fn(),
}));
vi.mock('./lab-extract-one.server', async original => ({
  ...await original<typeof import('./lab-extract-one.server')>(), extractOneFileResult: mock.extract,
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
let last: number, day: string;
const uses = { chat: 0, lab: 0 };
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
    const today = new Date().toISOString().slice(0, 10);
    if (day !== today) { day = today; uses.chat = uses.lab = 0; }
    const kind: keyof typeof uses = args.p_kind;
    return { data: uses[kind] < args.p_cap ? (++uses[kind], 'ok') : 'limit' };
  });
  mock.extract.mockImplementation(async () => ({ response: Response.json({ success: true }), outcome: 'success' }));
  for (const quota of [appLimits.inbox, appLimits.machine.lab, appLimits.ip.lab, machineFiles]) quota.reset();
  expectedCalls = last = uses.lab = uses.chat = 0;
  day = '';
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
    for (const call of gate) expect(call).toEqual([expect.stringMatching(/^(?:[a-z]+|(?:ip|machine|file|inbox)_limit)$/)]);
    expect(labReadPlaces.held()).toBe(0);
    expect(labReadPlaces.waiting()).toBe(0);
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
function signed(n: string | number, change: Record<string,string> = {}, path = 'chat', payload = body) {
  const digest = createHash('sha256').update(payload).digest('hex');
  const message = ['android', 'POST', '/api/android/v1/' + path, n, digest].join('\n');
  return post(path, payload, {
    'content-length': String(Buffer.byteLength(payload)),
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
  for (const route of [issue, register, chat, lab]) {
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
  expect(limits.ip.remaining(ip)).toBe(200);
  expect(last).toBe(64);
  expect(uses.chat).toBe(1);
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
  const sql = readFileSync('supabase/rls-policies.sql','utf8').split('Android signing keys (US-84)')[1];
  for (const fragment of ['android_attest_keys ENABLE ROW LEVEL SECURITY','android_attest_keys FROM PUBLIC, anon, authenticated',
    'WHERE key_id = p_key_id FOR UPDATE','p_count <= r.sign_count', "AT TIME ZONE 'utc'", 'SET sign_count = p_count',
    'IF r.use_day IS DISTINCT FROM today THEN', 'r.chat_uses := 0;', 'r.lab_uses := 0;',
    "chat_uses = r.chat_uses + CASE WHEN p_kind = 'chat' AND used < p_cap THEN 1 ELSE 0 END",
    "lab_uses = r.lab_uses + CASE WHEN p_kind = 'lab' AND used < p_cap THEN 1 ELSE 0 END",
    'DROP FUNCTION IF EXISTS android_attest_use(text, bigint, integer);', "p_kind text DEFAULT 'chat'", 'android_attest_use(text, bigint, integer, text) TO service_role', "WHEN used < p_cap THEN 'ok' ELSE 'limit'",
    'android_attest_use(text, bigint, integer, text) FROM PUBLIC, anon, authenticated']) expect(sql).toContain(fragment);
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
  for (const handler of [issue, register, chat, lab]) {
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

const ip = ipBucket(undefined);
const payload = (inbox = false) => JSON.stringify({ pages: [{ type: 'text', content: 'fixture' }], unitSystem: 'si', ...(inbox && { inbox }) });
const upload = (n: number, inbox = false) => signed(n, {}, 'lab-read', payload(inbox));
const read = (request: Request) => lab.action({ request });
const left = () => [
  uses.lab, appLimits.ip.lab.remaining(ip), appLimits.machine.lab.remaining('machine'),
  machineFiles.remaining('machine'), appLimits.inbox.remaining(row!.key_id),
];

async function accepted(n: number, inbox = false) {
  const res = await read(upload(n, inbox));
  expect(res.status).toBe(200);
  expect(await res.text()).toBe('{"accepted":true}\n{"status":200,"body":{"success":true}}\n');
}

it('US-84 AC6 admits a registered key without chat and sends only operational fields to storage', async () => {
  await ready();
  vi.stubEnv('CHAT_ENABLED', 'false');
  mock.docs.mockReturnValue({ kind: 'missing' });
  await accepted(1);
  expect(mock.docs).not.toHaveBeenCalled();
  expect(mock.rpc.mock.calls).toEqual([['android_attest_use', { p_key_id: row!.key_id, p_count: 1, p_kind: 'lab', p_cap: 30 }]]);
  expect(mock.extract).toHaveBeenCalledWith(expect.objectContaining({ pages: expect.any(Array) }), undefined,
    expect.objectContaining({ timeoutMs: 90000, oneDeadline: true }));
  expect(left()).toEqual([1, 199, 299, 1999, 20]);
  expect(limits.ip.remaining(ip)).toBe(200);
  expect(limits.machine.remaining('machine')).toBe(500);
});

it('US-84 AC3 binds signatures to each route and the exact bytes before parsing', async () => {
  await ready();
  const wrong = signed(1, {}, 'chat', payload());
  expect((await read(post('lab-read', payload(), wrong.headers))).status).toBe(401);
  await turn(post('chat', payload(), upload(1).headers), 401);
  expect((await read(post('lab-read', payload().replace('fixture','changed'), upload(1).headers))).status).toBe(401);
  expect(limits.failures.remaining(ip)).toBe(197);
  expect(limits.keyFailures.remaining(row!.key_id)).toBe(20);
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(mock.extract).not.toHaveBeenCalled();
});

it.each(['lab', 'chat'])('US-84 AC3 one counter, both allowances reset with %s first after midnight', async first => {
  await ready();
  await turn(signed(1), 200);
  await accepted(2);
  expect((await read(upload(1))).status).toBe(401);
  await turn(signed(2), 401);
  expect(uses).toEqual({ chat: 1, lab: 1 });
  vi.setSystemTime(now + 60000);
  expect((await read(upload(2))).status).toBe(401);
  if (first === 'lab') await accepted(3);
  else await turn(signed(3), 200);
  expect(uses).toEqual(first === 'lab' ? { chat: 0, lab: 1 } : { chat: 1, lab: 0 });
  if (first === 'lab') await turn(signed(4), 200);
  else await accepted(4);
  expect(uses).toEqual({ chat: 1, lab: 1 });
});

it.each(['expired', 'busy', 'dropped', 'short'])('US-84 AC6 %s upload costs no failure or quota', async mode => {
  await ready();
  const request = upload(1);
  const before = left();
  if (mode === 'dropped' || mode === 'short') {
    if (mode === 'short') await request.body!.cancel();
    else Object.defineProperty(request, 'body', { value: new ReadableStream({ start(controller) { controller.error(Error()); } }) });
    const response = await read(request);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ reason: 'body_read_failed', success: false });
  } else {
    vi.useFakeTimers();
    const hold = await labReadPlaces.take(ipBucket('192.0.2.1'), 150 * 1024 * 1024, request.signal);
    const other = await labReadPlaces.take(ipBucket('192.0.2.2'), 100 * 1024 * 1024, request.signal);
    const cancel = new AbortController();
    try {
      if (mode === 'busy') for (let i = 0; i < 50; i++) void labReadPlaces.take(ip, 1, cancel.signal);
      const response = read(request);
      await vi.advanceTimersByTimeAsync(0);
      expect(labReadPlaces.waiting()).toBe(mode === 'busy' ? 50 : 1);
      if (mode === 'expired') await vi.advanceTimersByTimeAsync(25000);
      expect((await response).status).toBe(503);
      expect(request.bodyUsed).toBe(false);
    } finally {
      cancel.abort();
      hold?.();
      other?.();
    }
  }
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(limits.failures.remaining(ip)).toBe(200);
  expect(limits.keyFailures.remaining(row!.key_id)).toBe(20);
  expect(left()).toEqual(before);
});

it('US-84 AC6 holds the shared place after disconnect until extraction ends', async () => {
  await ready();
  let finish!: () => void;
  mock.extract.mockImplementationOnce(() => new Promise(resolve => {
    finish = () => resolve({ response: Response.json({}), outcome: 'success' });
  }));
  const response = await read(upload(1));
  expect(last).toBe(1);
  await response.body!.cancel();
  expect(labReadPlaces.held()).toBe(Buffer.byteLength(payload()));
  finish();
  await vi.waitFor(() => expect(labReadPlaces.held()).toBe(0));
});

it.each(['ip', 'machine', 'files', 'key', 'inbox', 'stale', 'storage'])('US-84 AC6 refunds unused reservations on %s refusal', async limit => {
  await ready();
  await accepted(1);
  if (limit === 'ip') appLimits.ip.lab.take(ip, 199);
  if (limit === 'machine') appLimits.machine.lab.take('machine', 299);
  if (limit === 'files') machineFiles.take('machine', 1999);
  if (limit === 'key') uses.lab = 30;
  if (limit === 'inbox') appLimits.inbox.take(row!.key_id, 20);
  if (limit === 'storage') mock.rpc.mockRejectedValueOnce(Error());
  const before = left();
  const inbox = ['inbox','storage','stale'].includes(limit);
  const response = await read(upload(limit === 'stale' ? 1 : 2, inbox));
  expect(response.status).toBe(limit === 'stale' ? 401 : limit === 'storage' ? 503 : 429);
  expect(last).toBe(['stale','storage'].includes(limit) ? 1 : 2);
  expect(left()).toEqual(before);
  expect(mock.extract).toHaveBeenCalledOnce();
  expect(limits.failures.remaining(ip)).toBe(200);
  expect(limits.keyFailures.remaining(row!.key_id)).toBe(limit === 'stale' ? 19 : 20);
});

it.each(['ip','machine','files','key'])('US-84 AC6 Inbox leaves the final %s slot for a manual read', async limit => {
  await ready();
  await accepted(1, true);
  expect(left()).toEqual([1, 199, 299, 1999, 19]);
  if (limit === 'ip') appLimits.ip.lab.take(ip, 198);
  if (limit === 'machine') appLimits.machine.lab.take('machine', 298);
  if (limit === 'files') machineFiles.take('machine', 1998);
  if (limit === 'key') uses.lab = 29;
  const before = left();
  const response = await read(upload(2, true));
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({ code: 'inbox_limit' });
  expect(left()).toEqual(before);
  expect(last).toBe(2);
  await accepted(3);
});

it('US-84 AC4 rejects unknown keys, oversize bodies and spent failure budgets before reading', async () => {
  await ready();
  mock.read.mockResolvedValueOnce({ data: null });
  const unknown = upload(1);
  expect((await read(unknown)).status).toBe(401);
  expect(unknown.bodyUsed).toBe(false);
  const large = upload(1);
  large.headers.set('content-length', String(LAB_BODY_CAP + 1));
  expect((await read(large)).status).toBe(413);
  expect(large.bodyUsed).toBe(false);
  expect(limits.failures.remaining(ip)).toBe(198);
  limits.failures.take(ip, 198);
  expect((await read(upload(1))).status).toBe(429);
  limits.failures.reset();
  limits.keyFailures.take(row!.key_id, 20);
  expect((await read(upload(1))).status).toBe(429);
  expect(mock.read).toHaveBeenCalledTimes(2);
  expect(mock.rpc).not.toHaveBeenCalled();
});

it('US-84 AC5 keeps chat refusal bytes and cache headers', async () => {
  await ready();
  const request = signed(1, { message: 'wrong' });
  const res = await chat.action({ request });
  expect(res.status).toBe(401);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await res.text()).toBe('{"success":false,"reason":"signature"}');
});

it('US-84 AC6 invalid signed JSON releases its place and counts as an ordinary read', async () => {
  await ready();
  const res = await read(signed(1, {}, 'lab-read', '{"inbox":true,"pages":[]}'));
  expect(res.status).toBe(400);
  expect(left()).toEqual([1, 199, 299, 1999, 20]);
  expect(mock.extract).not.toHaveBeenCalled();
});
