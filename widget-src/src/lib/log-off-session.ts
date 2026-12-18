import { PKCE_KEY } from '../storage/drive-config';
import { DROPBOX_PKCE_KEY, ENROL_NOTICE_KEY, EVENT_PREFIX } from './browser-keys';

// Each tab owns its own session storage (US-09 AC82–84).
export function clearLogOffSession(): boolean {
  try {
    if (typeof sessionStorage === 'undefined') return true;
    const keys = [PKCE_KEY, DROPBOX_PKCE_KEY, ENROL_NOTICE_KEY,
      ...Object.keys(sessionStorage).filter(key => key.startsWith(EVENT_PREFIX))];
    for (const key of keys) {
      try { sessionStorage.removeItem(key); } catch { /* Check every removal below. */ }
    }
    return keys.every(key => sessionStorage.getItem(key) === null);
  } catch { return false; }
}
