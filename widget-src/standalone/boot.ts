import { watchLogOff, type WidgetLogOff } from './other-tab-log-off';
import { safeGetItem } from '../src/lib/storage';
import { LOG_OFF_SIGNAL_KEY, listenForOtherTabsLogOff } from '../src/storage/local-storage-adapter';
import { initSentry } from '../src/lib/sentry';
import { takeEmailFlag } from './email-landing';
import { showLoadFailure } from './load-failure';
import { logOff, signInAtBoot, startOnBackend, type ResolvedBackend } from './connect';
import { bootSignIn } from '../src/storage/sign-in-state';

/**
 * The standalone boot from its first line through the first record load
 * (app.tsx main() starts with it). Exported apart from app.tsx, which renders
 * on import, so tests run this real code. `resolveBackend` is the wait before
 * any cloud host exists: an OAuth code exchange, or a remembered Drive's token
 * refresh.
 */
export async function boot(
  resolveBackend: () => Promise<{ resolved: ResolvedBackend; refused?: string }>,
  initStore: Parameters<typeof startOnBackend>[1],
  /** What a load failure does: the full app's panel in its own root unless an entry handles it in its own (US-74 review C10). */
  onLoadFailure: (error: unknown, connectFailed?: string) => never = showLoadFailure,
  widgets?: WidgetLogOff,
) {
  // A fresh page completes an interrupted wipe before opening any record (US-09 AC86).
  if (safeGetItem(LOG_OFF_SIGNAL_KEY) !== null) {
    widgets?.hide();
    try {
      if (widgets) await logOff('local', widgets.loggedOff);
      else await logOff('local');
    } catch (error) { return onLoadFailure(error); }
    return new Promise<never>(() => {}); // Navigation or the logged-off widget owns this page.
  }
  watchLogOff(widgets);
  listenForOtherTabsLogOff();
  initSentry();
  // Before the first await (US-22 AC13): an OAuth return rewrites the URL.
  const fromEmail = takeEmailFlag();
  const { resolved, refused } = await resolveBackend();
  const started = await startOnBackend(resolved, initStore).catch((error) => onLoadFailure(error, refused));
  // The page's one sign-in state, for every provider (US-09 AC48): the UI reads only it.
  bootSignIn(signInAtBoot(started));
  return { backend: started.backend, adapter: started.adapter, refused, fromEmail };
}
