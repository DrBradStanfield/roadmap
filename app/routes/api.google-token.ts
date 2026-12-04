import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import * as z from '../../packages/health-core/src/zod-classic';
import { createRateLimiter } from '../lib/rate-limiter';
import { ALLOWED_ORIGINS, BODY_TOO_LARGE, corsHeaders, parseSimpleRequestJson } from '../lib/local-first-route.server';
import { clientKey, type IpKey } from '../lib/ip-key.server';

/**
 * Stateless Google OAuth token exchange for the local-first Drive backend
 * (decision record §14). Google refuses refresh tokens to browser-only apps —
 * the code/refresh exchange requires the client secret, which only this server
 * can hold. This route does exactly one thing: forward the exchange to Google
 * with the secret attached and hand the result straight back to the browser.
 *
 * PRIVACY INVARIANTS — keep these true:
 *  - STORES NOTHING. No DB, no session, no token ever written or logged.
 *  - The refresh token lives in the USER's browser, not here.
 *  - This server never reads the user's Drive (the browser does that directly).
 *
 * Not behind the Shopify app proxy: it serves the GitHub Pages / self-host
 * front door cross-origin, so access control is the CORS allow-list + rate
 * limit. The secret cannot be extracted through it — the endpoint only ever
 * returns tokens for an auth code/refresh token the caller already possesses.
 */

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
// Google gets this long to answer before the exchange fails (US-09 AC31). The
// browser waits longer for this route (drive.ts, issue #977; its test checks).
export const GOOGLE_TIMEOUT_MS = 10_000;

// Generous: a real user exchanges ~once an hour; connects are rare.
const allowRequest = createRateLimiter<IpKey>(30, 60_000, 10 * 60_000, { name: 'google token per IP' });

const bodySchema = z.union([
  z.object({
    grantType: z.literal('code'),
    code: z.string().min(1).max(2048),
    codeVerifier: z.string().min(1).max(256),
    // The URL parser alone, as zod 3's url() was: zod 4's z.url() trims and rewrites
    // its input. Not URL.canParse, which in Node 22.19 starts refusing IDN hosts after
    // a few thousand calls (the optimised path); new URL does not.
    redirectUri: z.string().max(512).refine((uri) => { try { return !!new URL(uri); } catch { return false; } }),
  }),
  z.object({
    grantType: z.literal('refresh'),
    refreshToken: z.string().min(1).max(2048),
  }),
]);

// What a 2xx from Google must hold before it reaches the browser (issue #924):
// never a 200 without an access token or with an expiry that is not a number.
const googleGrantSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().finite(),
  id_token: z.string().optional(),
});

export async function loader({ request }: LoaderFunctionArgs) {
  return Response.json({ error: 'POST only' }, { status: 405, headers: corsHeaders(request) });
}

export async function action({ request }: ActionFunctionArgs) {
  const headers = corsHeaders(request);
  // Defense-in-depth: unreachable under remix-serve (it 405s OPTIONS before
  // route handlers run — see the body-parse comment) but kept in case the
  // server stack ever changes.
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return Response.json({ error: 'POST only' }, { status: 405, headers });

  // Cross-origin callers must be on the allow-list (browsers enforce the CORS
  // response; this server-side check also rejects spoofed/missing origins).
  const origin = request.headers.get('Origin');
  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    return Response.json({ error: 'Origin not allowed' }, { status: 403, headers });
  }

  if (!allowRequest(clientKey(request, 'fly'))) {
    return Response.json({ error: 'Too many requests' }, { status: 429, headers });
  }

  const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_DRIVE_SECRET;
  if (!clientId || !clientSecret) {
    return Response.json({ error: 'Google Drive exchange is not configured' }, { status: 503, headers });
  }

  const body = await parseSimpleRequestJson(request);
  if (body === BODY_TOO_LARGE) return Response.json({ error: 'Request too large' }, { status: 413, headers });
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: 'Invalid input' }, { status: 400, headers });

  const params = new URLSearchParams({ client_id: clientId, client_secret: clientSecret });
  if (parsed.data.grantType === 'code') {
    params.set('grant_type', 'authorization_code');
    params.set('code', parsed.data.code);
    params.set('code_verifier', parsed.data.codeVerifier);
    params.set('redirect_uri', parsed.data.redirectUri);
  } else {
    params.set('grant_type', 'refresh_token');
    params.set('refresh_token', parsed.data.refreshToken);
  }

  const googleRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params,
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  // null = the body never arrived whole (its read passed the deadline) or was
  // not JSON.
  const payload = (await googleRes.json().catch(() => null)) as Record<string, unknown> | null;

  if (!googleRes.ok) {
    // invalid_client, at any 4xx, is this server's own secret or client id gone
    // bad, not the user's grant: 502, so browsers keep their sign-in (US-09 AC47).
    if (googleRes.status < 500 && payload?.error === 'invalid_client') {
      return Response.json({ error: 'exchange_failed', errorDescription: 'server_misconfigured' }, { status: 502, headers });
    }
    // Pass Google's machine-readable error through (e.g. invalid_grant so the
    // client knows to re-auth) — never log it (it can reference the token).
    return Response.json(
      { error: String(payload?.error ?? 'exchange_failed'), errorDescription: String(payload?.error_description ?? '') },
      { status: googleRes.status, headers },
    );
  }

  // A 2xx whose body could not be read is a failed exchange, never a 200
  // without tokens (US-09 AC31). 502, not 400/401: the browser reads those
  // as a revoked refresh token and clears it.
  if (payload === null) {
    return Response.json({ error: 'exchange_failed', errorDescription: 'unreadable_response' }, { status: 502, headers });
  }

  const grant = googleGrantSchema.safeParse(payload);
  if (!grant.success) {
    return Response.json({ error: 'exchange_failed', errorDescription: 'incomplete_response' }, { status: 502, headers });
  }

  // Whitelist the fields the client needs — nothing else passes through.
  return Response.json(
    {
      accessToken: grant.data.access_token,
      refreshToken: grant.data.refresh_token, // present on code exchange only
      expiresIn: grant.data.expires_in,
      // Signed ID token (present when the grant includes openid). The browser
      // forwards it to the reminders opt-in as proof of the verified email —
      // this endpoint still stores nothing.
      idToken: grant.data.id_token,
    },
    { headers },
  );
}
