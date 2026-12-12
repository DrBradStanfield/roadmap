import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import * as z from '../../packages/health-core/src/zod-classic';
import { createRateLimiter } from '../lib/rate-limiter';
import { crossOriginJsonRoute, crossOriginPostOnly } from '../lib/local-first-route.server';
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
  return crossOriginPostOnly(request);
}

export async function action({ request }: ActionFunctionArgs) {
  const route = await crossOriginJsonRoute(request, bodySchema, error => {
    if (!allowRequest(clientKey(request, 'fly'))) return error(429, 'Too many requests');
    const clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_DRIVE_SECRET;
    if (!clientId || !clientSecret) return error(503, 'Google Drive exchange is not configured');
    return { clientId, clientSecret };
  });
  if (route instanceof Response) return route;
  const { json, input, context: { clientId, clientSecret } } = route;

  const params = new URLSearchParams({ client_id: clientId, client_secret: clientSecret });
  if (input.grantType === 'code') {
    params.set('grant_type', 'authorization_code');
    params.set('code', input.code);
    params.set('code_verifier', input.codeVerifier);
    params.set('redirect_uri', input.redirectUri);
  } else {
    params.set('grant_type', 'refresh_token');
    params.set('refresh_token', input.refreshToken);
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
      return json({ error: 'exchange_failed', errorDescription: 'server_misconfigured' }, 502);
    }
    // Pass Google's machine-readable error through (e.g. invalid_grant so the
    // client knows to re-auth) — never log it (it can reference the token).
    return json(
      { error: String(payload?.error ?? 'exchange_failed'), errorDescription: String(payload?.error_description ?? '') },
      googleRes.status,
    );
  }

  // A 2xx whose body could not be read is a failed exchange, never a 200
  // without tokens (US-09 AC31). 502, not 400/401: the browser reads those
  // as a revoked refresh token and clears it.
  if (payload === null) {
    return json({ error: 'exchange_failed', errorDescription: 'unreadable_response' }, 502);
  }

  const grant = googleGrantSchema.safeParse(payload);
  if (!grant.success) {
    return json({ error: 'exchange_failed', errorDescription: 'incomplete_response' }, 502);
  }

  // Whitelist the fields the client needs — nothing else passes through.
  return json({
    accessToken: grant.data.access_token,
    refreshToken: grant.data.refresh_token, // present on code exchange only
    expiresIn: grant.data.expires_in,
    // Signed ID token (present when the grant includes openid). The browser
    // forwards it to the reminders opt-in as proof of the verified email —
    // this endpoint still stores nothing.
    idToken: grant.data.id_token,
  });
}
