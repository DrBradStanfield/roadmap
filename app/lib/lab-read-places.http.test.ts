/**
 * US-12 AC17d over HTTP: Node's own server and the adapter the live server uses, on this machine.
 * The model call is mocked: no spend.
 */
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { connect, type AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const extract = vi.fn();
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('../routes/api.chat', () => ({ action: vi.fn() }));
vi.mock('./anthropic.server', async (original) => ({ ...await original<object>(), extractOrClassify: (...a: unknown[]) => extract(...a) }));
vi.mock('./local-first-route.server', async (original) => ({ ...await original<object>(), verifyAppProxySignature: () => true }));

import { action } from '../routes/api.lab-import-v2';
import { appLabRead } from './app-lab-read.server';
import { appLabImport } from './app-routes.server';
import { labReadPlaces } from './lab-read-places.server';

const MB = 1024 * 1024;
// The live server's own copies: both are dependencies of @react-router/serve, so they are resolved from it.
const fromServe = createRequire(createRequire(import.meta.url).resolve('@react-router/serve/package.json'));
const express = fromServe('express');
const { createRequestHandler } = fromServe('@react-router/express');
const PATHS = {
  'api/lab-import-v2': action,
  'api/app/v1/lab-read': ({ request }: { request: Request }) => appLabRead(request),
  'api/app/v1/lab-import': ({ request }: { request: Request }) => appLabImport(request),
};
let server: Server;
let answer: (() => void) | undefined;

beforeAll(async () => {
  vi.stubEnv('APP_ATTEST_DEV_BYPASS', '1');
  vi.spyOn(console, 'log').mockImplementation(() => {});
  extract.mockImplementation(() => new Promise((resolve) => { answer = () => resolve({ classification: 'other' }); }));
  const routes = Object.fromEntries(Object.entries(PATHS).map(([path, run]) => [path, { id: path, path, module: { action: run } }]));
  const build = { entry: { module: { default: () => new Response() } }, routes, assets: { version: '1', routes: {}, entry: {}, url: '' }, publicPath: '/', assetsBuildDirectory: '', future: {}, ssr: true, isSpaMode: false, prerender: [], routeDiscovery: { mode: 'initial' } };
  server = createServer(express().use(createRequestHandler({ build: build as never, mode: 'production' })));
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
});
afterEach(() => { extract.mockClear(); answer = undefined; });
afterAll(() => { server.closeAllConnections(); server.close(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

/** A lab upload of exactly 1 MB. */
const [open, close] = ['{"pages":[{"type":"image","mimeType":"image/png","content":"', '"}]}'];
const FILE = Buffer.from(open + 'A'.repeat(MB - open.length - close.length) + close);

function send(path: string, length: string) {
  const socket = connect((server.address() as AddressInfo).port, '127.0.0.1');
  let text = '';
  socket.on('data', (part) => { text += part; }).on('error', () => {});
  socket.write(`POST /${path} HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nfly-client-ip: 10.30.0.1\r\nx-app-attest-dev: one\r\n${length}\r\n\r\n`);
  return { socket, text: () => text };
}
const held = (bytes: number) => vi.waitFor(() => expect(labReadPlaces.held()).toBe(bytes), { timeout: 5_000, interval: 5 });
const read = () => vi.waitFor(() => expect(extract).toHaveBeenCalledTimes(1), { timeout: 5_000, interval: 5 });

describe.each(Object.keys(PATHS))('US-12 AC17d over HTTP: %s', (path) => {
  it('a body longer than its stated length is read up to that length', async () => {
    const counts: number[] = [];
    const watch = setInterval(() => counts.push(labReadPlaces.held()), 1);
    const { socket } = send(path, `Content-Length: ${MB}`);
    socket.write(FILE);
    socket.write(Buffer.alloc(24 * MB, 'A'));
    await read();
    expect(extract.mock.calls[0][0][0].content).toHaveLength(MB - open.length - close.length);
    await held(MB);
    await vi.waitFor(() => expect(socket.closed).toBe(true), { timeout: 5_000 });
    clearInterval(watch);
    expect(Math.max(...counts)).toBe(MB);
    answer!();
    await held(0);
    expect(extract).toHaveBeenCalledTimes(1);
  });

  it('a body shorter than its stated length is not read, and its place comes back', async () => {
    const { socket } = send(path, `Content-Length: ${MB}`);
    socket.write(FILE.subarray(0, MB / 2));
    await held(MB);
    socket.end();
    await held(0);
    expect(extract).not.toHaveBeenCalled();
  });

  it('a body with no stated length counts its own size once it has arrived', async () => {
    const { socket, text } = send(path, 'Transfer-Encoding: chunked');
    socket.write(`${MB.toString(16)}\r\n`);
    socket.write(FILE.subarray(0, MB / 2));
    await held(25 * MB);
    socket.write(FILE.subarray(MB / 2));
    socket.write('\r\n0\r\n\r\n');
    await read();
    expect(labReadPlaces.held()).toBe(MB);
    answer!();
    await held(0);
    await vi.waitFor(() => expect(text()).toContain('"success":true'));
    socket.destroy();
  });
});
