// Localhost is NEVER an approved origin here, in Google OAuth, in Dropbox redirect URIs
// or in any future allow-list. Keep this module free of Shopify session dependencies.

export const ALLOWED_ORIGINS = new Set([
  'https://drbradstanfield.github.io',
  'https://drstanfield.com',
]);

import crypto from 'node:crypto';
import type { ZodType } from '../../packages/health-core/src/zod-classic';
import { cappedBody, SMALL_BODY_CAP } from './capped-body.server';

// Reject stale Shopify requests as replays.
const PROXY_TIMESTAMP_WINDOW_SECONDS = 10 * 60;

// Any non-browser client can forge Origin. Require the Shopify signature for paid AI calls.
// Shopify sends each of its own params once, so a second copy is a forgery.
const SHOPIFY_PROXY_PARAMS = ['logged_in_customer_id', 'path_prefix', 'shop', 'signature', 'timestamp'];

export function verifyAppProxySignature(request: Request, nowSeconds = Date.now() / 1000): boolean {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) return false;
  const url = new URL(request.url);
  if (SHOPIFY_PROXY_PARAMS.some((k) => url.searchParams.getAll(k).length > 1)) return false;
  const signature = url.searchParams.get('signature');
  if (!signature || !/^[0-9a-f]{64}$/.test(signature)) return false;

  // Number() also accepts leading zeros, exponents and padding.
  const rawTs = url.searchParams.get('timestamp') ?? '';
  if (!/^[1-9]\d{0,11}$/.test(rawTs)) return false;
  const ts = Number(rawTs);
  if (!(Math.abs(nowSeconds - ts) < PROXY_TIMESTAMP_WINDOW_SECONDS)) return false;

  const params = new Map<string, string[]>();
  for (const [k, v] of url.searchParams) {
    if (k === 'signature') continue;
    const list = params.get(k) ?? [];
    list.push(v);
    params.set(k, list);
  }
  const message = [...params.keys()]
    .sort()
    .map((k) => `${k}=${params.get(k)!.join(',')}`)
    .join('');
  // Shopify joins sorted pairs without separators. Re-splitting the same signed message
  // can hide a forged id or make an old timestamp read as fresh.
  if (SHOPIFY_PROXY_PARAMS.some((k) => message.split(`${k}=`).length > 2)) return false;
  const digest = crypto.createHmac('sha256', secret).update(message).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(digest), Buffer.from(signature));
}

// The proxy maps the whole app root. Redirects that copy the query into Location
// can hand anyone a freshly signed query. Admin launches use `hmac`.
export function refuseAppProxyRequest(request: Request): void {
  if (new URL(request.url).searchParams.has('signature')) {
    throw new Response('Not Found', { status: 404 });
  }
}

// The HMAC proves Shopify signed the query. A direct caller with a valid query can still
// supply X-Forwarded-For and steer its rate limit bucket.
export function getClientIp(request: Request, trust: 'fly' | 'shopify'): string {
  const flyIp = request.headers.get('fly-client-ip')?.trim() || '';
  if (trust === 'shopify') {
    const hops = (request.headers.get('x-forwarded-for') ?? '')
      .split(',')
      .map((hop) => hop.trim())
      .filter(Boolean);
    if (flyIp) {
      // Behind Shopify, Fly sees Shopify's egress. The shopper is one hop to its left.
      // Trust the Fly hop only last or second to last. Earlier entries may be caller-supplied.
      const n = hops.length;
      const anchor = hops[n - 2] === flyIp ? n - 2 : hops[n - 1] === flyIp ? n - 1 : -1;
      const shopper = anchor > 0 ? hops[anchor - 1] : undefined;
      if (shopper) return shopper;
    } else if (hops.length === 1) {
      return hops[0]; // Local dev only. A single hop is forgeable.
    }
  }
  return flyIp || 'unknown';
}

export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('Origin') ?? '';
  if (!ALLOWED_ORIGINS.has(origin)) return { Vary: 'Origin' };
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export const BODY_TOO_LARGE = Symbol('body too large');

// Clients send text/plain to avoid a preflight. remix-serve answers OPTIONS
// with 405 before route handlers run.
export async function parseSimpleRequestJson(request: Request, cap = SMALL_BODY_CAP): Promise<unknown> {
  const text = await cappedBody(request, cap);
  if (text === null) return BODY_TOO_LARGE;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function crossOriginPostOnly(request: Request) {
  return Response.json({ error: 'POST only' }, { status: 405, headers: corsHeaders(request) });
}

export async function crossOriginJsonRoute<Input, Context extends object & { then?: never }>(
  request: Request, schema: ZodType<Input>, admit: (error: (status: number, message: string) => Response) => Context | Response | Promise<Context | Response>,
) {
  const headers = corsHeaders(request);
  const json = (body: object, status = 200) => Response.json(body, { status, headers });
  const error = (status: number, message: string) => json({ error: message }, status);
  // Keep OPTIONS for servers that forward preflights to the action.
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return error(405, 'POST only');
  // A non-browser client can forge an allowed Origin.
  const origin = request.headers.get('Origin');
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return error(403, 'Origin not allowed');

  const context = await admit(error);
  if (context instanceof Response) return context;
  const body = await parseSimpleRequestJson(request);
  if (body === BODY_TOO_LARGE) return error(413, 'Request too large');
  const parsed = schema.safeParse(body);
  if (!parsed.success) return error(400, 'Invalid input');
  return { json, input: parsed.data, context, error };
}
