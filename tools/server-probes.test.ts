/**
 * US-46 AC25: tools/server-probes.mjs asks each Fly app free questions. The
 * stub server here answers with the app's own route functions, so an expected
 * answer in the tool cannot drift from the route. Nothing leaves this machine.
 */
import { createServer, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react-router', async (actual) => ({ ...(await actual<object>()), captureException: vi.fn(), captureMessage: vi.fn() }));
// No database: a request the signature check refuses never reads a session.
const loadSession = vi.hoisted(() => vi.fn());
vi.mock('../app/lib/session-store.server', () => ({ createSessionStore: () => ({ loadSession }) }));
const newGuest = vi.hoisted(() => vi.fn());
vi.mock('../app/lib/supabase-guest.server', async (actual) => ({ ...(await actual<object>()), getOrCreateGuestSession: newGuest }));

const KEY = Buffer.alloc(32, 7).toString('base64');
Object.assign(process.env, {
  SHOPIFY_API_KEY: 'test-key', SHOPIFY_API_SECRET: 'test-secret', SHOPIFY_APP_URL: 'https://app.example.test', SCOPES: 'read_orders',
  MCP_SEAL_KEYS: KEY, MCP_CLIENT_HMAC_KEY: KEY,
});
const { loader: healthz } = await import('../app/routes/healthz');
const { action: chat } = await import('../app/routes/api.chat');
const { loader: discovery } = await import('../app/routes/[.]well-known.$');
const { action: connector } = await import('../app/routes/mcp.$');
const { main, APPS } = await import('./server-probes.mjs');

type Answer = (request: Request) => Promise<Response>;
const ROUTES: Record<string, Answer> = {
  'GET /healthz': async () => healthz(),
  'POST /api/chat': (request) => chat({ request, params: {}, context: {} } as never),
  'GET /.well-known/oauth-protected-resource/mcp': (request) => discovery({ request, params: { '*': 'oauth-protected-resource/mcp' } } as never),
  'POST /mcp': (request) => connector({ request, params: { '*': '' } } as never),
};
let routes: Record<string, Answer>;
let asked: string[];
let sent: { headers: string[]; body: string }[];
let server: Server;
const lines: string[] = [];

beforeEach(async () => {
  routes = { ...ROUTES };
  asked = [];
  sent = [];
  lines.length = 0;
  server = createServer(async (req, res) => {
    const name = `${req.method} ${req.url}`;
    asked.push(name);
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    sent.push({ headers: Object.keys(req.headers), body: Buffer.concat(chunks).toString() });
    const request = new Request(`http://stub.test${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) });
    // React Router sends a Response a route throws as the answer.
    const answer = await routes[name](request).catch((thrown: unknown) => { if (thrown instanceof Response) return thrown; throw thrown; });
    res.writeHead(answer.status, Object.fromEntries(answer.headers)).end(await answer.text());
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
});
afterEach(() => new Promise((done) => server.close(done)));

const out = (line: string) => lines.push(line);
const run = () => {
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return main(APPS.map((a) => ({ ...a, url })), out);
};

describe('US-46 AC25: tools/server-probes.mjs', () => {
  it('asks the two Fly apps on their own hosts', () => {
    const apps = ['fly.toml', 'fly.edu.toml'].map((f) => /^app = ['"](.+)['"]/m.exec(readFileSync(join(__dirname, '..', f), 'utf8'))![1]);
    expect(APPS.map(({ app, url }) => [app, url])).toEqual(apps.map((app) => [app, `https://${app}.fly.dev`]));
  });

  it('passes against the real route answers, and each line names the app and says that one machine answered', async () => {
    expect(await run(), lines.join('\n')).toBe(0);
    const one = '(one machine answered, not both)';
    expect(lines).toEqual([
      `ok   health-tool-app /healthz: 200 ${one}`, `ok   health-tool-app /api/chat: 400 ${one}`,
      `ok   health-tool-edu /healthz: 200 ${one}`, `ok   health-tool-edu /api/chat: 400 ${one}`,
      `ok   health-tool-edu /.well-known/oauth-protected-resource/mcp: 200 ${one}`, `ok   health-tool-edu /mcp: 401 ${one}`,
    ]);
  });

  it('sends no value, cookie or credential, and starts no session', async () => {
    await run();
    expect(sent.map((s) => s.body)).toEqual(['', '{}', '', '{}', '', '{}']);
    const plain = ['accept', 'accept-encoding', 'accept-language', 'connection', 'content-length', 'content-type', 'host', 'sec-fetch-mode', 'user-agent'];
    expect(sent.flatMap((s) => s.headers).filter((h) => !plain.includes(h))).toEqual([]);
    expect(asked.filter((a) => a.includes('?'))).toEqual([]);
    expect(loadSession).not.toHaveBeenCalled();
    expect(newGuest).not.toHaveBeenCalled();
  });

  const json = (body: object, status: number): Answer => async () => Response.json(body, { status });
  const page: Answer = async () => new Response('<html>');
  it.each<[string, string, Answer]>([
    ['a page in place of the health answer', 'GET /healthz', page],
    ['a server error', 'GET /healthz', json({ status: 'ok' }, 500)],
    ['a chat that took an unsigned request', 'POST /api/chat', json({ success: false, error: 'message required' }, 400)],
    ['a chat that is off', 'POST /api/chat', json({ success: false }, 503)],
    ['a connector that is off', 'GET /.well-known/oauth-protected-resource/mcp', async () => new Response('Not found', { status: 404 })],
    ['a page in place of the connector', 'GET /.well-known/oauth-protected-resource/mcp', page],
    ['a connector that took a stranger', 'POST /mcp', json({}, 200)],
    ['a redirect', 'POST /mcp', async () => new Response(null, { status: 302, headers: { Location: '/healthz' } })],
  ])('fails on %s, and still asks the rest', async (_, name, answer) => {
    routes[name] = answer;
    expect(await run()).toBe(1);
    expect(asked).toHaveLength(6);
    expect(lines.filter((l) => l.startsWith('FAIL')).length).toBe(asked.filter((a) => a === name).length);
  });

  it('does not say that a machine answered when Fly answers for a server that is down', async () => {
    routes['GET /healthz'] = async () => new Response(null, { status: 503 });
    expect(await run()).toBe(1);
    expect(lines[0]).toBe('FAIL health-tool-app /healthz: 503, expected 200 (one machine at most, not both)');
  });

  it('fails when an app does not answer, and does not say that a machine did', async () => {
    expect(await main([{ ...APPS[0], url: 'http://127.0.0.1:1' }], out)).toBe(1);
    expect(lines).toEqual(['FAIL health-tool-app /healthz: no answer (TypeError)', 'FAIL health-tool-app /api/chat: no answer (TypeError)']);
  });
});
