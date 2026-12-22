// Share one refresh per page across all adapters, including reminders.
// Key by provider and refresh token so a new grant cannot join the old grant's refresh.
import type { IdentityGrant } from '@roadmap/health-core/cloud-identity';

export type TokenProvider = 'google-drive' | 'dropbox';

const flights = new Map<string, Promise<unknown>>();

// Share only the provider's answer. Each caller must re-read its own stored grant
// before deciding what to keep or clear.
export function refreshOnce<T>(provider: TokenProvider, refreshToken: string, run: () => Promise<T>): Promise<T> {
  const key = `${provider} ${refreshToken}`;
  const running = flights.get(key);
  if (running) return running as Promise<T>;
  const flight = (async () => run())().finally(() => flights.delete(key));
  flights.set(key, flight);
  return flight;
}

interface CachedGrant { accessToken: string; refreshToken?: string; expiresAt: number }

// The adapters refresh with one minute left.
export function heldGrant(tokens: CachedGrant | null): { token: string | null; grant: Exclude<IdentityGrant, 'pat'> } {
  const token = tokens?.accessToken && Date.now() < tokens.expiresAt - 60_000 ? tokens.accessToken : null;
  return { token, grant: tokens?.refreshToken ? 'refreshable' : 'access_only' };
}
