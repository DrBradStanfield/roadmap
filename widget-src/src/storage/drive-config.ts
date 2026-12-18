/**
 * What Google Drive's web sign-in keeps and checks: the adapter's config, its
 * storage keys, the stored shapes, the ID-token email, the scope check and the
 * refused-grant error. Moved out of drive.ts as they were; five names gained
 * `export` so the adapter can import them.
 */
import { StorageError } from '@roadmap/health-core/adapter';

export interface GoogleDriveConfig {
  clientId: string;
  scope: string;
  /** Must exactly match a redirect URI registered on the Google OAuth client. */
  redirectUri: string;
  /** Brad's stateless token-exchange endpoint (api.google-token.ts). */
  exchangeUrl: string;
}

export { DRIVE_CONFIG_KEY as CONFIG_KEY } from '../lib/browser-keys';
export { DRIVE_TOKENS_KEY as TOKENS_KEY } from '../lib/browser-keys';
export { DRIVE_PKCE_KEY as PKCE_KEY } from '../lib/browser-keys';
export const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

/** Presence of this object IS the "connected" flag. */
export interface Stored {
  /** LEGACY single-file slot (pre-named-files) — folded into `fileIds` at
   *  construction; kept only so old stored configs still parse. */
  fileId?: string;
  /** Cached Drive ids of the record files, keyed by file name. */
  fileIds?: Record<string, string>;
  /** Recorded once the app folder exists; also serves as the "migration
   *  attempted" marker — the root→folder move runs at most once. */
  folderId?: string;
  /** The folder's last-known display name — self-heals renames (brand changes)
   *  even when folderId is cached. */
  folderName?: string;
  /** Document subfolder ids (e.g. 'Lab results' → id), cached per device. */
  subfolders?: Record<string, string>;
  /** The account's verified email, decoded from the ID token at connect /
   *  refresh — the reminders control prefills it. Never sent as proof: the
   *  signed ID token itself is (US-17 AC7). */
  accountEmail?: string;
}

/**
 * The verified email inside a Google ID token, or null. No signature check:
 * this runs in the user's own browser on a token Google just handed it, and
 * the only consumer is a prefill. The server verifies the token itself.
 */
export function decodeIdTokenEmail(idToken: string): string | null {
  try {
    const payload = idToken.split('.')[1] ?? '';
    const bytes = Uint8Array.from(atob(payload.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const claims = JSON.parse(new TextDecoder().decode(bytes)) as { email?: string; email_verified?: boolean };
    return claims.email_verified === true && claims.email ? claims.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

export interface DriveTokens {
  accessToken: string;
  /** Absent when the token came from the GIS popup fallback. */
  refreshToken?: string;
  expiresAt: number; // epoch ms
}

export function expiry(expiresIn?: number): number {
  return Date.now() + (expiresIn ?? 3600) * 1000;
}

/** The one scope Drive access needs; `google-config.ts` builds the request from it. */
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

/**
 * Google names the approved scopes on both connect paths (the redirect URL,
 * the popup's token response), so a grant with the Drive box left unticked is
 * known BEFORE any token is kept (US-09 AC15). A response that omits the list
 * is trusted, as it was before the check.
 */
export function grantsDrive(scope?: string): boolean {
  return typeof scope !== 'string' || scope.split(' ').includes(DRIVE_FILE_SCOPE);
}

/** A grant without `drive.file`, refused at connect (US-09 AC15). The message
 *  is what the user is told, so it names the box. */
export class DriveGrantRefusedError extends StorageError {
  constructor() {
    super(
      "Google didn't grant this app access to Google Drive, so nothing was connected. " +
        "Try again and tick the Google Drive box on Google's permission screen.", undefined, undefined, undefined, undefined, 'refused',
    );
    this.name = 'DriveGrantRefusedError';
  }
}
