export const TRANSFER_DEADLINE_MS = {
  // Includes the body read.
  call: 30_000,
  // A 10 MB document on a slow uplink must not be cut off at 30 s.
  document: 300_000,
  tokenRefresh: 5_000,
  accountEmail: 10_000,
} as const;

// Drive uploads allow an extra second per 10 KB for slow uplinks.
export function documentUploadMs(bytes: number): number {
  return Math.min(TRANSFER_DEADLINE_MS.document, TRANSFER_DEADLINE_MS.call + Math.round(bytes / 10_000) * 1_000);
}

/** On older Safari, calling a missing `AbortSignal.timeout` throws before the request.
 *  Call `clear` once the call and body read finish to free the fallback timer. */
export function timeoutDeadline(ms: number): { signal: AbortSignal; clear(): void } {
  if (typeof AbortSignal.timeout === 'function') return { signal: AbortSignal.timeout(ms), clear: () => undefined };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException('The deadline has passed', 'TimeoutError')), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}
