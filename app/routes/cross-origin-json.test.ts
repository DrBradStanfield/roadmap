import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from '../../packages/health-core/src/zod-classic';
import { crossOriginJsonRoute } from '../lib/local-first-route.server';
import * as google from './api.google-token';
import * as reminders from './api.reminders-v2';

vi.mock('../lib/supabase-client.server', () => ({ supabaseAdmin: null }));
vi.mock('../lib/supabase-guest.server', () => ({ hashClientIp: (ip: string) => `h:${ip}` }));

const origin = 'https://drstanfield.com';
const cors = {
  'access-control-allow-origin': origin,
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'Content-Type',
  'access-control-max-age': '86400',
  vary: 'Origin',
};

afterEach(() => vi.unstubAllEnvs());

describe.each([
  { name: 'Google', route: google, limit: 30 },
  { name: 'reminders', route: reminders, limit: 20 },
])('US-64 AC46 / US-09 AC25: $name', ({ route, limit }) => {
  it('checks method and origin before limits, then configuration before the body', async () => {
    vi.stubEnv('GOOGLE_DRIVE_CLIENT_ID', 'test-client');
    vi.stubEnv('GOOGLE_DRIVE_SECRET', 'test-secret');
    async function check(method: string, from: string | undefined, status: number, error: string, length = '65537') {
      const request = new Request('https://example.test/api', {
        method, headers: { ...(from && { Origin: from }), 'fly-client-ip': '192.0.2.57', 'Content-Length': length },
        body: method === 'POST' ? '{' : undefined,
      });
      const handle = method === 'GET' ? route.loader : route.action;
      const res = await handle({ request } as never);
      expect(res.status).toBe(status);
      expect(await res.text()).toBe(error ? JSON.stringify({ error }) : '');
      expect(Object.fromEntries(res.headers)).toEqual({
        ...(from === origin ? cors : { vary: 'Origin' }),
        ...(error && { 'content-type': 'application/json' }),
      });
      expect(request.bodyUsed).toBe(status === 400);
    }
    await check('GET', origin, 405, 'POST only');
    await check('OPTIONS', origin, 204, '');
    await check('PUT', 'http://localhost:3000', 405, 'POST only');
    for (const denied of ['http://localhost:3000', 'https://microvitamin.com', 'null', 'https://drstanfield.com.evil.example', undefined]) {
      await check('POST', denied, 403, 'Origin not allowed');
    }
    await check('POST', origin, 400, 'Invalid input', '1');
    for (let i = 1; i < limit - 1; i++) await check('POST', origin, 413, 'Request too large');
    vi.stubEnv('GOOGLE_DRIVE_SECRET', undefined);
    if (route === google) await check('POST', origin, 503, 'Google Drive exchange is not configured');
    else await check('POST', origin, 413, 'Request too large');
    await check('POST', origin, 429, 'Too many requests');
  });
});

it('US-64 AC46 / US-09 AC25: the shared route returns only the validated fields in a CORS reply', async () => {
  const request = new Request('https://example.test/api', {
    method: 'POST', headers: { Origin: origin }, body: '{"op":"update","extra":"ignored"}',
  });
  const route = await crossOriginJsonRoute(request, z.object({ op: z.literal('update') }), () => ({ admitted: 1 }));
  if (route instanceof Response) throw new Error('Expected an accepted request');
  expect(route.context).toEqual({ admitted: 1 });
  const res = route.json(route.input);
  expect(res.status).toBe(200);
  expect(Object.fromEntries(res.headers)).toEqual({ ...cors, 'content-type': 'application/json' });
  expect(await res.text()).toBe('{"op":"update"}');
});

it('US-09 AC25: an async admit that refuses still refuses', async () => {
  const request = new Request('https://example.test/api', { method: 'POST', headers: { Origin: origin }, body: '{"op":"update"}' });
  const route = await crossOriginJsonRoute(request, z.object({ op: z.literal('update') }), async error => error(429, 'Too many requests'));
  expect(route).toBeInstanceOf(Response);
  expect((route as Response).status).toBe(429);
});
