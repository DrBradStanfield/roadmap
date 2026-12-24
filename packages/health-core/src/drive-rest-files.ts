import {
  answerOutcome,
  ConflictError,
  fetchOrFail,
  jsonBody,
  StorageError,
  type StorageFailureReason,
  type StoredFile,
} from './adapter';
import { documentKey } from './document-rows';
import { documentUploadMs, TRANSFER_DEADLINE_MS } from './transfer-deadline';

export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export const DRIVE_FOLDER_NAME = 'Health Plan by Dr Brad';
export const DRIVE_LEGACY_FOLDER_NAME = 'Health Roadmap by Dr Brad';
export const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';

export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
// The only scope. Drive classifies drive.file as non-sensitive.
export const GOOGLE_DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';

export function auth(accessToken: string): Record<string, string> {
  return { Authorization: `Bearer ${accessToken}` };
}

// Drive quotes with ' and escapes with \. Escape the backslash first
// or a trailing backslash can swallow the closing quote.
function quoted(name: string): string {
  return name.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export const PROVIDER = 'Google Drive';

export const request = (url: string | URL, init?: Parameters<typeof fetchOrFail>[2]): Promise<Response> => fetchOrFail(PROVIDER, url, init);

// Drive limits are retryable even on a 403.
// dailyLimitExceededUnreg means no valid credentials.
const LIMITS: ReadonlySet<string> = new Set(['rateLimitExceeded', 'userRateLimitExceeded', 'dailyLimitExceeded']);

function limitOf(status: number, text: string): StorageFailureReason | undefined {
  if (status !== 403) return undefined;
  try {
    const errors = (JSON.parse(text) as { error?: { errors?: unknown } } | null)?.error?.errors;
    const said = Array.isArray(errors) ? errors.map((e) => String((e as { reason?: unknown } | null)?.reason)) : [];
    return said.some((reason) => LIMITS.has(reason)) ? 'rate-limited' : said.includes('storageQuotaExceeded') ? 'storage-full' : undefined;
  } catch {
    return undefined;
  }
}

// Set wrote for file writes that may have landed, including deletes.
// A folder create stores no file.
export async function fail(what: string, res: Response, wrote = false): Promise<never> {
  const text = await res.text();
  throw new StorageError(`${PROVIDER} ${what} failed (${res.status}): ${text}`, undefined, undefined, res.status, limitOf(res.status, text), answerOutcome(res.status, wrote));
}

// Drive allows duplicate names. oldestFirst lets devices pick the same copy.
export async function driveFindFileId(
  accessToken: string,
  name: string,
  parentId?: string,
  signal?: AbortSignal,
  oldestFirst = false,
): Promise<string | undefined> {
  const q = encodeURIComponent(
    `name='${quoted(name)}' and trashed=false${parentId ? ` and '${parentId}' in parents` : ''}`,
  );
  const order = oldestFirst ? '&orderBy=createdTime' : '';
  const res = await request(`${DRIVE_API}/files?q=${q}&spaces=drive&fields=files(id)&pageSize=1${order}`, {
    headers: auth(accessToken),
    signal,
  });
  if (!res.ok) await fail('lookup', res);
  return (await jsonBody<{ files?: Array<{ id: string }> }>(res)).files?.[0]?.id;
}

// Check both names to avoid giving the user a second app folder.
export async function driveFindFolder(
  accessToken: string,
  names: readonly string[] = [DRIVE_FOLDER_NAME, DRIVE_LEGACY_FOLDER_NAME],
  parentId?: string,
  signal?: AbortSignal,
): Promise<{ id: string; name: string } | undefined> {
  const anyName = names.map((name) => `name='${quoted(name)}'`).join(' or ');
  const q = encodeURIComponent(
    `(${anyName}) and mimeType='${DRIVE_FOLDER_MIME}' and trashed=false${parentId ? ` and '${parentId}' in parents` : ''}`,
  );
  const res = await request(`${DRIVE_API}/files?q=${q}&fields=files(id,name)&pageSize=1`, {
    headers: auth(accessToken),
    signal,
  });
  if (!res.ok) await fail('folder lookup', res);
  return (await jsonBody<{ files?: Array<{ id: string; name: string }> }>(res)).files?.[0];
}

export async function driveCreateFolder(accessToken: string, name: string, parentId?: string, signal?: AbortSignal): Promise<string> {
  const res = await request(`${DRIVE_API}/files?fields=id`, {
    method: 'POST',
    headers: { ...auth(accessToken), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: DRIVE_FOLDER_MIME, ...(parentId ? { parents: [parentId] } : null) }),
    signal,
  });
  if (!res.ok) await fail('folder create', res);
  const id = (await jsonBody<{ id?: string }>(res)).id;
  if (!id) throw new StorageError(`${PROVIDER} folder create returned no id.`, undefined, undefined, undefined, undefined, 'no-answer');
  return id;
}

export async function driveEnsureSubfolder(accessToken: string, name: string, parentId: string): Promise<string> {
  return (await driveFindFolder(accessToken, [name], parentId))?.id ?? (await driveCreateFolder(accessToken, name, parentId));
}

// Drive treats imports/pending-x.json as one flat name.
export async function driveListByPrefix(accessToken: string, prefix: string, signal?: AbortSignal): Promise<StoredFile[]> {
  const q = encodeURIComponent(`name contains '${quoted(prefix)}' and trashed = false`);
  const res = await request(`${DRIVE_API}/files?q=${q}&fields=files(id,name,size,modifiedTime)&pageSize=100`, { headers: auth(accessToken), signal });
  if (!res.ok) await fail('list', res);
  const files = (await jsonBody<{ files?: Array<{ id: string; name: string; size?: string; modifiedTime?: string }> }>(res)).files ?? [];
  return files.filter((f) => f.name.startsWith(prefix)).map((f) => ({ name: f.name, ref: f.id, size: Number(f.size ?? 0), modified: f.modifiedTime ?? '' }));
}

export async function driveDelete(accessToken: string, fileId: string, signal?: AbortSignal): Promise<void> {
  const res = await request(`${DRIVE_API}/files/${encodeURIComponent(fileId)}`, { method: 'DELETE', headers: auth(accessToken), signal });
  if (!res.ok && res.status !== 404) await fail('delete', res, true);
}

export function driveCreateFile(
  accessToken: string,
  name: string,
  contentType: string,
  content: Blob | string,
  parentId: string,
  signal?: AbortSignal,
): Promise<Response> {
  const metadata = { name, parents: [parentId] };
  const boundary = 'rm_boundary_health_roadmap';
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`,
    content,
    `\r\n--${boundary}--`,
  ]);
  return request(`${UPLOAD}/files?uploadType=multipart&fields=id,version,trashed`, {
    method: 'POST',
    headers: { ...auth(accessToken), 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
    timeoutMs: documentUploadMs(body.size),
    signal, mayHaveWritten: true, // A create with no answer may have landed.
  });
}

// Refs must be unique. Drive allows same-named duplicates after an interrupted save.
// They must have identical bytes because downloads resolve by name.
export async function driveUploadDocument(accessToken: string, name: string, bytes: Blob, parentId: string): Promise<void> {
  const res = await driveCreateFile(accessToken, name, bytes.type || 'application/octet-stream', bytes, parentId);
  if (!res.ok) {
    const text = await res.text();
    throw new StorageError(`${PROVIDER} document create failed (${res.status}).`, undefined, undefined, res.status, limitOf(res.status, text), answerOutcome(res.status, true));
  }
  // The folder can be trashed after the caller's check. An original in the trash is not stored.
  if ((await jsonBody<{ trashed?: boolean }>(res)).trashed) throw new StorageError(`${PROVIDER} put the document in the trash.`, undefined, undefined, undefined, undefined, 'may-have-landed');
}

// Names repeat across folders. Drive lists each file's checksum, so the right one is known without a download.
// Google does not document the checksum's form. Anything but 64 hex digits counts as none.
async function findOriginal(accessToken: string, name: string, parent: string | (() => Promise<string>), signal?: AbortSignal, contentHash?: string | null): Promise<string | undefined> {
  const others = new Set<string>();
  let named = 0;
  let page: string | undefined;
  if (contentHash) do {
    const query = `q=${encodeURIComponent(`name='${quoted(name)}' and trashed=false`)}&spaces=drive&fields=files(id,sha256Checksum),nextPageToken,incompleteSearch&pageSize=1000`;
    const res = await request(`${DRIVE_API}/files?${query}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, { headers: auth(accessToken), signal });
    if (!res.ok) await fail('lookup', res);
    const found = await jsonBody<{ files?: Array<{ id: string; sha256Checksum?: string }>; nextPageToken?: string; incompleteSearch?: boolean }>(res);
    for (const { id, sha256Checksum = '' } of found.files ?? []) {
      if (documentKey(sha256Checksum.toLowerCase()) === contentHash) return id;
      if (/^[0-9a-f]{64}$/i.test(sha256Checksum)) others.add(id);
    }
    // An unfinished search is not a missing file.
    if (!found.files || found.incompleteSearch || (page && page === found.nextPageToken)) throw new StorageError(`${PROVIDER} document lookup is incomplete.`, undefined, undefined, undefined, undefined, 'no-answer');
    named += found.files.length;
    page = found.nextPageToken;
  } while (page);
  const id = await driveFindFileId(accessToken, name, typeof parent === 'string' ? parent : await parent(), signal);
  return id && (named < 2 || !others.has(id)) ? id : undefined; // several files share the name: only a match may open
}

// The engine shim lacks res.blob(). A `parent` function runs only when the checksum finds nothing.
export async function driveDownloadDocument(accessToken: string, name: string, parent: string | (() => Promise<string>), signal?: AbortSignal, contentHash?: string | null): Promise<Blob> {
  const id = await findOriginal(accessToken, name, parent, signal, contentHash);
  if (!id) throw new StorageError(`${PROVIDER} document not found.`, undefined, undefined, undefined, 'not-found', 'refused');
  const res = await request(`${DRIVE_API}/files/${id}?alt=media`, { headers: auth(accessToken), signal, timeoutMs: TRANSFER_DEADLINE_MS.document });
  if (!res.ok) throw new StorageError(`${PROVIDER} document read failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
  return new Blob([await res.arrayBuffer()], { type: res.headers.get('content-type') ?? '' });
}

// Unconditional overwrite. Drive offers no version precondition.
export async function driveUpdateFile(accessToken: string, fileId: string, json: string, signal?: AbortSignal): Promise<string> {
  const res = await request(`${UPLOAD}/files/${fileId}?uploadType=media&fields=id,version`, {
    method: 'PATCH',
    headers: { ...auth(accessToken), 'Content-Type': 'application/json' },
    body: json,
    signal, mayHaveWritten: true,
  });
  if (!res.ok) await fail('write', res, true);
  return JSON.stringify([fileId, String((await jsonBody<{ version?: string }>(res)).version ?? '')]);
}

// Drive's change counter is read-only. Bind it to the file id
// so another read cannot rebind an older token.
export async function driveFileVersion(accessToken: string, fileId: string, signal?: AbortSignal): Promise<string | null> {
  const res = await request(`${DRIVE_API}/files/${fileId}?fields=version`, { headers: auth(accessToken), signal });
  if (res.status === 404) return null;
  if (!res.ok) await fail('version read', res);
  const version = (await jsonBody<{ version?: string }>(res)).version;
  return version == null ? null : JSON.stringify([fileId, version]);
}

// Drive accepts writes to trashed files by id. Check cached ids or writes land in the trash.
// Other devices cannot find a renamed file by its old name.
export async function driveFileIsLive(accessToken: string, fileId: string, name?: string, signal?: AbortSignal): Promise<boolean> {
  const res = await request(`${DRIVE_API}/files/${fileId}?fields=id,name,trashed`, { headers: auth(accessToken), signal });
  if (res.status === 404) return false;
  if (!res.ok) await fail('lookup', res);
  const meta = await jsonBody<{ name?: string; trashed?: boolean }>(res);
  return meta.trashed !== true && (name === undefined || meta.name === name);
}

// A writer can land between the version check and upload.
// SyncManager must verify after writing to catch lost rows.
export async function driveUpdateIfVersion(
  accessToken: string,
  fileId: string,
  json: string,
  expectedVersion: string | null,
  signal?: AbortSignal,
): Promise<string> {
  await driveCheckVersion(accessToken, fileId, expectedVersion, signal);
  return driveUpdateFile(accessToken, fileId, json, signal);
}

// A failure here stored nothing.
export async function driveCheckVersion(accessToken: string, fileId: string, expectedVersion: string | null, signal?: AbortSignal): Promise<void> {
  if (await driveFileVersion(accessToken, fileId, signal) !== expectedVersion) {
    throw new ConflictError(`${PROVIDER} file identity or version changed since it was read`);
  }
}

// Null can mean a 404, an empty file or JSON null.
export async function driveDownloadJson(accessToken: string, fileId: string, signal?: AbortSignal): Promise<unknown | null> {
  const res = await request(`${DRIVE_API}/files/${fileId}?alt=media`, { headers: auth(accessToken), signal });
  if (res.status === 404) return null;
  if (!res.ok) await fail('read', res);
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new StorageError(`${PROVIDER} read failed: file is not valid JSON (possible corruption).`, undefined, error, undefined, undefined, 'no-answer');
  }
}
