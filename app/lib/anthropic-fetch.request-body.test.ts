/**
 * US-12 AC37a: the body of a model request is built once, and what is sent is
 * the JSON text's own bytes. The real `fetch` sends to a loopback server; no
 * outside address, no paid call.
 */
import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn(), withScope: vi.fn() }));
vi.mock('./single-use-claims.server', async (original) => ({ ...await original<object>(), claimSingleUse: async () => 'claimed' }));
vi.mock('./product-events.server', async (original) => ({ ...await original<object>(), recordServerEvent: vi.fn(async () => {}) }));
// The iPhone's routes share a module with its chat, which this file does not use.
vi.mock('../routes/api.chat', () => ({ action: vi.fn() }));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('./cron-helpers.server', async (original) => ({ ...await original<object>(), sleep: vi.fn().mockResolvedValue(undefined) }));

import { callAnthropicWithUsage, extractOrClassify, streamAnthropicWithUsage, type PageContent } from './anthropic.server';
import { action as websiteLab } from '../routes/api.lab-import-v2';
import { appLabRead } from './app-lab-read.server';
import { hostedImporter } from './mcp-import.server';
import { runToolOverSync } from '../../packages/health-core/src/mcp-tools';
import { ROADMAP_FILE_NAME } from '../../packages/health-core/src/adapter';
import { MemoryAdapter, MemoryCloud } from '../../packages/health-core/src/memory-adapter';
import { recordSync } from '../../packages/health-core/src/roadmap-doc';
import { createEmptyFile } from '../../packages/health-core/src/roadmap-file';

const REAL_FETCH = globalThis.fetch;
const KEY = 'test-token-good';
const PAGE = 'QUJD'.repeat(300_000);
const ANSWER = JSON.stringify({ classification: 'other', reportDate: null, values: [], additionalValues: [], document: null });
const reply = (text = ANSWER) => JSON.stringify({ content: [{ type: 'text', text }], usage: {}, stop_reason: 'end_turn' });
const STREAMED = ['{"type":"message_start"}', '{"type":"content_block_start","index":0,"content_block":{"type":"text","text":"ok"}}', '{"type":"message_stop"}'].map(l => `data: ${l}\n\n`).join('');

interface Sent { path?: string; headers: string[]; body: Buffer }
type Step = 'drop half-way' | 'drop' | { status: number; body?: string; location?: string };
let server: Server;
let sent: Sent[] = [];
let steps: Step[] = [];
let blobs: Blob[] = [];
let url = '';

function answer(req: IncomingMessage, step: Step | undefined, finish: (status: number, body: string, location?: string) => void) {
  req.on('error', () => {});
  const parts: Buffer[] = [];
  req.on('data', (part: Buffer) => {
    parts.push(part);
    if (step === 'drop half-way') req.socket.destroy();
  });
  req.on('end', () => {
    sent.push({ path: req.url, headers: req.rawHeaders, body: Buffer.concat(parts) });
    if (step === 'drop') { req.socket.destroy(); return; }
    const ok: Exclude<Step, string> = typeof step === 'object' ? step : { status: 200 };
    finish(ok.status, ok.body ?? (JSON.parse(sent.at(-1)!.body.toString()).stream ? STREAMED : reply()), ok.location);
  });
}

beforeAll(async () => {
  server = createServer((req, res) => answer(req, steps.shift(), (status, body, location) => res.writeHead(status, location ? { location } : {}).end(body)));
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/messages`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => {
  sent = []; steps = []; blobs = [];
  vi.stubEnv('ANTHROPIC_API_KEY', KEY);
  vi.stubEnv('MCP_SEAL_KEYS', Buffer.alloc(32, 7).toString('base64'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', (to: string, init: RequestInit) => {
    expect(to).toBe('https://api.anthropic.com/v1/messages');
    if (init.body instanceof Blob) blobs.push(init.body);
    return REAL_FETCH(url, init);
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

/** Buffers this long are slow in toEqual. */
function expectSame(got: Sent, want: Sent) {
  expect(got.headers).toEqual(want.headers);
  expect(got.body.equals(want.body)).toBe(true);
}

/** The same JSON as a plain text body with fetch's default options. */
async function plain(text: string): Promise<Sent> {
  await REAL_FETCH(url, {
    method: 'POST', body: text,
    headers: { 'Content-Type': 'application/json', 'x-api-key': KEY, 'anthropic-version': '2023-06-01' },
  }).then(r => r.text());
  return sent.pop()!;
}

const image = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: PAGE } };
const ODD = 'eGFR \u2265 60, \u00b5mol, \u6f22\u5b57 \ud83d\ude00, lone \ud800 and \udc00';
const BODIES: Record<string, Record<string, unknown>> = {
  'a chat question': { model: 'm', system: ODD, messages: [{ role: 'user', content: ODD }], left_out: undefined, empty: '', none: null },
  'a chat with a picture': { model: 'm', messages: [{ role: 'user', content: [{ type: 'text', text: ODD }, image] }], left_out: undefined },
  'a tool turn': { model: 'm', tools: [{ name: 't' }], tool_choice: { type: 'none' }, messages: [
    { role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'tool_use', id: '1', name: 't', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: '1', content: ODD + PAGE }] }] },
};
const lone = JSON.stringify(ODD);

describe('US-12 AC37a: what is sent is the JSON text\'s own bytes and headers', () => {
  for (const [name, body] of Object.entries(BODIES)) {
    it(`${name}, whole and streamed`, async () => {
      await callAnthropicWithUsage(body, 'CHAT');
      expectSame(sent.pop()!, await plain(JSON.stringify(body)));
      await streamAnthropicWithUsage(body, () => {}, 'CHAT');
      expectSame(sent.pop()!, await plain(JSON.stringify({ ...body, stream: true })));
    });
  }

  for (const [purpose, documentMode] of [['LABS', 'full'], ['CONNECTOR', 'metadata']] as const) {
    it(`a ${purpose} read with a picture, a PDF and text`, async () => {
      const pages: PageContent[] = [{ type: 'image', content: PAGE, mimeType: 'image/png' }, { type: 'pdf', content: PAGE }, { type: 'text', content: ODD }];
      await extractOrClassify(pages, { purpose, documentMode });
      const got = sent.pop()!;
      expectSame(got, await plain(got.body.toString()));
      expect(got.headers).toEqual(expect.arrayContaining(['content-length', String(got.body.length)]));
      expect(JSON.parse(got.body.toString()).messages[0].content).toEqual([
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PAGE } },
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PAGE } },
        { type: 'text', text: ODD }]);
      expect(got.body.includes(lone)).toBe(true);
    });
  }
});

it('US-12 AC37a: a lab read of 20,000 characters is sent as bytes, the same as its text', async () => {
  await extractOrClassify([{ type: 'text', content: `${ODD}${PAGE.slice(0, 20_000)}` }], { purpose: 'LABS' });
  expect(blobs).toHaveLength(1);
  const got = sent.pop()!;
  expectSame(got, await plain(got.body.toString()));
});

describe('US-12 AC37a: a retry sends the whole body again', () => {
  const steps503: [string, Step][] = [['a 503', { status: 503, body: '{}' }], ['a dropped connection', 'drop'], ['a connection dropped half-way through sending', 'drop half-way'], ['a 429', { status: 429, body: '{}' }]];
  for (const [name, first] of steps503) {
    it(`after ${name}`, async () => {
      const data = PAGE.repeat(4);
      steps = [first];
      await extractOrClassify([{ type: 'image', content: data }], { purpose: 'LABS', timeoutMs: 60_000, retryRateLimit: true });
      const last = sent.at(-1)!;
      expect(blobs).toHaveLength(2);
      expect(blobs[0]).toBe(blobs[1]);
      expect(sent).toHaveLength(first === 'drop half-way' ? 1 : 2);
      expect(sent[0].body.equals(last.body)).toBe(true);
      expect(JSON.parse(last.body.toString()).messages[0].content[0].source.data).toBe(data);
    });
  }

  it('a redirect is an error, and the request goes to no other address', async () => {
    const elsewhere = '/elsewhere';
    steps = [{ status: 307, location: elsewhere }, { status: 307, location: elsewhere }];
    await expect(callAnthropicWithUsage({ model: 'm' }, 'CHAT')).rejects.toThrow('fetch failed');
    expect(sent.map(s => s.path)).toEqual(['/v1/messages', '/v1/messages']);
  });

  it('after an answer that does not parse', async () => {
    steps = [{ status: 200, body: reply('{') }];
    await extractOrClassify([{ type: 'image', content: PAGE }], { purpose: 'LABS' });
    expect(sent).toHaveLength(2);
    expect(sent[1].body.equals(sent[0].body)).toBe(true);
  });
});

describe('US-12 AC37a: lab reads', () => {
  const whole = async (type: 'image' | 'document') => {
    const got = sent.pop()!;
    expectSame(got, await plain(got.body.toString()));
    const [page] = JSON.parse(got.body.toString()).messages[0].content;
    expect(page.type).toBe(type);
    return page.source.data as string;
  };

  it('takes the pages it is given: the list is empty once the body is built', async () => {
    const pages: PageContent[] = [{ type: 'image', content: PAGE }];
    const read = extractOrClassify(pages, { purpose: 'LABS' });
    expect(pages).toEqual([]);
    await read;
    expect(await whole('image') === PAGE).toBe(true);
  });

  const post = (path: string, headers: Record<string, string> = {}) => new Request(`https://example.test${path}`, {
    method: 'POST', headers, body: JSON.stringify({ unitSystem: 'si', pages: [{ type: 'image', mimeType: 'image/jpeg', content: PAGE }] }),
  });
  const routes: Record<string, () => Promise<Response>> = {
    'the website': () => {
      const query = { path_prefix: '/apps/health', shop: 'test.myshopify.com', timestamp: String(Math.floor(Date.now() / 1000)) };
      const signature = createHmac('sha256', 'test-secret').update(Object.entries(query).map(([k, v]) => `${k}=${v}`).join('')).digest('hex');
      return websiteLab({ request: post(`/api/lab-import-v2?${new URLSearchParams({ ...query, signature })}`), params: {}, context: {} } as never) as Promise<Response>;
    },
    'the iPhone': () => appLabRead(post('/api/app/v1/lab-read', { 'x-app-attest-dev': 'request-body' })),
  };
  for (const [name, read] of Object.entries(routes)) {
    it(`${name}'s route sends the whole page and answers`, async () => {
      vi.stubEnv('SHOPIFY_API_SECRET', 'test-secret');
      vi.stubEnv('APP_ATTEST_DEV_BYPASS', '1');
      const res = await read();
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('"success":true');
      expect(await whole('image') === PAGE).toBe(true);
    });
  }

  it('the connector sends the whole file', async () => {
    const now = '2026-09-02T10:00:00.000Z';
    const cloud = new MemoryCloud();
    const file = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(PAGE)]);
    cloud.docs.set('a.pdf', new Blob([file]));
    const adapter = new MemoryAdapter(cloud);
    await adapter.write(ROADMAP_FILE_NAME, createEmptyFile({ deviceId: 'test', now }), null);
    const importer = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'connection-request-body', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: () => Date.parse(now) });
    await runToolOverSync(recordSync(adapter, 'mcp', now), 'import_documents', {}, now, { importer });
    expect(await whole('document') === file.toString('base64')).toBe(true);
  });
});
