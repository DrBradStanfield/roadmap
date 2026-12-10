/**
 * US-52 AC4f at the route: the lab upload's per-IP quota map is bounded, and a full map never
 * turns a NEW caller away. While the machine's file cap is spent, every upload is refused and
 * no IP is charged, so refused uploads leave the map alone; once the cap resets, a new IP is
 * served with the map full. The machine cap still refuses at its number. The map is built with
 * a bound of 3 here (the factory, wrapped), so the test does not need 50,000 callers.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
vi.mock('../lib/anthropic.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  extractOrClassify: vi.fn(async () => ({ classification: 'other' })),
}));
vi.mock('../lib/local-first-route.server', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  verifyAppProxySignature: () => true,
}));
vi.mock('../lib/rate-limiter', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/rate-limiter')>();
  return { ...real, createQuotaCounter: (...[limit, windowMs, cleanupMs, options]: Parameters<typeof real.createQuotaCounter>) => real.createQuotaCounter(limit, windowMs, cleanupMs, { ...options, maxKeys: 3 }) };
});

import { machineFiles } from '../lib/rate-limiter';
import { action, loader } from './api.lab-import-v2';

const PAGES = [{ type: 'image', content: 'AAAA', mimeType: 'image/png' }];

const upload = (ip: string) => action({
  request: new Request('https://health-tool-app.fly.dev/api/lab-import-v2', {
    method: 'POST', headers: { 'fly-client-ip': ip }, body: JSON.stringify({ pages: PAGES }),
  }),
} as never);

const remaining = async (ip: string) => (await (await loader({
  request: new Request('https://health-tool-app.fly.dev/api/lab-import-v2', { headers: { 'fly-client-ip': ip } }),
} as never)).json()).remaining;

beforeEach(() => {
  machineFiles.reset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('US-52 AC4f: the lab upload quota with a full map', () => {
  it('serves a new IP after the machine cap resets; refused uploads took no place in the map', async () => {
    const served = ['10.8.0.1', '10.8.0.2', '10.8.0.3'];
    for (const ip of served) expect((await upload(ip)).status).toBe(200); // the map is full
    machineFiles.take('machine', machineFiles.remaining('machine')); // the machine cap is spent
    for (const ip of ['10.8.0.4', '10.8.0.5', '10.8.0.6']) expect((await upload(ip)).status).toBe(429);
    for (const ip of served) expect(await remaining(ip)).toBe(199); // still in the map, not pushed out
    machineFiles.reset();
    const res = await upload('10.8.0.7');
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);
  });

  it('the machine cap still refuses at its number with the map full', async () => {
    for (const ip of ['10.8.1.1', '10.8.1.2', '10.8.1.3']) expect((await upload(ip)).status).toBe(200);
    machineFiles.take('machine', machineFiles.remaining('machine'));
    expect((await upload('10.8.1.4')).status).toBe(429);
  });
});
