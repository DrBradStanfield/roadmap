import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tooManyAnswer } from '../../packages/health-core/src/upload-failure';
import { action, loader } from '../routes/api.lab-import-v2';
import { appLimits } from './app-gate.server';
import { appLabRead } from './app-lab-read.server';
import { machineFiles } from './rate-limiter';

vi.mock('../shopify.server', () => ({}));
vi.mock('./local-first-route.server', async original => ({
  ...await original<object>(), verifyAppProxySignature: () => true,
}));
vi.mock('./cron-helpers.server', async original => ({ ...await original<object>(), sleep: vi.fn() }));
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

const ok = () => Response.json({ content: [{ type: 'text', text: JSON.stringify({
  classification: 'lab_report', reportDate: null, values: [], additionalValues: [], document: null,
}) }], usage: { input_tokens: 1, output_tokens: 1 } });
const model = vi.fn(ok);
let id = 0;
beforeEach(() => {
  id++;
  machineFiles.reset();
  vi.stubEnv('APP_ATTEST_DEV_BYPASS', '1');
  vi.stubEnv('ANTHROPIC_API_KEY', 'test-key-placeholder');
  vi.stubGlobal('fetch', model.mockReset().mockImplementation(ok));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe.each(['web', 'iPhone'])('US-82 AC9 %s', surface => {
  const headers = () => ({ 'fly-client-ip': '10.7.0.' + id, 'x-app-attest-dev': 'device-' + id });
  async function send(inbox?: unknown) {
    const request = new Request('https://example.test/', {
      method: 'POST', headers: headers(), body: JSON.stringify({ pages: [{ type: 'text', content: 'x' }], inbox }),
    });
    const res = surface === 'web' ? await action({ request } as never) : await appLabRead(request);
    if (surface === 'iPhone' && res.ok) {
      expect(await res.text()).toContain('"status":200');
      return 200;
    }
    if (res.status !== 429) return res.status;
    const answer = await res.json();
    const { code } = tooManyAnswer.parse(answer);
    if (code === 'inbox_limit') expect(answer.error).toContain('Daily Inbox limit reached');
    return code;
  }

  it('charges one file on server retry and allows twenty Inbox reads independent of hand uploads', async () => {
    expect(await send()).toBe(200);
    model.mockImplementationOnce(() => Response.json({ type: 'error', error: { type: 'rate_limit_error' } }, { status: 429 }));
    const left = machineFiles.remaining('machine');
    for (let i = 0; i < 20; i++) expect(await send(true)).toBe(200);
    expect(model).toHaveBeenCalledTimes(22);
    expect(await send(true)).toBe('inbox_limit');
    expect(machineFiles.remaining('machine')).toBe(left - 20);
    expect(await send()).toBe(200);
  });

  it.each([false, 'true', null])('rejects marker %j', async marker => {
    expect(await send(marker)).toBe(400);
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps the last shared machine file for hand upload', async () => {
    machineFiles.take('machine', machineFiles.remaining('machine') - 1);
    expect(await send(true)).toBe('inbox_limit');
    expect(await send()).toBe(200);
  });

  if (surface === 'iPhone') it('keeps the last dev bypass read for hand upload', async () => {
    appLimits.dev.lab.take('device-' + id, 29);
    expect(await send(true)).toBe('inbox_limit');
    expect(await send()).toBe(200);
  });

  if (surface === 'web') it('keeps the last IP file and preserves the manual limit code', async () => {
    for (let i = 0; i < 199; i++) expect(await send()).toBe(200);
    expect(await send(true)).toBe('inbox_limit');
    const request = new Request('https://example.test/', { headers: headers() });
    expect(await (await loader({ request } as never)).json()).toMatchObject({ remaining: 1 });
    expect(await send()).toBe(200);
    expect(await send()).toBe('daily_limit');
  });
});
