import { BACKEND_KEY, getSignIn, safeGetItem, safeRemoveItem, setSignIn, setSignIns, type LogOffId } from '../lib/storage';
import { CONFIG_KEY, TOKENS_KEY, type Stored } from './drive-config';

type Grant = { accessToken: string; refreshToken?: string; expiresAt: number };

// One adapter's copy of the Drive entry. Between a sign-in and a disconnect only keep() changes the stored entry (US-10 AC4d).
export function driveEntry(gen: LogOffId, sameGrant: () => boolean) {
  let own = getSignIn<Stored>(CONFIG_KEY);
  return {
    get: (): Readonly<Stored> | null => own,
    // The copy takes every change, for the request under way. The stored entry takes it only while it is this account's.
    keep(change: Stored): void {
      if (!own) return; // Disconnected: an entry would mark Drive connected again.
      own = { ...own, ...change };
      const stored = getSignIn<Stored>(CONFIG_KEY);
      if (stored && (sameGrant() || (stored.accountEmail && stored.accountEmail === own.accountEmail))) setSignIn(CONFIG_KEY, own, gen);
    },
    drop(): void {
      own = null;
      safeRemoveItem(CONFIG_KEY);
    },
  };
}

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
