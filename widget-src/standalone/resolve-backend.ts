/**
 * The backend a standalone page load runs on: a returning OAuth redirect, a
 * remembered choice, else the on-device tier. Apart from app.tsx, which
 * renders on import, so it can be imported alone.
 */
import { DropboxAdapter, GoogleDriveAdapter, markSyncPending } from '../src/storage';
import { dropboxConfig } from './dropbox-config';
import { googleDriveConfig } from './google-config';
import {
  connectRefusal,
  liftLocalInto,
  rememberBackend,
  rememberedBackend,
  reportConnectFailure,
  resolveRemembered,
  type ResolvedBackend,
} from './connect';
import { trackProductEvent } from '../src/lib/server-api';
import { SignInStorageFullError, SignInUnfinishedError } from '../src/storage/pkce';
import { sweepStaleSignIns } from '../src/lib/storage';
import { SIGN_IN_KEYS } from './providers';

/** A sign-in that began before a log-off on this device opens as a guest (US-09 AC45), and says so
 *  (lead C29; words Brad 2026-11-26). Not a defect, so not reported. */
export const SIGN_IN_UNFINISHED = 'Sign-in did not finish because this browser was logged off. Please try again.';
/** A sign-in this browser's full store could not keep opens as a guest and says so (US-09 AC71, lead C34;
 *  words Brad 2026-12-02). Not a defect, so not reported. */
export const SIGN_IN_STORAGE_FULL = "This browser's storage is full, so your sign-in could not be kept.";
/** The line for a sign-in that ended with nothing saved; undefined for any other failure. */
const signInEndedLine = (error: unknown): string | undefined =>
  error instanceof SignInUnfinishedError ? SIGN_IN_UNFINISHED : error instanceof SignInStorageFullError ? SIGN_IN_STORAGE_FULL : undefined;

/** The backend this load runs on, and the connect it refused on the way, if
 *  any (US-09 AC15) — kept apart from the backend so a load-time fallback
 *  cannot drop it. */
export async function resolveBackend(): Promise<{ resolved: ResolvedBackend; refused?: string }> {
  sweepStaleSignIns(SIGN_IN_KEYS); // every page load: sign-ins from before the latest log-off (US-09 AC45)
  // Cancel or Deny at the provider (US-09 AC22; browser Back never returns here): counted once, nothing connected.
  if (DropboxAdapter.claimCancelledRedirect()) trackProductEvent('cloud_connect_cancelled', { provider: 'dropbox' });
  if (GoogleDriveAdapter.claimCancelledRedirect()) trackProductEvent('cloud_connect_cancelled', { provider: 'google-drive' });

  // Returning from a Dropbox OAuth redirect?
  let resumed: DropboxAdapter | null = null;
  let refused: string | undefined;
  try {
    resumed = await DropboxAdapter.completeRedirect(dropboxConfig());
  } catch (error) {
    refused = signInEndedLine(error) ?? reportConnectFailure(error, 'dropbox');
  }
  // A returned adapter saved its own sign-in under the log-off id it began
  // under (US-09 AC45); otherwise the page opens as if nothing was tried. A
  // refused chosen provider takes back the sign-in this return saved, and a
  // full store says so (AC72), unless this provider was already the choice
  // (a Reconnect, AC48): then the remembered choice opens the fresh sign-in.
  if (resumed) {
    const chosen = rememberedBackend();
    const kept = rememberBackend('dropbox', resumed.gen);
    if (kept === 'saved') {
      markSyncPending();
      await liftLocalInto(resumed, 'dropbox');
      trackProductEvent('cloud_connect_success', { provider: 'dropbox' });
      return { resolved: { adapter: resumed, backend: 'dropbox' } };
    }
    if (chosen !== 'dropbox') {
      await resumed.disconnect();
      if (kept === 'storage-full') refused = SIGN_IN_STORAGE_FULL;
    }
  }

  // Returning from a Google Drive OAuth redirect? (Each completeRedirect only
  // claims a ?code that its own PKCE session entry initiated.)
  let gdResumed: GoogleDriveAdapter | null = null;
  try {
    gdResumed = await GoogleDriveAdapter.completeRedirect(googleDriveConfig());
  } catch (error) {
    refused = connectRefusal(error) ?? signInEndedLine(error) ?? reportConnectFailure(error, 'google-drive');
  }
  if (gdResumed) {
    const chosen = rememberedBackend();
    const kept = rememberBackend('google-drive', gdResumed.gen);
    if (kept === 'saved') {
      markSyncPending();
      await liftLocalInto(gdResumed, 'google-drive');
      trackProductEvent('cloud_connect_success', { provider: 'google-drive' });
      return { resolved: { adapter: gdResumed, backend: 'google-drive' } };
    }
    if (chosen !== 'google-drive') {
      await gdResumed.disconnect();
      if (kept === 'storage-full') refused = SIGN_IN_STORAGE_FULL;
    }
  }

  return { resolved: await resolveRemembered(), refused };
}
