// With Gemini's ~1,400-character state, a DCR id carrying six redirects overflows the consent cookie.
// /authorize checks the redirect shape. /token still needs the exact string /authorize saw.
import type { McpOAuthDetail } from '../../packages/health-core/src/product-events';
import type { McpClient } from './mcp-clients.server';

/** Short, fixed and public: it is a name, not a secret. */
export const GEMINI_CLIENT_ID = 'gemini';

const GEMINI_MAX_REDIRECTS = 8;

/** Observed id is 24 chars; 16-40 bounds the consent cookie budget below. */
const GEMINI_REDIRECT = /^https:\/\/oauth-redirect\.googleusercontent\.com\/r\/user_bound_custom-mcp-[a-z0-9]{16,40}$/;

// Gemini also registers sandbox and test hosts with other one-letter path segments.
const GEMINI_REGISTRATION_REDIRECT = /^https:\/\/oauth-redirect(?:-sandbox|-test)?\.googleusercontent\.com\/[a-z]\/user_bound_custom-mcp-[a-z0-9]{16,40}$/;

// Unescaped ASCII at this cap fits the 2048-byte bucket and 4096-byte cookie.
// Escaped or non-ASCII states can fail the byte checks below this cap.
export const GEMINI_MAX_STATE_LENGTH = 1536;

/** Matched on the raw string so ports, userinfo, percent-escapes, queries and fragments fail. */
export function isGeminiRedirect(uri: string): boolean {
  return GEMINI_REDIRECT.test(uri);
}

// Registration only. Never use this wider shape at /authorize, in sealed state or at /token.
export function isGeminiRegistrationRedirect(uri: string): boolean {
  return GEMINI_REGISTRATION_REDIRECT.test(uri);
}

// Off by default until Google's relay is verified to deliver codes only to the named account.
// Turning it off ends every Gemini connection.
export function geminiEnabled(): boolean {
  return process.env.MCP_GEMINI === 'on';
}

// Check before ordinary truncation. Only null leaves the list to ordinary registration.
// Even a valid Gemini list must be refused while the switch is off.
export function registerGemini(input: unknown): McpClient | 'refused' | null {
  const raw = (input as { redirect_uris?: unknown } | null)?.redirect_uris;
  const uris: unknown[] = Array.isArray(raw) ? raw : [];
  const shaped = uris.filter((u): u is string => typeof u === 'string' && isGeminiRegistrationRedirect(u));
  if (shaped.length === 0) return null;
  const usable = shaped.filter(isGeminiRedirect);
  if (!geminiEnabled() || shaped.length !== uris.length || uris.length > GEMINI_MAX_REDIRECTS || usable.length === 0) return 'refused';
  return { clientId: GEMINI_CLIENT_ID, name: 'Gemini', redirectUris: usable };
}

/** A refused registration's closed category for the counter: never a URI or host. */
function registrationMiss(input: unknown): McpOAuthDetail<'register-redirect'> {
  const uris = (input as { redirect_uris?: unknown } | null)?.redirect_uris;
  const googleRelay = (u: unknown) => typeof u === 'string' && URL.canParse(u) && new URL(u).hostname.endsWith('.googleusercontent.com');
  return Array.isArray(uris) && uris.some(googleRelay) ? 'gemini-like' : 'other';
}

const RELAY_HOSTS = ['oauth-redirect', 'oauth-redirect-sandbox', 'oauth-redirect-test'].map((h) => `${h}.googleusercontent.com`);
const PATH_WORDS = new Set(['r', 'user', 'bound', 'custom', 'mcp']);

const maskPath = (path: string) =>
  path.replace(/[A-Za-z0-9]+|[^A-Za-z0-9]/g, (t) =>
    /^[A-Za-z0-9]/.test(t) ? (PATH_WORDS.has(t) ? t : `<${/\d/.test(t) ? 'id' : 'w'}:${t.length}>`) : '/-_'.includes(t) ? t : '?');

function redirectShape(uri: unknown): string {
  if (typeof uri !== 'string') return 'non-string';
  if (!URL.canParse(uri)) return 'unparseable';
  const url = new URL(uri);
  const relay = RELAY_HOSTS.includes(url.hostname);
  const host = relay ? url.hostname : url.hostname.endsWith('.googleusercontent.com') ? 'other-google-host' : 'other-host';
  const path = relay ? maskPath(url.pathname) : `[segments=${url.pathname.split('/').filter(Boolean).length},len=${url.pathname.length}]`;
  // The port comes from the raw authority, since the parser drops a default one.
  const authority = uri.split('://')[1]?.split(/[/?#]/)[0] ?? '';
  const port = /:\d/.test(authority.slice(authority.lastIndexOf('@') + 1)) ? ':port' : '';
  return `${url.username || url.password ? 'userinfo@' : ''}${host}${port}${path}${url.search ? '?query' : ''}${url.hash ? '#fragment' : ''}${url.href !== uri ? '~normalized' : ''}`;
}

// Never log a raw URL. Keep only allow-listed words, masked lengths and shape markers.
export function redirectShapes(input: unknown, switchOn: boolean): string {
  const raw = (input as { redirect_uris?: unknown } | null)?.redirect_uris;
  const uris: unknown[] = Array.isArray(raw) ? raw : [];
  const shaped = uris.filter((u): u is string => typeof u === 'string' && isGeminiRegistrationRedirect(u));
  const reason = shaped.length === 0 ? 'no-match' : !switchOn ? 'switch-off' : uris.length > GEMINI_MAX_REDIRECTS ? 'over-cap'
    : shaped.length !== uris.length ? 'mixed' : !shaped.some(isGeminiRedirect) ? 'no-authorize-shape'
    : 'accepted';
  const shapes = uris.slice(0, GEMINI_MAX_REDIRECTS).map(redirectShape);
  if (uris.length > GEMINI_MAX_REDIRECTS) shapes.push(`+${uris.length - GEMINI_MAX_REDIRECTS} more`);
  const line = [`[mcp] gemini-like registration refused: reason=${reason} count=${uris.length}`, ...shapes].join(' ');
  return line.length <= 600 ? line : line.slice(0, line.lastIndexOf(' ', 600));
}

/** Call only inside the route's per-IP refusal rate limit. */
export function registrationRefused(input: unknown): McpOAuthDetail<'register-redirect'> {
  const detail = registrationMiss(input);
  if (detail === 'gemini-like') console.warn(redirectShapes(input, geminiEnabled()));
  return detail;
}
