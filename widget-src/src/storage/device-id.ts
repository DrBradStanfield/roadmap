/**
 * A stable per-device id, persisted in localStorage. Used by the merge logic as
 * the `lastDeviceId` author stamp and tie-break. It is NOT an account id — the
 * user's cloud account is their identity (implementation plan §5.2). If
 * localStorage is wiped, a new device id is minted; that's fine (merge stays
 * correct, it's only a tie-break).
 */
import { DEVICE_ID_KEY } from '../lib/browser-keys';
import { healthWritesAllowed, safeGetItem, safeSetItem } from '../lib/storage';

export { DEVICE_ID_KEY } from '../lib/browser-keys';

export function getDeviceId(): string {
  const existing = safeGetItem(DEVICE_ID_KEY);
  if (existing) return existing;
  const id = `dev_${shortRandom()}`;
  if (healthWritesAllowed()) safeSetItem(DEVICE_ID_KEY, id);
  return id;
}

function shortRandom(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  }
  return Math.random().toString(36).slice(2, 12);
}
