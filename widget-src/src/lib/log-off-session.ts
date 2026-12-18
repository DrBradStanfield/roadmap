import { browserKeys } from './browser-keys';

// Each tab owns its own session storage (US-09 AC82–84).
export function clearLogOffSession(): boolean {
  try {
    if (typeof sessionStorage === 'undefined') return true;
    const { clear, clearPrefixes } = browserKeys.session;
    const keys = [...clear,
      ...Object.keys(sessionStorage).filter(key => clearPrefixes.some(prefix => key.startsWith(prefix)))];
    for (const key of keys) {
      try { sessionStorage.removeItem(key); } catch { /* Check every removal below. */ }
    }
    return keys.every(key => sessionStorage.getItem(key) === null);
  } catch { return false; }
}
