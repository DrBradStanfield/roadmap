// `lastDeviceId` is a merge author stamp and tie-break, not an account id.
// Wiping localStorage changes the id without affecting merge correctness.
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
