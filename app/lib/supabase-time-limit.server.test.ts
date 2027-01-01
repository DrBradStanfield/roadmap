// US-09 AC31b: a Supabase read that gets no answer ends after 10 seconds, anything else after 25.
// Real supabase-js and real fetch against a server on 127.0.0.1. The clock is faked.
import { execFileSync } from 'node:child_process';
import { createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as realWait } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestClientData } from './app-attest.server';
import { fakeDevice } from './app-attest.test-helpers';
import { fakeAdmin, makeFakeLockDb } from './cron-lock-fake.test-helpers';
const warned = vi.hoisted(() => vi.fn());
vi.mock('./sentry-allow-listed.server', () => ({ captureAllowListedWarning: warned }));
vi.mock('./chat-question-scrub.server', () => ({ SCRUB_TIMEOUT_MS: 15_000, scrubQuestion: async (text: string) => text }));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));

const [WAITING, ID] = ['still waiting', '12345678-1234-4234-8234-123456789abc'];
type Reply = (res: http.ServerResponse, req: http.IncomingMessage) => unknown;
const silent: Reply = () => {};
const stalledBody: Reply = (res) => { res.write('[{"id":'); };
type Query = PromiseLike<unknown> & { eq(c: string, v: string): Query; or(f: string): Query };
const json = (body: unknown): Reply => (res) => { res.end(JSON.stringify(body)); };
let [server, otherwise, replies, asked, answered]: [http.Server, Reply, Reply[], string[], number] = [http.createServer(), silent, [], [], 0];
/** Moves the clock `ms` on once `requests` have arrived, and says what `work` has come to. */
function follow(work: PromiseLike<unknown>) {
  let out: unknown = WAITING;
  void work.then((value) => { out = value; }, (error: unknown) => { out = error; });
  return async (ms: number, requests = 1, headers = 0) => {
    for (let i = 0; i < 200 && (asked.length < requests || answered < headers); i++) await realWait(5);
    expect(asked).toHaveLength(requests);
    await vi.advanceTimersByTimeAsync(ms);
    await realWait(30);
    return out;
  };
}

beforeEach(async () => {
  replies = []; otherwise = silent; asked = []; answered = 0; warned.mockClear();
  server = http.createServer((req, res) => { asked.push(`${req.method} ${req.url?.split('?')[0]}`); (replies.shift() ?? otherwise)(res, req); });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  vi.resetModules();
  for (const [name, value] of Object.entries({
    SUPABASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, SUPABASE_SERVICE_KEY: 'test-service-key',
    SUPABASE_ANON_KEY: 'test-anon-key', SUPABASE_JWT_SECRET: 'test-jwt-secret-for-signing',
    SHOPIFY_API_SECRET: 'test-secret', APP_ATTEST_TEAM_ID: 'TEAM123456', FLY_MACHINE_ID: 'machine-a',
  })) vi.stubEnv(name, value);
  const real = globalThis.fetch;
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => { const res = await real(...args); answered++; return res; });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  for (const method of ['error', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); server.closeAllConnections(); server.close();
});
const load = () => import('./supabase-client.server');

describe('US-09 AC31b: the limit', () => {
  it.each<[string, number, Reply, number, () => Promise<unknown>]>([
    ['GET, user client', 10_000, silent, 0, async () => (await load()).createUserClient(ID).from('t').select('id')],
    ['GET, body stops half-way', 10_000, stalledBody, 1, async () => (await load()).supabaseAdmin!.from('t').select('id')],
    ['HEAD', 10_000, silent, 0, async () => (await load()).supabaseAdmin!.from('t').select('id', { count: 'exact', head: true })],
    ['POST, a counter', 25_000, silent, 0, async () => (await load()).supabaseAdmin!.rpc('f', {})],
    ['POST, Auth', 25_000, silent, 0, async () => (await load()).supabaseAdmin!.auth.admin.createUser({ email: 'a@example.invalid' })],
    ['PUT, Auth', 25_000, silent, 0, async () => (await load()).supabaseAdmin!.auth.admin.updateUserById(ID, {})],
    ['PATCH', 25_000, silent, 0, async () => (await load()).supabaseAdmin!.from('t').update({ id: 1 }).eq('id', 1)],
    ['DELETE', 25_000, silent, 0, async () => (await load()).supabaseAdmin!.from('t').delete().eq('id', 1)],
  ])('%s: ends at %i ms, not before, and is sent once', async (name, limit, reply, headers, call) => {
    replies = [reply];
    const after = follow(call());
    expect(await after(limit - 1, 1, headers)).toBe(WAITING);
    expect(asked[0].split(' ')[0]).toBe(name.match(/^[A-Z]+/)![0]);
    expect(await after(1)).toMatchObject({ error: { message: expect.stringContaining('Supabase call timed out') } });
    await after(60_000).then(() => expect(asked).toHaveLength(1));
  });

  it('a slow answer under the limit arrives whole, and warns of nothing later', async () => {
    let finish = () => {};
    replies = [(res, req) => { stalledBody(res, req); finish = () => res.end('7}]'); }];
    const after = follow((await load()).supabaseAdmin!.from('t').select('id'));
    expect(await after(9_000, 1, 1)).toBe(WAITING);
    finish();
    expect(await after(0)).toMatchObject({ data: [{ id: 7 }], error: null, status: 200 });
    await after(60_000).then(() => expect(warned).not.toHaveBeenCalled());
  });

  it("a caller's own shorter limit still ends the call, with no warning", async () => {
    const own = new AbortController();
    setTimeout(() => own.abort(), 5_000);
    const after = follow((await load()).supabaseAdmin!.from('t').select('id').abortSignal(own.signal));
    expect(await after(4_999)).toBe(WAITING);
    expect(await after(1)).toMatchObject({ error: { message: expect.stringContaining('AbortError') } });
    expect(await (await load()).supabaseAdmin!.from('t').select('id').abortSignal(own.signal)).toMatchObject({ data: null });
    expect(warned).not.toHaveBeenCalled();
  });

  it('warns once in ten minutes, with fixed words and the method only', async () => {
    for (const [i, table] of ['a', 'b', 'c'].entries()) {
      if (i === 2) await vi.advanceTimersByTimeAsync(600_000);
      const out = await follow((await load()).supabaseAdmin!.from(table).delete().eq('email', 'a@example.invalid'))(25_000, i + 1);
      expect(JSON.stringify(out)).not.toMatch(/example|127\.0\.0\.1|test-service-key/);
      expect(warned).toHaveBeenCalledTimes(i === 2 ? 2 : 1);
    }
    expect(warned.mock.calls[0]).toEqual(['Supabase call timed out', ['supabase-time-out'], { tags: { method: 'DELETE' } }]);
  });

  it('the archive insert waits for its answer, as its counts must say what landed', async () => {
    let finish = () => {};
    let sent: http.IncomingHttpHeaders = {};
    replies = [(res, req) => { sent = req.headers; finish = () => res.writeHead(201).end(); }];
    const { archiveQuestions } = await import('./chat-question-archive.server');
    const after = follow(archiveQuestions({ questions: [{ platform: 'widget', week: '2026-09-07', text: 'What is ApoB?', conversationId: null }], eligible: 1, ids: new Set() }));
    expect(await after(60_000)).toBe(WAITING);
    expect(sent).toMatchObject({ apikey: 'test-service-key', authorization: 'Bearer test-service-key' }); // its own fetch still carries the key
    finish();
    expect(await after(0)).toEqual({ eligible: 1, kept: 1, skipped: 0 });
  });

  it('only this module builds a client, each with the limit', () => {
    const files = execFileSync('git', ['ls-files', 'app'], { encoding: 'utf8' }).split('\n').filter((f) => /(?<!\.test)\.tsx?$/.test(f));
    expect(files.filter((f) => /\bcreateClient\b/.test(readFileSync(f, 'utf8')))).toEqual(['app/lib/supabase-client.server.ts']);
    const source = readFileSync('app/lib/supabase-client.server.ts', 'utf8');
    expect(source.match(/createClient\(/g)).toHaveLength(source.match(/global: \{ fetch: limitedFetch\b/g)?.length ?? 0);
  });
});

describe('US-09 AC31b: what callers answer at the limit', () => {
  const status = async (res: unknown) => [(res as Response).status, await (res as Response).json()];
  it.each([['key read', 0, 10_000], ['counter', 1, 25_000]])('the app gate refuses with its own 503 when the %s stalls, and keeps no charge', async (_name, answers, limit) => {
    const APP_ID = 'TEAM123456.com.drstanfield.healthroadmap', phone = fakeDevice(APP_ID);
    const key = { public_key: createPublicKey(phone.privateKey).export({ type: 'spki', format: 'pem' }), environment: 'production' };
    replies = [json([key])].slice(0, answers);
    const { appGate, appLimits, readUpTo } = await import('./app-gate.server');
    const [path, body] = ['/api/app/v1/chat', Buffer.from('{}')];
    const left = () => [appLimits.machine.chat.remaining('machine'), appLimits.keyFailures.remaining(phone.keyId as never)];
    const before = left();
    const after = follow(appGate(new Request(`https://app.invalid${path}`, {
      method: 'POST', body, headers: { 'x-app-attest-key': phone.keyId, 'x-app-attest-assertion': phone.assert(requestClientData('POST', path, body), 1, APP_ID) },
    }), { kind: 'chat', read: readUpTo(100) }));
    expect(await after(limit - 1, answers + 1)).toBe(WAITING);
    expect(await status(await after(1, answers + 1))).toEqual([503, { success: false, reason: 'unavailable', error: 'This is not available right now. Please try again later.' }]);
    await after(60_000, answers + 1);
    expect(left()).toEqual(before);
  });

  it('a chat delete with no answer, and none to its one read-back, is never a success', async () => {
    replies = [json([{ id: ID }])];
    const { deleteConversation } = await import('./chat-web-conversations.server');
    const after = follow(deleteConversation({ client: (await load()).createUserClient(ID), userId: ID, customerId: null, admin: null, isGuest: true }, ID));
    expect(await after(24_999, 2)).toBe(WAITING);
    expect(await after(1, 2)).toBe(WAITING);
    expect(await after(9_999, 3)).toBe(WAITING);
    expect(asked[2]).toBe('HEAD /rest/v1/chat_conversations');
    expect(await status(await after(1, 3))).toEqual([500, { success: false, error: 'Failed to delete' }]);
  });
});

// US-28 AC9. The lock row lives behind the server; one write lands or not, and its answer never comes.
describe('US-09 AC31b: the daily jobs\' lock', () => {
  it.each([
    { lost: 'running', lands: true, first: 0, other: 'busy', second: 1 },
    { lost: 'running', lands: false, first: 0, other: 'won', second: 0 },
    { lost: 'failed', lands: false, first: 1, other: 'busy', second: 2 },
    { lost: 'finished', lands: false, first: 1, other: 'busy', second: 1 },
  ])('no answer to the "$lost" write, lands: $lands: another machine gets "$other", and an hour later this one has run $second times', async ({ lost, lands, first, other, second }) => {
    const [HOUR, lockName] = [3_600_000, 'reminder_v2_cron' as const];
    const db = makeFakeLockDb();
    db.rows = [{ lock_name: lockName, locked_by: null, locked_at: null, lock_date: null, run_state: null }];
    let dropped = false;
    otherwise = async (res, req) => {
      if (req.method === 'GET') { res.end(JSON.stringify(db.rows)); return; }
      const body = JSON.parse(Buffer.concat(await req.toArray()).toString());
      const drop = !dropped && body.run_state === lost;
      if (!drop || lands) {
        let query = (fakeAdmin(db).from('cron_lock') as { update(b: unknown): Query }).update(body);
        for (const [key, value] of new URL(req.url!, 'http://x').searchParams) query = key === 'or' ? query.or(value.slice(1, -1)) : query.eq(key, value.slice(3));
        await query;
      }
      if (drop) dropped = true; else res.writeHead(204).end();
    };
    vi.stubEnv('NODE_ENV', 'production');
    vi.setSystemTime(new Date('2026-08-28T08:30:00Z'));
    const [{ dailyCron }, { tryAcquireCronLock }, { lockClock }, { utcNowParts }] = await Promise.all([
      import('./daily-cron.server'), import('./supabase-cron-lock.server'), import('./cron-day'), import('./cron-helpers.server')]);
    const run = vi.fn(async () => { if (lost === 'failed' && run.mock.calls.length === 1) throw new Error('synthetic'); });
    dailyCron({ label: 'Test', feature: 'test', lockName, targetHour: 8, clock: utcNowParts, startLog: '', run }).start();
    await vi.advanceTimersByTimeAsync(HOUR);
    await vi.waitFor(() => expect(dropped).toBe(true), { interval: 5 });
    await vi.advanceTimersByTimeAsync(25_000).then(() => realWait(50));
    expect(run).toHaveBeenCalledTimes(first);
    expect(await tryAcquireCronLock('machine-b', '2026-08-28', lockName, lockClock(lockName, new Date()))).toBe(other);
    await vi.advanceTimersByTimeAsync(HOUR - 25_000);
    for (let i = 0; i < 400 && (run.mock.calls.length < second || i < 40); i++) await realWait(5);
    expect(run).toHaveBeenCalledTimes(second);
  });
});
