/**
 * The save half of the Drive popup reconnect (US-09 AC45). The adapter's
 * acquireViaPopup() gets the ~1 h token and writes nothing; this keeps it,
 * with the stored account, under the log-off id the reconnect began under.
 * True when both were saved; when either is dropped, neither stays (setSignIns).
 * Nothing is saved once this device's chosen home is no longer Google Drive
 * (another tab moved it): the reconnect then reloads onto that choice.
 */
import { BACKEND_KEY, getSignIn, safeGetItem, setSignIn, setSignIns, type LogOffId } from '../lib/storage';
import { CONFIG_KEY, TOKENS_KEY } from './drive-config';

type Grant = { accessToken: string; refreshToken?: string; expiresAt: number };

export function savePopupGrant(token: { accessToken: string; expiresAt: number }, gen: LogOffId): boolean {
  if (safeGetItem(BACKEND_KEY) !== 'google-drive') return false;
  return setSignIns({ [TOKENS_KEY]: token, [CONFIG_KEY]: getSignIn<object>(CONFIG_KEY) ?? {} }, gen) === 'saved';
}

/** Drive refused this token (an API 401): it reads as expired, and a stored popup grant
 *  holding it does too, so every adapter sees it spent and only a newly saved grant
 *  passes while signed out (US-09 AC73). A grant saved since, or a refresh grant, is left alone. */
export function spentGrant<T extends Grant>(tokens: T, gen: LogOffId): T {
  const spent = { ...tokens, expiresAt: 0 };
  const stored = getSignIn<Grant>(TOKENS_KEY);
  if (stored && !stored.refreshToken && stored.accessToken === tokens.accessToken) setSignIn(TOKENS_KEY, spent, gen);
  return spent;
}
