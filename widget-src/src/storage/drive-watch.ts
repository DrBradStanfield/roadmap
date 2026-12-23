import { answerOutcome, ROADMAP_FILE_NAME, sleepUntilAborted, catchUpAfterFailure, StorageError, jsonBody, fetchOrFail } from '@roadmap/health-core/adapter';
import { DRIVE_API } from '@roadmap/health-core/drive-rest';
import { ready, transition } from './watch-retry';
import { isSignedOut } from './sign-in-state';

export interface DriveWatchHost {
  // All record copies found on the last read or write.
  // A cached id alone may name a losing copy.
  readonly recordIds: ReadonlySet<string>;
  cachedFileId(fileName: string): string | undefined;
  authHeaders(): Promise<Record<string, string>>;
  // Note a refused access token before rethrowing the error.
  refused(error: unknown): never;
}

// Drive has no browser long-poll. Push channels need a public webhook.
const CHANGES_POLL_MS = 3_000;

interface DriveChangesPage {
  newStartPageToken?: string;
  nextPageToken?: string;
  changes?: { fileId?: string }[];
}

export async function driveWatchLoop(host: DriveWatchHost, fileName: string, onChange: () => void, signal: AbortSignal): Promise<void> {
  let retry = ready;
  // Sign-out must stop both retries and an established watch until reload.
  while (!signal.aborted && !isSignedOut('google-drive')) {
    try {
      let token = await startPageToken(host, signal);
      catchUpAfterFailure(retry.ms, signal, onChange);
      while (!signal.aborted && !isSignedOut('google-drive')) {
        const url = `${DRIVE_API}/changes?pageToken=${encodeURIComponent(token)}&pageSize=100`
          + '&fields=newStartPageToken,nextPageToken,changes(fileId)';
        const page: DriveChangesPage = await jsonBody(await changesRequest(host, url, signal));
        const ours = [...(fileName === ROADMAP_FILE_NAME ? host.recordIds : []), host.cachedFileId(fileName)].filter(Boolean);
        if (page.changes?.some((c) => !ours.length || ours.includes(c.fileId)) && !signal.aborted) onChange();
        // Drive's nextPageToken means more pages of the same batch.
        token = page.nextPageToken ?? page.newStartPageToken ?? token;
        retry = transition(retry, 'success');
        await sleepUntilAborted(CHANGES_POLL_MS, signal);
      }
    } catch {
      retry = transition(retry, { failed: 'google-drive' });
      await sleepUntilAborted(retry.ms, signal);
    }
  }
}

async function startPageToken(host: DriveWatchHost, signal: AbortSignal): Promise<string> {
  const res = await changesRequest(host, `${DRIVE_API}/changes/startPageToken`, signal);
  const json = await jsonBody<{ startPageToken?: string }>(res);
  if (!json.startPageToken) throw new StorageError('Google Drive returned no start page token.', undefined, undefined, undefined, undefined, 'no-answer');
  return json.startPageToken;
}

// Keep the call deadline as well as the loop signal so a stalled request reaches back-off.
async function changesRequest(host: DriveWatchHost, url: string, signal: AbortSignal): Promise<Response> {
  const res = await fetchOrFail('Google Drive', url, { headers: await host.authHeaders(), signal });
  if (!res.ok) host.refused(new StorageError(`Google Drive watch failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status)));
  return res;
}
