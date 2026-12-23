import { BACKEND_KEY, getSignIn, safeGetItem, setSignIn, setSignIns, type LogOffId } from '../lib/storage';
import { CONFIG_KEY, TOKENS_KEY } from './drive-config';

type Grant = { accessToken: string; refreshToken?: string; expiresAt: number };

// Use the log-off id the reconnect began under. Save the token and account together or neither.
// If another tab changed the home, reload onto that choice.
export function savePopupGrant(token: { accessToken: string; expiresAt: number }, gen: LogOffId): boolean {
  if (safeGetItem(BACKEND_KEY) !== 'google-drive') return false;
  return setSignIns({ [TOKENS_KEY]: token, [CONFIG_KEY]: getSignIn<object>(CONFIG_KEY) ?? {} }, gen) === 'saved';
}

// After a Drive 401, every adapter must see the refused popup token as expired.
// Leave a different stored token or a refresh grant alone.
export function spentGrant<T extends Grant>(tokens: T, gen: LogOffId): T {
  const spent = { ...tokens, expiresAt: 0 };
  const stored = getSignIn<Grant>(TOKENS_KEY);
  if (stored && !stored.refreshToken && stored.accessToken === tokens.accessToken) setSignIn(TOKENS_KEY, spent, gen);
  return spent;
}
