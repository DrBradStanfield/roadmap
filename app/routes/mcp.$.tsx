// Never log a request URL. Query strings can contain code and state.
import crypto from 'node:crypto';
import { sameBytes } from '../lib/crypto-compare.server';
import { type ActionFunctionArgs, type LoaderFunctionArgs } from 'react-router';
import { clientKey, scopedKey } from '../lib/ip-key.server';
import { cappedBody } from '../lib/capped-body.server';
import { mcpClientLabel, mcpEndpoint, originRejected } from '../lib/mcp.server';
import { recordServerEvent } from '../lib/product-events.server';
import { type AuthorizeRequest, checkAuthorize, sealState, verifyPkce } from '../lib/mcp-authorize.server';
import {
  redirectMatches,
  registerClient,
  registrationRefused,
  resolveClient,
  type ClientMiss,
  type McpClientLabel,
} from '../lib/mcp-clients.server';
import { isMcpEnabled, issuer } from '../lib/mcp-config.server';
import { allowAuthorize, allowRateLimitEvent, allowSignInEventFrom, allowTokenFrom, claimCode, CODE_LIFETIME_SECONDS, grantLive, issueTokens, STATE_LIFETIME_SECONDS, type CodePayload, type Grant, type RefreshPayload, type StatePayload } from '../lib/mcp-grants.server';
import {
  availableProviders,
  isProvider,
  providerAuthorizeUrl,
  providerExchange,
  providerLabel,
  providerTag,
} from '../lib/mcp-providers.server';
import { rotateRefresh, rotationEnabled } from '../lib/mcp-rotation.server';
import { packSealed, unpackSealed } from '../lib/mcp-seal.server';
import { reviewerClient, reviewerFailures, reviewerGeneration, reviewerLoginMatches, reviewerOffered } from '../lib/mcp-reviewer.server';
import type { McpOAuthDetail, McpOAuthReason } from '../../packages/health-core/src/product-events';
import { consentPage, html, htmlError, NO_STORE, page } from '../lib/mcp-pages.server';

/** Sealed state rides in this cookie while the provider gets a 32-byte nonce:
 *  binds callback to this browser and avoids Dropbox's 500-byte `state` limit. */
const STATE_COOKIE = '__Host-mcp-state';
const STATE_COOKIE_ATTRS = 'Secure; HttpOnly; SameSite=Lax; Path=/';
const CLEAR_STATE_COOKIE = `${STATE_COOKIE}=; ${STATE_COOKIE_ATTRS}; Max-Age=0`;

// Never log raw client_id, redirect_uri or state. All three are caller-chosen text.
function authorizeRefused(reason: McpOAuthReason, client: McpClientLabel, detail?: McpOAuthDetail): void {
  void recordServerEvent('mcp_authorize_refused', { client, reason, detail });
}

function connectFailed(reason: McpOAuthReason, grant?: { clientId: string; provider?: string }, detail?: McpOAuthDetail): void {
  void recordServerEvent('mcp_connect_failed', {
    ...(grant ? { client: mcpClientLabel(grant.clientId) } : {}),
    // Even sealed provider names must match the counter’s closed vocabulary.
    ...(grant && isProvider(grant.provider) ? { provider: providerTag(grant.provider) } : {}),
    reason,
    detail,
  });
}

const sealMiss = (sent: string | null | undefined) => (sent ? 'unseal-failed' : 'missing') satisfies McpOAuthDetail;

function notFound(): Response {
  return new Response('Not found', { status: 404 });
}

function oauthError(error: string, description: string, status = 400): Response {
  return Response.json({ error, error_description: description }, { status, headers: NO_STORE });
}

function tooLarge(): Response {
  return oauthError('invalid_request', 'That request body is too large', 413);
}

function redirectTo(location: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 302, headers: { Location: location, ...NO_STORE, ...headers } });
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

function sameNonce(returned: string, expected: string): boolean {
  return sameBytes(Buffer.from(returned, 'utf8'), Buffer.from(expected, 'utf8'));
}

function segment(params: Record<string, string | undefined>): string {
  return (params['*'] ?? '').replace(/^\/+|\/+$/g, '');
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  if (!isMcpEnabled()) return notFound();
  if (originRejected(request)) return new Response('Forbidden', { status: 403 });
  const path = segment(params);
  const url = new URL(request.url);

  if (path === '') return mcpEndpoint(request);
  if (path === 'authorize') return authorizeScreen(request, url);
  if (path === 'callback') return providerCallback(request, url);
  return notFound();
}

/** Required by the MCP spec: prevents a confused-deputy attack where another client
 *  rides an existing upstream session on our static provider client id. */
async function authorizeScreen(request: Request, url: URL): Promise<Response> {
  if (!url.searchParams.get('client_id')) {
    return html(page('Start from your assistant', '<p class="lede">This page opens when you connect Health by Dr Brad from your assistant. Go back to your assistant and press Connect.</p>'));
  }
  const who = mcpClientLabel(url.searchParams.get('client_id') ?? '');
  // Rate-limit before resolveClient, which may fetch a caller-chosen CIMD URL.
  const ip = clientKey(request, 'fly');
  if (!allowAuthorize(ip)) {
    if (allowRateLimitEvent(ip)) authorizeRefused('rate-limited', who);
    return new Response('Too many requests', { status: 429 });
  }
  const providers = availableProviders();
  if (providers.length === 0) {
    authorizeRefused('no-provider', who);
    return oauthError('temporarily_unavailable', 'No storage provider is configured', 503);
  }

  const miss: ClientMiss = {};
  const client = await resolveClient(url.searchParams.get('client_id') ?? '', Date.now(), miss);
  // Never redirect an unknown client (prevents open redirect).
  if (!client) {
    authorizeRefused('unknown-client', who, miss.detail);
    return htmlError('We do not recognise the app that sent you here.');
  }

  const checked = checkAuthorize(url.searchParams, client);
  if (!checked.ok) {
    authorizeRefused(checked.reason, who, checked.detail);
    if (!checked.redirectable) return htmlError('That sign-in link is malformed.');
    const back = new URL(url.searchParams.get('redirect_uri') ?? '');
    back.searchParams.set('error', checked.error);
    back.searchParams.set('error_description', checked.description);
    back.searchParams.set('iss', issuer());
    const state = url.searchParams.get('state');
    if (state) back.searchParams.set('state', state);
    return redirectTo(back.toString());
  }

  void recordServerEvent('mcp_authorize_shown', { client: who });
  return html(consentFor(checked.request));
}

// Seal the provider choice so editing a form field cannot change it inside the blob.
function consentFor(request: AuthorizeRequest, error?: string): string {
  const offers = availableProviders().map((provider) => ({
    provider,
    state: sealState(request, provider, Date.now()),
  }));
  return consentPage(request.client, offers, error);
}

async function providerCallback(request: Request, url: URL): Promise<Response> {
  // Without the consent cookie there is no trusted redirect destination.
  const held = readCookie(request, STATE_COOKIE);
  const state = held ? unpackSealed<StatePayload>('state', held) : null;
  if (!state) {
    if (allowSignInEventFrom(request)) connectFailed('no-cookie', undefined, sealMiss(held));
    return htmlError('That sign-in did not start here, or it took too long. Please start again from your assistant.');
  }
  const clear = { 'Set-Cookie': CLEAR_STATE_COOKIE };
  if (!state.nonce || !sameNonce(url.searchParams.get('state') ?? '', state.nonce)) {
    if (allowSignInEventFrom(request)) connectFailed('nonce-mismatch', state);
    return htmlError('That sign-in could not be matched to this browser. Please start again from your assistant.', clear);
  }

  const denied = url.searchParams.get('error');
  const code = url.searchParams.get('code');
  const back = clientReturn(state);

  if (denied || !code) {
    if (allowSignInEventFrom(request)) connectFailed('provider-denied', state);
    back.searchParams.set('error', 'access_denied');
    return redirectTo(back.toString(), clear);
  }

  const refreshToken = await providerExchange(state.provider, code);
  if (!refreshToken) {
    if (allowSignInEventFrom(request)) connectFailed('exchange-failed', state);
    back.searchParams.set('error', 'server_error');
    back.searchParams.set('error_description', `${providerLabel(state.provider)} would not complete the connection`);
    return redirectTo(back.toString(), clear);
  }

  return redirectTo(mintClientCode(request, state, { rt: refreshToken }), clear);
}

function clientReturn(state: StatePayload): URL {
  const back = new URL(state.redirectUri);
  back.searchParams.set('iss', issuer());
  if (state.clientState) back.searchParams.set('state', state.clientState);
  return back;
}

function mintClientCode(request: Request, state: StatePayload, grant: Grant): string {
  const payload: CodePayload = {
    clientId: state.clientId,
    provider: state.provider,
    redirectUri: state.redirectUri,
    codeChallenge: state.codeChallenge,
    ...grant,
    jti: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + CODE_LIFETIME_SECONDS,
  };
  const back = clientReturn(state);
  back.searchParams.set('code', packSealed('code', state.clientId, payload));
  // Counts codes minted. Redemption can still fail at /token.
  if (allowSignInEventFrom(request)) void recordServerEvent('mcp_connect', {
    client: mcpClientLabel(state.clientId),
    provider: providerTag(state.provider),
    ...(grant.rv === undefined ? {} : { via: 'reviewer' as const }),
  });
  return back.toString();
}

export async function action({ request, params }: ActionFunctionArgs) {
  if (!isMcpEnabled()) return notFound();
  if (originRejected(request)) return new Response('Forbidden', { status: 403 });
  const path = segment(params);

  if (path === '') return mcpEndpoint(request);
  if (path === 'authorize') return consentGiven(request);
  if (path === 'token') return tokenEndpoint(request);
  if (path === 'register') return registerEndpoint(request);
  return notFound();
}

async function consentGiven(request: Request): Promise<Response> {
  const body = await cappedBody(request);
  if (body === null) return tooLarge();
  const form = new URLSearchParams(body);
  const state = unpackSealed<StatePayload>('state', form.get('state') ?? '');
  if (!state) {
    if (allowSignInEventFrom(request)) connectFailed('state-expired');
    return htmlError('That sign-in took too long. Please start again from your assistant.');
  }
  const who = mcpClientLabel(state.clientId);
  if (!isProvider(state.provider) || !availableProviders().includes(state.provider)) {
    if (allowSignInEventFrom(request)) connectFailed('provider-unavailable', state);
    return htmlError('That storage provider is not available here. Please start again from your assistant.');
  }
  if (form.get('reviewer') === '1') return reviewerSignIn(request, form, state);
  if (allowSignInEventFrom(request)) void recordServerEvent('mcp_consent_posted', { client: who, provider: providerTag(state.provider) });

  const nonce = crypto.randomBytes(32).toString('base64url');
  const sealed = packSealed('state', state.clientId, { ...state, nonce });
  return redirectTo(providerAuthorizeUrl(state.provider, nonce), {
    // Keep the cookie alive through seal expiry so telemetry can distinguish a missing cookie.
    'Set-Cookie': `${STATE_COOKIE}=${sealed}; ${STATE_COOKIE_ATTRS}; Max-Age=${STATE_LIFETIME_SECONDS}`,
  });
}

// Never log or echo submitted credentials. The password protects access. The limiter only stops noise.
function reviewerSignIn(request: Request, form: URLSearchParams, state: StatePayload): Response {
  const generation = reviewerGeneration();
  const client = reviewerClient(state.clientId);
  if (!client || !generation || !reviewerOffered(state.clientId, state.provider)) {
    return htmlError('That sign-in is not available here. Please start again from your assistant.');
  }
  const ip = clientKey(request, 'fly');
  const retry = (reason: 'reviewer-credentials' | 'reviewer-rate-limited', message: string, status: number) => {
    if (allowRateLimitEvent(scopedKey(reason, ip))) connectFailed(reason, state);
    const again: AuthorizeRequest = {
      client,
      redirectUri: state.redirectUri,
      codeChallenge: state.codeChallenge,
      clientState: state.clientState,
    };
    return html(consentFor(again, message), status);
  };
  if (reviewerFailures.remaining(ip) === 0) {
    return retry('reviewer-rate-limited', 'Too many wrong sign-ins from this network. Please wait 15 minutes, then try again.', 429);
  }
  if (!reviewerLoginMatches(form.get('username') ?? '', form.get('password') ?? '')) {
    reviewerFailures.take(ip, 1);
    return retry('reviewer-credentials', 'That username or password is not right.', 200);
  }
  return redirectTo(mintClientCode(request, state, { rt: '', rv: generation }));
}

/** Return `invalid_grant` for any dead grant: Claude only recovers from standard
 *  codes, and specific errors leak which check failed. */
async function tokenEndpoint(request: Request): Promise<Response> {
  if (!allowTokenFrom(request)) return new Response('Too many requests', { status: 429 });
  const type = request.headers.get('content-type') ?? '';
  if (!type.includes('application/x-www-form-urlencoded')) {
    connectFailed('token-bad-request');
    return oauthError('invalid_request', 'Send application/x-www-form-urlencoded');
  }
  const body = await cappedBody(request);
  if (body === null) {
    connectFailed('token-bad-request');
    return tooLarge();
  }
  const form = new URLSearchParams(body);
  const clientId = form.get('client_id') ?? '';
  const grant = form.get('grant_type');

  if (grant === 'authorization_code') {
    const code = unpackSealed<CodePayload>('code', form.get('code') ?? '');
    const from = { clientId, provider: code?.provider };
    const dead = (reason: McpOAuthReason, detail?: McpOAuthDetail) => {
      connectFailed(reason, from, detail);
      return oauthError('invalid_grant', 'That code is not usable');
    };
    if (!code) return dead('token-dead-code', sealMiss(form.get('code')));
    if (code.clientId !== clientId) return dead('token-client');
    if (!redirectMatches(code.redirectUri, form.get('redirect_uri') ?? '')) return dead('token-redirect');
    if (!verifyPkce(form.get('code_verifier') ?? '', code.codeChallenge)) return dead('token-pkce');
    const claim = await claimCode(code.jti);
    if (claim !== 'claimed') return dead(claim === 'spent' ? 'token-replayed' : 'token-claim-unavailable');
    if (!grantLive(code)) return dead('reviewer-generation');
    const first = rotationEnabled() ? { chain: code.jti, generation: 1 } : undefined;
    return Response.json(issueTokens(clientId, code.provider, code, Date.now(), undefined, first), { headers: NO_STORE });
  }

  if (grant === 'refresh_token') {
    const refresh = unpackSealed<RefreshPayload>('refresh', form.get('refresh_token') ?? '');
    const dead = (reason: McpOAuthReason, detail?: McpOAuthDetail) => {
      connectFailed(reason, { clientId, provider: refresh?.provider }, detail);
      return oauthError('invalid_grant', 'Please reconnect');
    };
    if (!refresh) return dead('token-dead-refresh', sealMiss(form.get('refresh_token')));
    if (refresh.clientId !== clientId) return dead('token-client');
    if (!grantLive(refresh)) return dead('reviewer-generation');
    const next = refresh.chain !== undefined || rotationEnabled() ? await rotateRefresh(refresh) : undefined;
    if (next === 'unavailable') {
      connectFailed('token-claim-unavailable', refresh);
      return oauthError('temporarily_unavailable', 'Please retry shortly', 503);
    }
    if (next === 'replay') return dead('token-replayed');
    if (typeof next === 'string') return dead('token-dead-refresh', next);
    if (next?.late) connectFailed('token-replayed', refresh, 'late-allowed');
    return Response.json(issueTokens(clientId, refresh.provider, refresh, Date.now(), refresh.exp, next?.rotation), {
      headers: NO_STORE,
    });
  }

  connectFailed('token-grant-type', { clientId });
  return oauthError('unsupported_grant_type', 'Only authorization_code and refresh_token');
}

// RFC 7591 registration uses JSON. RFC 6749 token requests are form-encoded.
// The HMAC on client_id lets authorize verify the metadata without a registry row.
async function registerEndpoint(request: Request): Promise<Response> {
  if (!(request.headers.get('content-type') ?? '').includes('application/json')) {
    return oauthError('invalid_client_metadata', 'Send application/json');
  }
  const text = await cappedBody(request);
  if (text === null) return tooLarge();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return oauthError('invalid_client_metadata', 'That is not JSON');
  }
  const client = registerClient(body);
  if (!client) {
    if (allowRateLimitEvent(scopedKey('register', clientKey(request, 'fly')))) void recordServerEvent('mcp_authorize_refused', { reason: 'register-redirect', detail: registrationRefused(body) });
    return oauthError('invalid_redirect_uri', 'This server registers only known assistant redirect URIs');
  }
  return Response.json(
    {
      client_id: client.clientId,
      client_name: client.name,
      redirect_uris: client.redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
    },
    { status: 201, headers: NO_STORE },
  );
}
