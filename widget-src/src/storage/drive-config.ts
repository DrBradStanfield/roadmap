import { StorageError } from '@roadmap/health-core/adapter';

export interface GoogleDriveConfig {
  clientId: string;
  scope: string;
  /** Must exactly match a redirect URI registered on the Google OAuth client. */
  redirectUri: string;
  // Stateless token exchange endpoint. It must never retain Drive tokens.
  exchangeUrl: string;
}

export { DRIVE_CONFIG_KEY as CONFIG_KEY } from '../lib/browser-keys';
export { DRIVE_TOKENS_KEY as TOKENS_KEY } from '../lib/browser-keys';
export { DRIVE_PKCE_KEY as PKCE_KEY } from '../lib/browser-keys';
export const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

/** Presence of this object IS the "connected" flag. */
export interface Stored {
  // Fold the old single-file slot into `fileIds` at construction.
  fileId?: string;
  /** Cached Drive ids of the record files, keyed by file name. */
  fileIds?: Record<string, string>;
  // Also marks migration attempted. Run the root-to-folder move at most once.
  folderId?: string;
  // Last-known display name for renames even when folderId is cached.
  folderName?: string;
  /** Document subfolder name to Drive id, cached per device. */
  subfolders?: Record<string, string>;
  // Prefill only. Send the signed ID token as proof, never this email.
  accountEmail?: string;
}

// No signature check here. Never trust this email for auth. The server verifies the token.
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

// Google gives the lifetime in seconds. Expiry is in epoch milliseconds.
export function expiry(expiresIn?: number): number {
  return Date.now() + (expiresIn ?? 3600) * 1000;
}

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

// Check the redirect or popup scopes before keeping tokens.
// An omitted scope list is trusted.
export function grantsDrive(scope?: string): boolean {
  return typeof scope !== 'string' || scope.split(' ').includes(DRIVE_FILE_SCOPE);
}

export class DriveGrantRefusedError extends StorageError {
  constructor() {
    super(
      "Google didn't grant this app access to Google Drive, so nothing was connected. " +
        "Try again and tick the Google Drive box on Google's permission screen.", undefined, undefined, undefined, undefined, 'refused',
    );
    this.name = 'DriveGrantRefusedError';
  }
}
