import type { SaveStatus } from '@roadmap/health-core/save-state';

// Standalone tabs stay stopped while their cloud save and browser cleanup finish.
export type HealthWrites =
  | { mode: 'loading'; logOffHeard: boolean }
  | { mode: 'device' }
  | { mode: 'fallback'; backend: string }
  | { mode: 'cloud'; storeId: string }
  | { mode: 'stopped'; phase?: 'saving' | 'savingAfterCleanup' | 'cleanup' | 'reload' | 'cloudStopped' | 'deviceStopped' };
// sameSignIn: log-off id still matches page load.
// chosen: browser's chosen store ('local' means guest).
export type HealthWritesEvent =
  | { type: 'deviceOpened'; sameSignIn: boolean; chosen: string }
  | { type: 'cloudOpened'; storeId: string }
  | { type: 'logOffHeard' }
  | { type: 'hide'; backend: 'local' | 'cloud'; status: SaveStatus }
  | { type: 'saved' } | { type: 'failed' } | { type: 'cleared' }
  | { type: 'stop' };
export function healthWritesTransition(state: HealthWrites, event: HealthWritesEvent): HealthWrites {
  if (state.mode === 'stopped' && state.phase) {
    if (state.phase === 'saving' || state.phase === 'savingAfterCleanup') {
      if (event.type === 'failed') return { mode: 'stopped', phase: 'cloudStopped' };
      if (event.type === 'saved') return { mode: 'stopped', phase: state.phase === 'saving' ? 'cleanup' : 'reload' };
      if (event.type === 'cleared') return { mode: 'stopped', phase: 'savingAfterCleanup' };
    }
    if (state.phase === 'cleanup' && event.type === 'cleared') return { mode: 'stopped', phase: 'reload' };
    return state;
  }
  if (event.type === 'hide') {
    if (event.status === 'saved') return { mode: 'stopped', phase: 'cleanup' };
    if (event.status === 'saving' || (event.backend === 'cloud' && event.status === 'not-saved')) return { mode: 'stopped', phase: event.backend === 'cloud' ? 'saving' : 'cleanup' };
    return { mode: 'stopped', phase: event.backend === 'cloud' ? 'cloudStopped' : 'deviceStopped' };
  }
  if (state.mode === 'stopped' || event.type === 'stop') return { mode: 'stopped' };
  if (event.type === 'saved' || event.type === 'failed' || event.type === 'cleared') return state;
  if (event.type === 'logOffHeard') {
    if (state.mode === 'loading') return { mode: 'loading', logOffHeard: true };
    // The standalone log-off watcher must send hide to stop guest writes.
    // healthWritesAllowed also checks the id on every write.
    return state.mode === 'device' ? state : { mode: 'stopped' };
  }
  if (event.type === 'cloudOpened') return state.mode === 'loading' && state.logOffHeard ? { mode: 'stopped' } : { mode: 'cloud', storeId: event.storeId };
  // A second deviceOpened on the same page must preserve the chosen store.
  if (state.mode === 'device' || state.mode === 'fallback') return state;
  // A log-off or changed id means the device copy may belong to a new sign-in, so stop.
  if (state.mode === 'loading' && state.logOffHeard) return { mode: 'stopped' };
  if (!event.sameSignIn) return { mode: 'stopped' };
  return event.chosen === 'local' ? { mode: 'device' } : { mode: 'fallback', backend: event.chosen };
}
