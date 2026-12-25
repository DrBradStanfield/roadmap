// US-09 AC31a: the Shopify session store outlives a database restart. The real store library and `pg`
// from the lockfile talk to a synthetic Postgres on 127.0.0.1.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as Sentry from '@sentry/react-router';
import { fakePostgres } from './fake-postgres.test-helpers';
import { proxyPairs, signedQuery, TEST_PROXY_SECRET } from './app-proxy.test-helpers';

vi.mock('@sentry/react-router', async (original) => ({ ...(await original<typeof import('@sentry/react-router')>()), captureMessage: vi.fn() }));

const SHOP = 'microvitamin.myshopify.com';
const ID = `offline_${SHOP}`;
const IDLE_CLOSED = 'Session store: an idle database connection closed';
const START_FAILED = 'Session store: database set-up failed at start';
const warning = (message: string) => [message, { level: 'warning', fingerprint: ['session-store', message] }];
const EVENTS = ['uncaughtException', 'unhandledRejection'] as const;

let db: ReturnType<typeof fakePostgres>;
let url: string;
let uncaught: string[], runnerListeners: Function[][];
const until = async (seen: () => boolean) => { while (!seen()) await new Promise((r) => setImmediate(r)); };
const realTimeout = setTimeout;
/** Real time, also under fake timers: long enough for a closed socket, a rejection or an early try to show. */
const settle = () => new Promise((r) => realTimeout(r, 100));
const inTime = (answer: Promise<unknown>) => Promise.race([answer, new Promise((r) => realTimeout(r, 2_000, 'no answer'))]);
const create = async () => (await import('./session-store.server')).createSessionStore(url);

// Vitest's own listeners step aside, so a test can see what would end the process or go unhandled.
beforeEach(async () => {
  db = fakePostgres(SHOP);
  await db.up();
  url = `postgres://synthetic:synthetic@127.0.0.1:${db.port}/synthetic`;
  uncaught = [];
  runnerListeners = EVENTS.map((e) => process.listeners(e as 'exit'));
  for (const e of EVENTS) process.removeAllListeners(e).on(e, (error: unknown) => { uncaught.push(`${e}: ${(error as Error).message}`); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(Sentry.captureMessage).mockClear();
  vi.resetModules();
});
afterEach(async () => {
  vi.useRealTimers();
  await db.down();
  await settle();
  EVENTS.forEach((e, i) => { process.removeAllListeners(e); runnerListeners[i].forEach((l) => process.on(e, l as () => void)); });
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  expect(uncaught).toEqual([]);
});

it('serves the next request after a restart: idle connection closed, set-up failed at start, database back', async () => {
  const env = { SHOPIFY_API_KEY: 'synthetic-key', SHOPIFY_API_SECRET: TEST_PROXY_SECRET, SHOPIFY_APP_URL: 'https://app.test', SESSION_DATABASE_URL: url };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const startServer = async () => {
    vi.resetModules();
    const { authenticate } = await import('../shopify.server');
    return async () => (await authenticate.public.appProxy(new Request(`https://app.test/api/chat${signedQuery(proxyPairs(''))}`))).session?.shop;
  };
  const request = await startServer();
  expect(await request()).toBe(SHOP);
  db.closeIdle();
  await until(() => db.open() === 0);
  await settle();
  expect.soft(uncaught, 'a closed idle connection ends the process').toEqual([]);
  expect.soft(await request()).toBe(SHOP);
  await db.down();
  await settle();
  uncaught.length = 0;
  const requestAfterRestart = await startServer();
  await expect(requestAfterRestart()).rejects.toThrow('ECONNREFUSED');
  await settle();
  expect.soft(uncaught, 'a failed set-up is left unhandled').toEqual([]);
  await db.up();
  expect(await requestAfterRestart()).toBe(SHOP);
  const sent = vi.mocked(Sentry.captureMessage).mock.calls;
  expect(sent).toEqual([warning(IDLE_CLOSED), ...sent.slice(2).map(() => warning(IDLE_CLOSED)), warning(START_FAILED)]);
  expect(console.error).toHaveBeenCalledWith(IDLE_CLOSED, 'unknown');
  expect(console.error).toHaveBeenLastCalledWith(START_FAILED, 'ECONNREFUSED');
});

it('shares one new try between twenty requests and starts it one second after the failure', async () => {
  db.mode = 'deny';
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const setUps = () => db.queries.filter((q) => q.includes('TABLE IF NOT EXISTS "shopify_sessions"')).length;
  const store = await create();
  await expect(store.loadSession(ID)).rejects.toThrow('permission denied');
  await until(() => db.open() === 0);
  for (const [tries, mode, answer] of [[2, 'deny', 'permission denied'], [3, 'ok', SHOP]] as const) {
    db.mode = mode;
    const requests = Array.from({ length: 20 }, () => store.loadSession(ID).then((s) => s?.shop, (e: Error) => e.message));
    vi.advanceTimersByTime(999);
    await settle();
    expect(setUps()).toBe(tries - 1);
    vi.advanceTimersByTime(1);
    expect(await Promise.all(requests)).toEqual(Array(20).fill(answer));
    expect(setUps()).toBe(tries);
  }
  expect(vi.mocked(Sentry.captureMessage).mock.calls).toEqual([warning(START_FAILED)]);
});

it.each([
  ['silent', 'Connection terminated due to connection timeout', () => db.open() === 2],
  ['mute', 'Query read timeout', () => db.queries.length === 2],
] as const)('gives up on a %s database after ten seconds and works once it answers', async (mode, message, reached) => {
  db.mode = mode;
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const store = await create();
  let result = 'waiting';
  const first = store.loadSession(ID).catch((e: Error) => { result = e.message; });
  await until(reached);
  vi.advanceTimersByTime(9_999);
  await settle();
  expect(result).toBe('waiting');
  vi.advanceTimersByTime(1); await inTime(first);
  expect(result).toBe(message);
  db.mode = 'ok'; const next = store.loadSession(ID);
  vi.advanceTimersByTime(1_000); expect((await next)?.shop).toBe(SHOP);
  db.mode = 'mute'; const late = store.loadSession(ID).catch((e: Error) => e.message);
  await settle(); vi.advanceTimersByTime(10_000);
  expect(await inTime(late)).toBe('Query read timeout');
});

it('passes each store method through', async () => {
  const store = await create();
  const session = (await store.loadSession(ID))!;
  expect([session.accessToken, ...(await store.findSessionsByShop(SHOP)).map((s) => s.id)]).toEqual(['test-token-good', ID]);
  expect([await store.storeSession(session), await store.deleteSession(ID), await store.deleteSessions([ID])]).toEqual([true, true, true]);
  expect(db.queries.slice(-3).map((q) => q.match(/INSERT|DELETE|= \$1|IN \(\$1\)/g)?.join(' '))).toEqual(['INSERT', 'DELETE = $1', 'DELETE IN ($1)']);
});

it('answers an unreadable address with an error and refuses a missing one at start', async () => {
  const answer = async (address: string) => { url = address; return (await create()).loadSession(ID); };
  for (const [address, error] of [['not a url', 'Invalid URL'], ['postgres://a:%@127.0.0.1/b', 'URI malformed']]) await expect(answer(address)).rejects.toThrow(error);
  url = undefined as never;
  await expect(create()).rejects.toThrow();
});
