/** The watch loops' back-off (US-34 AC1, AC1a, AC1b): after a failed poll, wait the provider's first delay,
 *  doubling to a minute; a completed poll resets it. A non-zero `ms` also tells catchUpAfterFailure to re-read. */
type Retry = { phase: 'ready'; ms: 0 } | { phase: 'retry'; ms: number };
type WatchProvider = 'google-drive' | 'dropbox';

const FIRST_MS: Record<WatchProvider, number> = { 'google-drive': 3_000, dropbox: 1_000 };
const MAX_MS = 60_000;

export const ready: Retry = { phase: 'ready', ms: 0 };

export function transition(state: Retry, event: 'success' | { failed: WatchProvider }): Retry {
  if (event === 'success') return ready;
  return { phase: 'retry', ms: state.phase === 'ready' ? FIRST_MS[event.failed] : Math.min(state.ms * 2, MAX_MS) };
}
