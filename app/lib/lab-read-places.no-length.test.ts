/** US-12 AC17d: one warning for a process when a lab upload states no length. The model call is mocked: no spend. */
import { beforeEach, expect, it, vi } from 'vitest';

type Processor = (event: object) => object | null;
const events: Array<object | null> = [];
vi.mock('@sentry/react-router', () => {
  let processor: Processor = (e) => e;
  return {
    captureException: vi.fn(),
    startNewTrace: (run: () => void) => run(),
    withScope: (run: (scope: object) => void) => run({ addEventProcessor: (p: Processor) => { processor = p; } }),
    captureMessage: (message: string, o: object) => {
      events.push(processor({ message, ...o, request: { url: 'https://example.test', headers: { 'fly-client-ip': '10.0.0.1' } }, user: { id: 'x' }, breadcrumbs: [{}], tags: { url: 'x' }, extra: { bytes: 1 } }));
    },
  };
});
vi.mock('../shopify.server', () => ({ authenticate: { public: { appProxy: vi.fn() } } }));
vi.mock('../routes/api.chat', () => ({ action: vi.fn() }));
vi.mock('./anthropic.server', async (original) => ({ ...await original<object>(), extractOrClassify: async () => ({ classification: 'other' }) }));
vi.mock('./local-first-route.server', async (original) => ({ ...await original<object>(), verifyAppProxySignature: () => true }));

const UPLOAD = JSON.stringify({ pages: [{ type: 'image', content: 'AAAA', mimeType: 'image/png' }] });
type Send = (stated: boolean) => Promise<void>;

/** The three routes in a fresh process: every module is loaded again. */
async function routes(): Promise<Record<string, Send>> {
  vi.resetModules();
  const { action } = await import('../routes/api.lab-import-v2');
  const { appLabRead } = await import('./app-lab-read.server');
  const { appLabImport } = await import('./app-routes.server');
  const run = (path: string, route: (request: Request) => unknown): Send => async (stated) => {
    const headers: Record<string, string> = { 'fly-client-ip': '10.40.0.1' };
    if (path.includes('/app/')) headers['x-app-attest-dev'] = 'one';
    if (stated) headers['content-length'] = String(UPLOAD.length);
    // The router matches a path in any case.
    const res = await route(new Request(`https://example.test${path.toUpperCase()}?file=x`, { method: 'POST', headers, body: UPLOAD })) as Response;
    expect(res.status).toBe(200);
    await res.text();
  };
  return {
    'lab-import-v2': run('/api/lab-import-v2', (request) => action({ request } as never)),
    'lab-read': run('/api/app/v1/lab-read', (request) => appLabRead(request)),
    'lab-import': run('/api/app/v1/lab-import', (request) => appLabImport(request)),
  };
}

beforeEach(() => {
  events.length = 0;
  vi.stubEnv('APP_ATTEST_DEV_BYPASS', '1');
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

it.each(['lab-import-v2', 'lab-read', 'lab-import'])('US-12 AC17d: %s warns once for a process, with the route\'s name only', async (first) => {
  const send = await routes();
  for (const route of Object.values(send)) await route(true);
  expect(events).toEqual([]);
  await send[first](false);
  for (let i = 0; i < 3; i++) for (const route of Object.values(send)) await route(false);
  expect(JSON.parse(JSON.stringify(events))).toEqual([{
    message: 'Lab upload with no stated length', level: 'warning', fingerprint: ['lab-upload-no-stated-length'], contexts: {}, tags: { route: first },
  }]);
}, 60_000);
