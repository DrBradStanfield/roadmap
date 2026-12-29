/**
 * The reminders route's posts, moved whole out of reminders.ts (file budget),
 * so Turn off (reminders-turn-off.ts) and the rest share them. All POSTs use
 * the text/plain CORS simple-request protocol (remix-serve can't answer
 * preflights).
 */
import { GoogleDriveAdapter } from '../src/storage';
import { googleDriveConfig } from './google-config';
import { BRAD_SERVER_ORIGIN } from './server-origin';
import { chosenRecord, pageOnChosenRecord, safeGetItem, safeRemoveItem, safeSetItem } from '../src/lib/storage';
import type { ReminderBackend } from './providers';

const REMINDERS_API_URL = `${BRAD_SERVER_ORIGIN}/api/reminders-v2`;

export async function post(body: unknown, keepalive = false): Promise<Response> {
  return fetch(REMINDERS_API_URL, {
    method: 'POST',
    // No Content-Type header → text/plain → CORS simple request (no preflight).
    body: JSON.stringify(body),
    keepalive,
  });
}

/** The ID token for a Drive-verified cancel (hard delete); null on any other lane or failure. */
export async function cancelProofFor(backend: ReminderBackend): Promise<string | null> {
  switch (backend) {
    case 'google-drive':
      return new GoogleDriveAdapter(googleDriveConfig()).getReminderIdToken().catch(() => null);
    case 'dropbox':
    case 'github':
      return null;
    default: {
      // Exhaustive at compile time; at run time the file's provider is not
      // validated, so an unknown one cancels without proof, as it always has.
      const unlisted: never = backend;
      void unlisted;
      return null;
    }
  }
}

/** A cancel, with the ID token only when there is one: the route's zod
 *  `.optional()` takes a missing key but answers null with a 400 (US-17 AC1b). */
export function postCancel(token: string, idToken: string | null, keepalive = false): Promise<Response> {
  return post({ op: 'cancel', token, ...(idToken ? { idToken } : {}) }, keepalive);
}

/** A superseded enrolment's cancels that failed (US-11 AC20): each token with
 *  its retention time, provider and the record this browser had chosen (`chosenRecord`: the
 *  store and the sign-in). */
import { OWED_KEY } from '../src/lib/browser-keys';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
type Owed = { keptAt: number; token: string; provider: ReminderBackend; record: string };

function owed(): Owed[] {
  try {
    const list: unknown = JSON.parse(safeGetItem(OWED_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((o): o is Owed => typeof o?.token === 'string' && o.token !== '' && typeof o.record === 'string') : [];
  } catch {
    return [];
  }
}

function keepOwed(list: Owed[]): void {
  if (list.length > 0) safeSetItem(OWED_KEY, JSON.stringify(list));
  else safeRemoveItem(OWED_KEY);
}

/** Kept only while this page is on the chosen record, so the entry names the page's own record. */
export function oweCancel(token: string, provider: ReminderBackend): void {
  if (pageOnChosenRecord()) keepOwed([...owed().filter((o) => o.token !== token), { token, provider, record: chosenRecord(), keptAt: Date.now() }]);
}

/** A Turn on the server took may have turned an owed token's row back on (rows are keyed by address): none is sent. */
export function forgetOwedCancels(): void {
  safeRemoveItem(OWED_KEY);
}

/** An entry from an earlier sign-in: a log-off came since, so its record is never open here again. */
function signInEnded(record: string): boolean {
  try {
    return chosenRecord(String((JSON.parse(record) as unknown[])[0])) !== record;
  } catch {
    return true;
  }
}

/** Sends each owed cancel of the record open now again, one at a time, and forgets it once it lands.
 *  A token `isActive` says the record holds active is consent: forgotten, never cancelled (I3).
 *  `loaded` false (an on-device fallback page holds another record than the chosen one): none is sent.
 *  Another tab can switch the chosen record at any time, so the page must be on it, read again before sending. */
export async function retryOwedCancels(isActive: (token: string) => boolean, loaded: boolean): Promise<void> {
  // Prune even on a device fallback or another record, before any proof lookup.
  const entries = owed();
  const cutoff = Date.now() - MAX_AGE_MS;
  const fresh = entries.filter(({ keptAt }) => Number.isFinite(keptAt) && keptAt >= cutoff);
  if (fresh.length !== entries.length) keepOwed(fresh);
  for (const { token, provider, record } of fresh) {
    const ours = loaded && pageOnChosenRecord() && record === chosenRecord();
    const proof = ours ? await cancelProofFor(provider) : null;
    if (!owed().some((o) => o.token === token)) continue; // another tab's Turn on dropped it meanwhile
    if (ours && !(pageOnChosenRecord() && record === chosenRecord())) continue; // switched meanwhile: kept for its own open
    const done = ours ? isActive(token) || await postCancel(token, proof).then((res) => res.ok, () => false) : signInEnded(record);
    if (done) keepOwed(owed().filter((o) => o.token !== token));
  }
}

export function reminderSaveError(error: unknown): never {
  if (error instanceof Error && 'cause' in error && error.cause === 'unconfirmed-mirrored') throw new Error('Not synced yet. Your changes are on this browser.');
  throw error;
}
