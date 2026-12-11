/**
 * US-12: the website's lab read is a paid model call, and Shopify's app-proxy
 * signature is its only gate. `api.lab-import-v2.test.ts` stubs the verifier to
 * pass, so this file runs the REAL `verifyAppProxySignature`: a request
 * without a signature is refused before any read, and the same request signed
 * gets through. Deleting the gate call in either handler fails a test here.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const extractOrClassify = vi.fn();

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('../lib/anthropic.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  extractOrClassify: (...a: unknown[]) => extractOrClassify(...(a as [])),
}));

import { action, loader } from './api.lab-import-v2';
import { proxyPairs, signedQuery, TEST_PROXY_SECRET } from '../lib/app-proxy.test-helpers';

process.env.SHOPIFY_API_SECRET = TEST_PROXY_SECRET;

const URL = 'https://health-tool-app.fly.dev/api/lab-import-v2';
const PAGES = [{ type: 'image', content: 'AAAA', mimeType: 'image/png' }];
const read = (query: string, ip: string) => new Request(`${URL}${query}`, {
  method: 'POST', headers: { 'fly-client-ip': ip }, body: JSON.stringify({ pages: PAGES }),
});
const preflight = (query: string) => new Request(`${URL}${query}`, { headers: { 'fly-client-ip': '10.9.0.3' } });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('US-12: the lab read calls the real app-proxy signature check', () => {
  it('POST without a signature is 403 and reads nothing; signed, the same body is read', async () => {
    const unsigned = await action({ request: read('', '10.9.0.1') } as never);
    expect(unsigned.status).toBe(403);
    expect(extractOrClassify).not.toHaveBeenCalled();

    extractOrClassify.mockResolvedValueOnce({ classification: 'other' });
    const signed = await action({ request: read(signedQuery(proxyPairs('')), '10.9.0.2') } as never);
    expect(signed.status).toBe(200);
    expect(extractOrClassify).toHaveBeenCalledTimes(1);
  });

  it('GET without a signature is 403; signed, it answers the quota', async () => {
    expect((await loader({ request: preflight('') } as never)).status).toBe(403);
    const signed = await loader({ request: preflight(signedQuery(proxyPairs(''))) } as never);
    expect(signed.status).toBe(200);
    expect(await signed.json()).toMatchObject({ allowed: true });
  });
});
