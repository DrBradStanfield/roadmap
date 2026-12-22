import { answerOutcome, BusyError, ConflictError, fetchOrFail, jsonBody, StorageError, type DocumentAccess, type ReadResult, type StorageAdapter, type StoredFile, type WriteResult } from './adapter';
import { TRANSFER_DEADLINE_MS } from './transfer-deadline';

export const DROPBOX_TOKEN_URL = 'https://api.dropboxapi.com/oauth2/token';
export const DOWNLOAD_URL = 'https://content.dropboxapi.com/2/files/download';
// An upload with no answer may have landed.
export const UPLOAD_URL = 'https://content.dropboxapi.com/2/files/upload';
const LIST_URL = 'https://api.dropboxapi.com/2/files/list_folder';
const LIST_CONTINUE_URL = 'https://api.dropboxapi.com/2/files/list_folder/continue';
const DELETE_URL = 'https://api.dropboxapi.com/2/files/delete_v2';

const PROVIDER = 'Dropbox';

const request = (url: string | URL, init?: Parameters<typeof fetchOrFail>[2]): Promise<Response> => fetchOrFail(PROVIDER, url, init);

function parseApiResult(res: Response): Record<string, unknown> | null {
  const header = res.headers.get('dropbox-api-result');
  if (!header) return null;
  try {
    return JSON.parse(header) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// Fetch rejects header characters outside ISO-8859-1. Dropbox requires non-ASCII as \uXXXX.
export function dropboxApiArg(arg: object): string {
  return JSON.stringify(arg).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function errorSummary(text: string): string | null {
  try {
    const summary = (JSON.parse(text) as { error_summary?: unknown }).error_summary;
    return typeof summary === 'string' ? summary : null;
  } catch {
    return null;
  }
}

// Dropbox uses 409 for every UploadError. A full Dropbox must fail without retrying.
function uploadRefusal(text: string): Error {
  const summary = errorSummary(text);
  if (summary === null || /^path\/(conflict|too_many_write_operations)\b/.test(summary)) {
    return new ConflictError(`${PROVIDER} write conflict: ${text}`);
  }
  if (summary.startsWith('path/insufficient_space')) {
    // "Nothing was written" goes in the hint: SyncManager swaps the hint when an earlier attempt may have landed.
    return new StorageError(`${PROVIDER} is full`, 'Nothing was written. Free up space in Dropbox, then try again.', undefined, 409, 'storage-full', 'refused');
  }
  return new StorageError(`${PROVIDER} write failed (409): ${text}`, undefined, undefined, 409, undefined, 'refused');
}

// Only a not_found summary means absence on 409. Other errors must never count as a successful delete.
// Read once because the iOS engine's Response has no clone().
async function expectNotFound(res: Response, what: string): Promise<void> {
  const summary = errorSummary(await res.text());
  if (summary !== null && /^path(_lookup)?\/not_found\b/.test(summary)) return;
  throw new StorageError(`${PROVIDER} ${what} failed (409): ${summary ?? 'unreadable reply'}`, undefined, undefined, 409, undefined, 'refused');
}

function pathArg(ref: string): string {
  return ref.startsWith('id:') ? ref : `/${ref}`;
}

function download(accessToken: string, ref: string, signal?: AbortSignal, timeoutMs?: number): Promise<Response> {
  return request(DOWNLOAD_URL, {
    timeoutMs,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Dropbox-API-Arg': dropboxApiArg({ path: pathArg(ref) }),
    },
    signal,
  });
}

export async function dropboxRead(accessToken: string, fileName: string, signal?: AbortSignal): Promise<ReadResult> {
  const res = await download(accessToken, fileName, signal);
  if (res.status === 409) {
    await expectNotFound(res, 'read');
    return { body: null, version: null };
  }
  if (!res.ok) throw new StorageError(`${PROVIDER} read failed (${res.status}): ${await res.text()}`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
  const meta = parseApiResult(res);
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : null;
  } catch (error) {
    throw new StorageError(`${PROVIDER} read failed: file is not valid JSON (possible corruption).`, undefined, error, undefined, undefined, 'no-answer');
  }
  return { body, version: (meta?.rev as string) ?? null };
}

/** `ref` is a folder-relative path or listing `id:...`; the connector uses ids so assistant-supplied names never form a path. */
export async function dropboxDownload(accessToken: string, ref: string, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const res = await download(accessToken, ref, signal, TRANSFER_DEADLINE_MS.document);
  if (!res.ok) throw new StorageError(`${PROVIDER} download failed (${res.status})`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
  return new Uint8Array(await res.arrayBuffer());
}

// Use a collision-safe ref. Dropbox overwrites whatever is there.
export async function dropboxUploadDocument(accessToken: string, ref: string, bytes: Blob | Uint8Array<ArrayBuffer>): Promise<void> {
  const arg = { path: `/${ref}`, mode: { '.tag': 'overwrite' }, autorename: false, mute: true };
  const res = await request(UPLOAD_URL, {
    timeoutMs: TRANSFER_DEADLINE_MS.document,
    mayHaveWritten: true,
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/octet-stream',
      'Dropbox-API-Arg': dropboxApiArg(arg),
    },
    body: bytes,
  });
  if (!res.ok) {
    // too_many_write_operations means another write held the folder lock.
    const busy = res.status === 429 || (res.status === 409 && /^path\/too_many_write_operations\b/.test(errorSummary(await res.text()) ?? ''));
    if (busy) throw new BusyError(`${PROVIDER} document write refused as busy (${res.status}).`, retryAfterMs(res.headers.get('Retry-After')), res.status);
    throw new StorageError(`${PROVIDER} document write failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status, true));
  }
}

/** Parses `Retry-After` (seconds) into ms, or 0 if absent. */
function retryAfterMs(header: string | null): number {
  const seconds = Number(header);
  return header && Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0;
}

interface DropboxEntry {
  id: string;
  name: string;
  size: number;
  /** ISO 8601 `server_modified`. */
  modified: string;
}

// Dropbox caps the first page request at 2000. An empty folder name means the app root.
export async function dropboxListFolder(accessToken: string, folder: string, signal?: AbortSignal, limit = Infinity): Promise<DropboxEntry[]> {
  const entries: DropboxEntry[] = [];
  let url = LIST_URL;
  let body: object = {
    path: folder ? `/${folder}` : '', recursive: false, include_deleted: false,
    ...(Number.isFinite(limit) ? { limit: Math.min(limit, 2000) } : null),
  };
  for (;;) {
    const res = await request(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    if (res.status === 409 && url === LIST_URL) {
      await expectNotFound(res, 'list');
      return [];
    }
    if (!res.ok) throw new StorageError(`${PROVIDER} list failed (${res.status})`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
    const page = await jsonBody<{ entries?: Array<Record<string, unknown>>; cursor?: string; has_more?: boolean }>(res);
    for (const entry of page.entries ?? []) {
      if (entry['.tag'] !== 'file' || typeof entry.id !== 'string' || typeof entry.name !== 'string') continue;
      entries.push({
        id: entry.id,
        name: entry.name,
        size: typeof entry.size === 'number' ? entry.size : 0,
        modified: typeof entry.server_modified === 'string' ? entry.server_modified : '',
      });
    }
    if (!page.has_more || !page.cursor || entries.length >= limit) return entries;
    url = LIST_CONTINUE_URL;
    body = { cursor: page.cursor };
  }
}

async function dropboxDelete(accessToken: string, fileName: string, signal?: AbortSignal): Promise<void> {
  const res = await request(DELETE_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ path: `/${fileName}` }),
    signal,
  });
  if (res.status === 409) return expectNotFound(res, 'delete');
  if (!res.ok) throw new StorageError(`${PROVIDER} delete failed (${res.status})`, undefined, undefined, res.status, undefined, answerOutcome(res.status, true));
}

// A null expectedVersion means create only. Keep strict_conflict on rev updates.
// Without it Dropbox silently re-creates a deleted file and resurrects an erased record.
export async function dropboxWrite(
  accessToken: string,
  fileName: string,
  body: object,
  expectedVersion: string | null,
  signal?: AbortSignal,
): Promise<WriteResult> {
  const arg = {
    path: `/${fileName}`,
    mode: expectedVersion == null ? { '.tag': 'add' } : { '.tag': 'update', update: expectedVersion },
    autorename: false,
    mute: true,
    strict_conflict: expectedVersion != null,
  };
  const res = await request(UPLOAD_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/octet-stream',
      'Dropbox-API-Arg': dropboxApiArg(arg),
    },
    body: JSON.stringify(body),
    signal,
    mayHaveWritten: true,
  });
  if (res.status === 409) throw uploadRefusal(await res.text());
  if (!res.ok) throw new StorageError(`${PROVIDER} write failed (${res.status}): ${await res.text()}`, undefined, undefined, res.status, undefined, answerOutcome(res.status, true));
  const meta = await jsonBody<{ rev?: string }>(res);
  if (!meta.rev) throw new StorageError(`${PROVIDER} write returned no rev.`, undefined, undefined, undefined, undefined, 'may-have-landed');
  return { version: meta.rev };
}

// Keep the hosted token scoped to one request. The hosted server must never opt into document writes.
export class DropboxAdapter implements StorageAdapter {
  readonly id = 'dropbox' as const;
  readonly label = PROVIDER;

  constructor(
    private readonly accessToken: string,
    private readonly options: DocumentAccess = {},
  ) {}

  read(fileName: string, signal?: AbortSignal): Promise<ReadResult> {
    return dropboxRead(this.accessToken, fileName, signal);
  }

  write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal): Promise<WriteResult> {
    return dropboxWrite(this.accessToken, fileName, body, expectedVersion, signal);
  }

  async readDocument(ref: string, signal?: AbortSignal): Promise<Blob> {
    return new Blob([await dropboxDownload(this.accessToken, ref, signal)]);
  }

  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    if (this.options.documents !== 'write') throw new StorageError('The hosted server does not write uploaded documents.', undefined, undefined, undefined, undefined, 'refused');
    return dropboxUploadDocument(this.accessToken, ref, bytes);
  }

  async list(folder: string, signal?: AbortSignal, limit?: number): Promise<StoredFile[]> {
    return (await dropboxListFolder(this.accessToken, folder, signal, limit)).map((e) => ({
      name: folder ? `${folder}/${e.name}` : e.name, ref: e.id, size: e.size, modified: e.modified,
    }));
  }

  remove(fileName: string, signal?: AbortSignal): Promise<void> {
    return dropboxDelete(this.accessToken, fileName, signal);
  }
}
