import { logOffId, type LogOffId, type SignInWrite } from '../lib/storage';

// Tokens are stored only in the browser. Drive's pass through our stateless endpoint, which must never store or log them.
// RFC 7636 requires base64url without padding.
function base64UrlEncode(bytes: ArrayBuffer): string {
  let str = '';
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i++) str += String.fromCharCode(view[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBytes(length: number): ArrayBuffer {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return arr.buffer;
}

// The encoded verifier must be 43 to 128 characters.
export function generateCodeVerifier(): string {
  return base64UrlEncode(randomBytes(32));
}

export async function deriveCodeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(digest);
}

export function generateState(): string {
  return base64UrlEncode(randomBytes(16));
}

// Carry the log-off id the flow began under through to its saves.
export function pkceEntry(verifier: string, state: string, gen: LogOffId): string {
  return JSON.stringify({ verifier, state, gen });
}

interface Pkce { verifier: string; state: string; gen?: LogOffId }

function takePkce(pkceKey: string): Pkce | null {
  let stored: Pkce | null = null;
  try {
    stored = JSON.parse(sessionStorage.getItem(pkceKey) || 'null');
  } catch {
    stored = null;
  }
  if (!stored) return null;
  try {
    // Clear even on a state mismatch so a stale entry cannot match later.
    sessionStorage.removeItem(pkceKey);
  } catch {
  }
  return stored;
}

// The device logged off after sign-in began. Save nothing.
export class SignInUnfinishedError extends Error {
  constructor() {
    super('Sign-in did not finish.');
    this.name = 'SignInUnfinishedError';
  }
}
function signInUnfinished(): never {
  throw new SignInUnfinishedError();
}
export class SignInStorageFullError extends Error {
  constructor() {
    super('Sign-in could not be kept.');
    this.name = 'SignInStorageFullError';
  }
}
export function unsavedSignIn(write: Exclude<SignInWrite, 'saved'>, gen: LogOffId): null {
  if (gen !== logOffId()) signInUnfinished();
  if (write === 'storage-full') throw new SignInStorageFullError();
  return null;
}

// Providers share a redirect page. Use each flow's own key and reject mismatched state to prevent CSRF.
// After exchange the caller must strip code and state from the URL.
export function claimRedirectCode(pkceKey: string): { code: string; verifier: string; scope?: string; gen: LogOffId } | null {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  if (!code) return null;
  const stored = takePkce(pkceKey);
  if (!stored) return null;
  if (stored.state !== params.get('state')) return null;
  // Never exchange a code from before a log-off.
  const gen = stored.gen ?? null;
  if (gen !== logOffId()) {
    stripParams(params, ['code', 'state', 'scope']);
    signInUnfinished();
  }
  // Google appends approved scopes separated by spaces. Dropbox omits them.
  return { code, verifier: stored.verifier, scope: params.get('scope') ?? undefined, gen };
}

// Cancel or Deny returns access_denied without a code. Never trust an error URL without matching state.
export function claimRedirectCancel(pkceKey: string): boolean {
  const params = new URLSearchParams(window.location.search);
  if (params.get('error') !== 'access_denied' || params.get('code')) return false;
  if (takePkce(pkceKey)?.state !== params.get('state')) return false;
  stripParams(params, ['error', 'error_description', 'error_uri', 'state']);
  return true;
}

// A refresh must not claim the return again.
function stripParams(params: URLSearchParams, keys: string[]): void {
  for (const k of keys) params.delete(k);
  const rest = params.toString();
  window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
}
