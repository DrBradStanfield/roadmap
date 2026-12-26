/** US-15 AC4c: a failed first Discord sign-in is tried again, at most one client is live, and it answers.
 * Runs the discord.js in the lockfile against a small Discord on 127.0.0.1. */
import http from 'node:http';
import net from 'node:net';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import type { ClientOptions } from 'discord.js';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

const WAITS = [10_000, 60_000, 300_000, 900_000];
const SHORT = 700; // stands in for each wait; longer than the 500 ms after which discord.js reconnects
const edge = vi.hoisted(() => ({ port: 0, clients: 0, capture: vi.fn() }));
vi.mock('discord.js', async (original) => {
  const real = await original<typeof import('discord.js')>();
  return { ...real, Client: class extends real.Client {
    constructor(options: ClientOptions) {
      super({ ...options, rest: { api: `http://127.0.0.1:${edge.port}/api`, retries: 0 }, ws: { buildStrategy: (manager) => {
        manager.options.handshakeTimeout = 300; // 30 s in the library
        return options.ws?.buildStrategy?.(manager) ?? new real.SimpleShardingStrategy(manager);
      } } });
      edge.clients++;
    }
  } };
});
vi.mock('@sentry/react-router', () => ({ captureException: edge.capture, captureMessage: vi.fn() }));
vi.mock('./supabase-client.server', () => ({ supabaseAdmin: {} }));
vi.mock('./chat-system-prompt.server', () => ({ chatDocs: () => ({ kind: 'loaded' }) }));
vi.mock('./chat.server', () => ({ reportChatFallback: vi.fn() }));
vi.mock('./chat-dedup.server', () => ({ claimChatTurn: async () => ({ kind: 'run', release: () => undefined }) }));
vi.mock('./discord-bot-persist.server', () => ({ persistConversation: async () => undefined }));
vi.mock('./discord-bot-history.server', () => ({ loadConversationForReply: async () => ({ history: [] }), loadRecentConversation: async () => ({ history: [] }) }));
vi.mock('./platform-chat.server', () => ({ platformChatCompletion: async () => ({ content: 'Synthetic answer', turn: {}, classifier: {} }) }));

const outside: unknown[] = [];
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  const [first] = args.flat() as Array<{ host?: string }>;
  if (first.host === '127.0.0.1') return Reflect.apply(connect, this, args);
  outside.push(first.host);
  setImmediate(() => this.destroy(new Error('outside address refused')));
  return this;
} as typeof connect;
afterAll(() => { net.Socket.prototype.connect = connect; });

/** What one handshake gets: a 503, no answer, a late answer, a reset, no HELLO, no READY, a close code, or a working gateway. */
type Gate = 503 | 'hang' | 'slow' | 'reset' | 'silent' | 'no-ready' | 4004 | 4014 | 'up';
type Socket = { send(text: string): void; close(code: number): void; terminate(): void; on(event: string, fn: (data: unknown) => void): void };
const { WebSocketServer } = createRequire(createRequire(import.meta.url).resolve('discord.js'))('ws');
const sockets = new WebSocketServer({ noServer: true });
const raws = new Set<Duplex>();
let gates: Gate[], rest: number[], seen: { rest: number; handshakes: number; opened: number; answers: number; most: number }, live: Set<Socket>, asked = 0, waits: number[];
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const event = (t: string, s: number, d: object) => JSON.stringify({ op: 0, t, s, d });
const server = http.createServer(async (request, response) => {
  request.resume();
  let status = 200, body = {};
  if (request.url!.endsWith('/gateway/bot')) {
    seen.rest++;
    await wait(100);
    status = rest.shift() ?? 200;
    body = { url: `ws://127.0.0.1:${edge.port}`, shards: 1, session_start_limit: { total: 1000, remaining: 999, reset_after: 8e7, max_concurrency: 1 } };
  } else if (request.url!.endsWith('/messages')) {
    body = { id: String(900 + ++seen.answers), channel_id: '20', author: { id: '1', username: 'bot' } };
  }
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}).on('upgrade', async (request, raw, head) => {
  seen.handshakes++;
  const gate = gates.shift() ?? 'up';
  raws.add(raw.on('error', () => undefined));
  if (gate === 'hang') return;
  if (gate === 'reset') return void (raw as net.Socket).resetAndDestroy();
  if (gate === 503) return void raw.end('HTTP/1.1 503 Down\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
  if (gate === 'slow') await wait(200);
  sockets.handleUpgrade(request, raw, head, (socket: Socket) => {
    seen.opened++;
    if (gate !== 'silent') socket.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 40_000 } }));
    socket.on('close', () => live.delete(socket));
    socket.on('message', (data) => {
      if (JSON.parse(String(data)).op !== 2 || gate === 'no-ready') return;
      if (typeof gate === 'number') return socket.close(gate);
      seen.most = Math.max(seen.most, live.add(socket).size);
      socket.send(event('READY', 1, { session_id: 's', resume_gateway_url: `ws://127.0.0.1:${edge.port}`, user: { id: '1', username: 'bot' }, guilds: [{ id: '10', unavailable: true }], application: { id: '1', flags: 0 } }));
      socket.send(event('GUILD_CREATE', 2, { id: '10', channels: [{ id: '20', type: 0 }], roles: [{ id: '10', permissions: '0' }], members: [], emojis: [], stickers: [] }));
    });
  });
});
/** A new member asks one question, sent to each live client. Resolves to the number of answers. */
async function ask() {
  const before = seen.answers;
  asked++;
  for (const socket of live) socket.send(event('MESSAGE_CREATE', 2 + asked, { id: String(1000 + asked), channel_id: '20', guild_id: '10', type: 0, content: 'Synthetic question',
    author: { id: String(50 + asked), username: 'member' }, attachments: [], embeds: [], mentions: [], mention_roles: [] }));
  await wait(200);
  return seen.answers - before;
}
const until = (check: () => boolean) => vi.waitFor(() => { if (!check()) throw new Error(`not reached: ${JSON.stringify(seen)}`); }, { timeout: 6000, interval: 5 });
const logged = () => vi.mocked(console.error).mock.calls.filter(([line]) => line === 'Discord login failed:').length;
const reports = () => edge.capture.mock.calls.map(([, hint]) => hint.tags.sign_in);

let bot: typeof import('./discord-bot.server');
async function boot(rests: number[], ...script: Gate[]) {
  rest = rests; gates = script;
  bot = await import('./discord-bot.server'); // signs in on import
}
beforeEach(async () => {
  vi.resetModules(); edge.capture.mockClear();
  seen = { rest: 0, handshakes: 0, opened: 0, answers: 0, most: 0 }; live = new Set(); waits = []; edge.clients = 0;
  const later = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms: number, ...args: []) =>
    later(fn, WAITS.includes(ms) ? (waits.push(ms), SHORT) : ms, ...args)) as typeof setTimeout);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  edge.port = (server.address() as AddressInfo).port;
  for (const [key, value] of Object.entries({ DISCORD_BOT_TOKEN: 'test-token-good', DISCORD_FORCE_START: 'true', DISCORD_SERVER_ID: '10',
    DISCORD_BOT_PROFILE_ID: 'synthetic', DISCORD_DEDICATED_AI_CHANNEL_ID: '20' })) vi.stubEnv(key, value);
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(async () => {
  bot?.stopDiscordBot();
  for (const raw of raws) raw.destroy();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  vi.unstubAllEnvs(); vi.restoreAllMocks();
});

it('no test here reaches an outside address', async () => {
  const { Client } = await vi.importActual<typeof import('discord.js')>('discord.js');
  await expect(new Client({ intents: [] }).login('test-token-good')).rejects.toThrow('outside address refused');
  expect(outside.splice(0)).toEqual(['discord.com']);
});

it.each<[string, number[], Gate[], number, number]>([
  ['the gateway answers 503 once', [], [503], 1, 2],
  ['the gateway answers 503 to four tries', [], [503, 503, 503, 503], 4, 5],
  ['a handshake times out', [], ['hang'], 1, 2],
  ['REST answers 503 twice', [503, 503], [], 2, 1],
  ['the gateway resets a connection, which discord.js opens again itself', [], ['reset'], 0, 2],
])('%s, then Discord is up: one live client, and it answers', async (_case, rests, script, failures, handshakes) => {
  await boot(rests, ...script);
  await until(() => { bot.startDiscordBot(); return live.size > 0; }); // a second start call changes nothing
  bot.startDiscordBot();
  await wait(SHORT + 200);
  expect([await ask(), await ask(), live.size]).toEqual([1, 1, 1]);
  expect(seen).toMatchObject({ handshakes, most: 1 });
  expect([edge.clients, logged(), waits]).toEqual([failures + 1, failures, WAITS.slice(0, failures)]);
  expect(reports()).toEqual(failures ? ['retrying'] : []);
});

it('after five 503 handshakes the bot is off, and a later start answers', async () => {
  await boot([], 503, 503, 503, 503, 503);
  await until(() => reports().length === 2);
  await wait(SHORT + 200);
  expect(seen).toMatchObject({ handshakes: 5, most: 0 });
  expect([reports(), logged(), waits]).toEqual([['retrying', 'gave_up'], 5, WAITS]);
  bot.startDiscordBot();
  await until(() => live.size > 0);
  await wait(100);
  expect([await ask(), seen.most]).toEqual([1, 1]);
});

it.each<[string, number[], Gate[]]>([['401', [401], []], ['4004', [], [4004]], ['4014', [], [4014]]])('%s ends the tries', async (_case, rests, script) => {
  await boot(rests, ...script);
  await until(() => reports().length > 0);
  await wait(SHORT + 200);
  expect(seen).toMatchObject({ rest: 1, handshakes: script.length, most: 0 });
  expect(reports()).toEqual(['gave_up']);
});

it.each<[string, number[], Gate[], () => boolean, boolean?]>([
  ['the REST call runs', [], [], () => seen.rest === 1],
  ['a REST call runs that then fails', [503], [], () => seen.rest === 1],
  ['it waits for the next try', [], [503], () => reports().length === 1],
  ['a connection is opening', [], ['slow'], () => seen.handshakes === 1],
  ['the open connection is silent', [], ['silent'], () => seen.opened === 1],
  ['the gateway has not said ready', [], ['no-ready'], () => seen.opened === 1],
  ['discord.js reconnects before the first sign-in', [], ['reset'], () => seen.handshakes === 1],
  ['the bot is online', [], [], () => live.size === 1],
  ['discord.js reconnects after a good sign-in', [], [], () => live.size === 1, true],
])('a stop while %s is final, and a later start answers', async (_case, rests, script, reached, drop) => {
  await boot(rests, ...script);
  await until(reached);
  await wait(30);
  if (drop) { for (const socket of live) socket.terminate(); await wait(100); }
  bot.stopDiscordBot();
  const { handshakes } = seen, reported = reports();
  await wait(SHORT + 200);
  expect([seen.handshakes, live.size, reports()]).toEqual([handshakes, 0, reported]);
  bot.startDiscordBot();
  await until(() => live.size > 0);
  await wait(SHORT);
  expect([await ask(), seen.most]).toEqual([1, 1]);
  expect(outside).toEqual([]);
});
