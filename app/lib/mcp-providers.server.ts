// Never log any URL here.
import { GOOGLE_AUTHORIZE_URL, GOOGLE_DRIVE_SCOPE, GOOGLE_TOKEN_URL } from '../../packages/health-core/src/drive-rest';
import { DROPBOX_TOKEN_URL } from '../../packages/health-core/src/dropbox-rest';
import { callbackUrl } from './mcp-config.server';

/** Provider is sealed into every GCM token so tampering cannot steer a token to the other cloud. */
export type McpProvider = 'dropbox' | 'google';

export function isProvider(value: unknown): value is McpProvider {
  return value === 'dropbox' || value === 'google';
}

interface ProviderSpec {
  label: string;
  /** Spelling used in product_events rows. */
  tag: 'dropbox' | 'google-drive';
  revokeUrl: string;
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
  idVar: string;
  secretVar: string;
  // Parameters required to obtain a refresh token.
  offlineParams: Record<string, string>;
}

export const DROPBOX_SCOPE = 'files.content.read files.content.write files.metadata.read';

// Reuse the existing client IDs. Dropbox app folders and Drive file access depend on app identity.
const PROVIDERS: Record<McpProvider, ProviderSpec> = {
  dropbox: {
    label: 'Dropbox',
    tag: 'dropbox',
    revokeUrl: 'dropbox.com/account/connected_apps',
    authorizeUrl: 'https://www.dropbox.com/oauth2/authorize',
    tokenUrl: DROPBOX_TOKEN_URL,
    scope: DROPBOX_SCOPE,
    idVar: 'DROPBOX_APP_KEY',
    secretVar: 'DROPBOX_APP_SECRET',
    offlineParams: { token_access_type: 'offline' },
  },
  // Google’s 100 refresh tokens per account and client ID are shared with the widget.
  // Never mint a spare. It could evict the user’s browser connection.
  google: {
    label: 'Google Drive',
    tag: 'google-drive',
    revokeUrl: 'myaccount.google.com/connections',
    authorizeUrl: GOOGLE_AUTHORIZE_URL,
    tokenUrl: GOOGLE_TOKEN_URL,
    scope: GOOGLE_DRIVE_SCOPE,
    idVar: 'GOOGLE_DRIVE_CLIENT_ID',
    secretVar: 'GOOGLE_DRIVE_SECRET',
    // Google needs prompt=consent for a refresh token on reauthorization.
    // Omit include_granted_scopes so grants elsewhere cannot widen drive.file access.
    offlineParams: { access_type: 'offline', prompt: 'consent' },
  },
};

export function providerLabel(provider: McpProvider): string {
  return PROVIDERS[provider].label;
}

export function providerTag(provider: McpProvider): ProviderSpec['tag'] {
  return PROVIDERS[provider].tag;
}

export function providerRevokeUrl(provider: McpProvider): string {
  return PROVIDERS[provider].revokeUrl;
}

export function providerConfigured(provider: McpProvider): boolean {
  const spec = PROVIDERS[provider];
  return Boolean(process.env[spec.idVar] && process.env[spec.secretVar]);
}

export function availableProviders(): McpProvider[] {
  return (Object.keys(PROVIDERS) as McpProvider[]).filter(providerConfigured);
}

export function providerAuthorizeUrl(provider: McpProvider, state: string): string {
  const spec = PROVIDERS[provider];
  const url = new URL(spec.authorizeUrl);
  url.searchParams.set('client_id', process.env[spec.idVar] ?? '');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', callbackUrl());
  url.searchParams.set('scope', spec.scope);
  for (const [key, value] of Object.entries(spec.offlineParams)) url.searchParams.set(key, value);
  url.searchParams.set('state', state);
  return url.toString();
}

async function providerToken(provider: McpProvider, body: URLSearchParams): Promise<Record<string, unknown> | null> {
  const spec = PROVIDERS[provider];
  body.set('client_id', process.env[spec.idVar] ?? '');
  body.set('client_secret', process.env[spec.secretVar] ?? '');
  // Return null on network or timeout errors so callbacks still clear the state cookie.
  let res: Response;
  try {
    res = await fetch(spec.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  return (await res.json().catch(() => null)) as Record<string, unknown> | null;
}

export async function providerExchange(provider: McpProvider, code: string): Promise<string | null> {
  const json = await providerToken(
    provider,
    new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: callbackUrl() }),
  );
  const refresh = json?.refresh_token;
  return typeof refresh === 'string' && refresh.length > 0 ? refresh : null;
}

/** We have nowhere to save a rotated refresh token. Dropbox and Google reuse it on refresh. */
export async function providerAccessToken(provider: McpProvider, refreshToken: string): Promise<string | null> {
  const json = await providerToken(provider, new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }));
  const access = json?.access_token;
  return typeof access === 'string' && access.length > 0 ? access : null;
}
