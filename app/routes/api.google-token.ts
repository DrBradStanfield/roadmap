import { type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import * as z from '../../packages/health-core/src/zod-classic';
import { createRateLimiter } from '../lib/rate-limiter';
import { crossOriginJsonRoute, crossOriginPostOnly } from '../lib/local-first-route.server';
import { clientKey, type IpKey } from '../lib/ip-key.server';

// Only this server can hold the client secret. Never store or log tokens or read the user's Drive.
// The refresh token lives in the browser. Cross-origin access relies on the CORS allow-list and rate limit.

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
// The browser must wait longer than Google's deadline here.
export const GOOGLE_TIMEOUT_MS = 10_000;

const allowRequest = createRateLimiter<IpKey>(30, 60_000, 10 * 60_000, { name: 'google token per IP' });

const bodySchema = z.union([
  z.object({
    grantType: z.literal('code'),
    code: z.string().min(1).max(2048),
    codeVerifier: z.string().min(1).max(256),
    // Zod 4's z.url() trims and rewrites its input.
    // Node 22.19's URL.canParse can refuse IDN hosts after a few thousand calls.
    redirectUri: z.string().max(512).refine((uri) => { try { return !!new URL(uri); } catch { return false; } }),
  }),
  z.object({
    grantType: z.literal('refresh'),
    refreshToken: z.string().min(1).max(2048),
  }),
]);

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
  const payload = (await googleRes.json().catch(() => null)) as Record<string, unknown> | null;

  if (!googleRes.ok) {
    // invalid_client means this server's credentials failed. Return 502 so browsers keep their sign-in.
    if (googleRes.status < 500 && payload?.error === 'invalid_client') {
      return json({ error: 'exchange_failed', errorDescription: 'server_misconfigured' }, 502);
    }
    // Never log Google's error. It can reference the token.
    return json(
      { error: String(payload?.error ?? 'exchange_failed'), errorDescription: String(payload?.error_description ?? '') },
      googleRes.status,
    );
  }

  // The browser reads 400/401 as a revoked refresh token and clears it. Use 502 for unreadable grants.
  if (payload === null) {
    return json({ error: 'exchange_failed', errorDescription: 'unreadable_response' }, 502);
  }

  const grant = googleGrantSchema.safeParse(payload);
  if (!grant.success) {
    return json({ error: 'exchange_failed', errorDescription: 'incomplete_response' }, 502);
  }

  return json({
    accessToken: grant.data.access_token,
    refreshToken: grant.data.refresh_token, // Present on code exchange only.
    expiresIn: grant.data.expires_in,
    // The browser forwards the signed ID token to reminders opt-in as proof of the verified email.
    idToken: grant.data.id_token,
  });
}
