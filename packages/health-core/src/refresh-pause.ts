export const REMOTE_THROTTLE_MS = 5_000;

export type RefreshReason = 'pressed' | 'automatic';

// `last` is the previous read’s start. Both times are epoch millis.
// Never throttle Sync now or it could report “Synced” without reading.
export function refreshDue(reason: RefreshReason, now: number, last: number): boolean {
  return reason === 'pressed' || now - last >= REMOTE_THROTTLE_MS;
}
