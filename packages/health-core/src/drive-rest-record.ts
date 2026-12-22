import {
  ConflictError,
  LostUpdateError,
  ROADMAP_FILE_NAME,
  jsonBody,
  StorageError,
  UNREACHABLE_HINT,
  type ReadResult,
  type WriteResult,
} from './adapter';
import {
  auth,
  DRIVE_API,
  driveCheckVersion,
  driveCreateFile,
  driveDownloadJson,
  driveFileVersion,
  driveUpdateFile,
  fail,
  PROVIDER,
  request,
} from './drive-rest-files';
import { withHeld } from './erase-held';
import { counterOf, MAX_COUNTER, SchemaTooNewError } from './migrate';
import { ROADMAP_DOC } from './roadmap-doc';
import { CURRENT_SCHEMA_VERSION, type RoadmapFile } from './roadmap-file';
import { isRecordRefusal, verifyPersistedFile } from './sync-manager';

// Drive allows duplicate filenames. Reads merge readable copies.
// Drive has no CAS. Version checks narrow races but cannot close them.

interface RecordCopy { id: string; createdTime?: string }
const recordContext = () => ({ deviceId: 'drive-record-discovery', now: new Date().toISOString() });
const LANDED_HINT = 'A save may already have landed. Keep your local copy and read the record again. No copies were removed.';
const ERASE_KEPT_COPY = 'One copy of health-roadmap.json in Google Drive could not be read (damaged, or from a newer version of the app), so the erase left it untouched. You can delete it in Google Drive.';
const DAMAGED_HINT = 'Your plan loaded from the other copies. Nothing was written. Saving resumes once that health-roadmap.json in Google Drive is repaired or renamed.';

/** Preserve status and reason so 401 still triggers reconnect/refresh, while keeping outcome may-have-landed. */
const uncertain = (message: string, error: unknown): StorageError =>
  new StorageError(message, LANDED_HINT, error, error instanceof StorageError ? error.status : undefined, error instanceof StorageError ? error.reason : undefined, 'may-have-landed');

const unusable = (message: string): StorageError => new StorageError(message, undefined, undefined, undefined, undefined, 'no-answer');

const refused = (message: string, error: StorageError): StorageError =>
  new StorageError(message, UNREACHABLE_HINT, error, error.status, error.reason, 'refused');

// A create may have landed even on timeout, 408, 429 or 5xx.
const createFailed = (message: string, error: unknown): StorageError =>
  error instanceof StorageError && error.outcome === 'refused' ? refused(message, error) : uncertain(message, error);

// Treat only these PATCH statuses as refusals, excluding rate limits. Even a 401 may have landed.
const PATCH_REFUSED: ReadonlySet<number> = new Set([400, 403, 404]);

const updateFailed = (message: string, error: unknown): StorageError =>
  error instanceof StorageError && error.status !== undefined && PATCH_REFUSED.has(error.status) && error.reason !== 'rate-limited'
    ? refused(message, error)
    : uncertain(message, error);

/** Drive search lags behind create, so any id in `known` missed by search is fetched by id. Mutates `known` to the found copies. */
async function discoverRecord(token: string, known: Set<string>, signal?: AbortSignal): Promise<RecordCopy[]> {
  const copies = new Map<string, RecordCopy>();
  const seen = new Set<string>();
  let page: string | undefined;
  do {
    signal?.throwIfAborted();
    // Shared core also runs in native JS engines without URL/URLSearchParams.
    const query = `q=${encodeURIComponent(`name='${ROADMAP_FILE_NAME}' and trashed=false`)}`
      + '&spaces=drive&fields=files(id%2CcreatedTime)%2CnextPageToken%2CincompleteSearch&pageSize=1000'
      + (page ? `&pageToken=${encodeURIComponent(page)}` : '');
    const res = await request(`${DRIVE_API}/files?${query}`, { headers: auth(token), signal });
    if (!res.ok) await fail('record lookup', res);
    const result = await jsonBody<{ files?: RecordCopy[]; nextPageToken?: string; incompleteSearch?: boolean }>(res);
    signal?.throwIfAborted();
    if (result.incompleteSearch || !Array.isArray(result.files)) throw unusable(`${PROVIDER} record enumeration is incomplete.`);
    for (const copy of result.files) {
      if (!copy.id || typeof copy.id !== 'string' || (copy.createdTime !== undefined && (typeof copy.createdTime !== 'string' || !Number.isFinite(Date.parse(copy.createdTime))))) {
        throw unusable(`${PROVIDER} record metadata is invalid.`);
      }
      const prior = copies.get(copy.id);
      if (prior && prior.createdTime !== copy.createdTime) throw unusable(`${PROVIDER} record metadata changed during enumeration.`);
      copies.set(copy.id, copy);
    }
    if (result.nextPageToken !== undefined && (typeof result.nextPageToken !== 'string' || !result.nextPageToken)) {
      throw unusable(`${PROVIDER} record continuation token is invalid.`);
    }
    page = result.nextPageToken;
    if (page) {
      if (seen.has(page)) throw unusable(`${PROVIDER} record enumeration repeated a page token.`);
      seen.add(page);
    }
  } while (page);
  for (const id of known) {
    if (copies.has(id)) continue;
    const res = await request(`${DRIVE_API}/files/${id}?fields=id,name,createdTime,trashed`, { headers: auth(token), signal });
    if (res.status === 404) continue;
    if (!res.ok) await fail('record lookup', res);
    const meta = await jsonBody<RecordCopy & { name?: string; trashed?: boolean }>(res);
    if (meta.name === ROADMAP_FILE_NAME && !meta.trashed) copies.set(id, { id, createdTime: meta.createdTime });
  }
  // If any copy lacks createdTime, sort all copies by id so dated and undated metadata are never mixed.
  const all = [...copies.values()];
  const dated = all.every((copy) => copy.createdTime !== undefined);
  all.sort((a, b) => (dated ? Date.parse(a.createdTime!) - Date.parse(b.createdTime!) : 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  known.clear();
  for (const copy of all) known.add(copy.id);
  return all;
}

async function recordSnapshot(token: string, known: Set<string>, signal?: AbortSignal, expectedId?: string): Promise<{ copies: RecordCopy[]; versions: string[]; token: string | null }> {
  const copies = await discoverRecord(token, known, signal);
  // Every transfer attempt must include the remembered copy even when another wins.
  if (expectedId && !copies.some(copy => copy.id === expectedId)) throw unusable(`${PROVIDER} record membership or contributing version changed`);
  const versions: string[] = [];
  for (const copy of copies) {
    const version = await driveFileVersion(token, copy.id, signal);
    if (version === null) throw new ConflictError(`${PROVIDER} record disappeared during discovery`);
    versions.push(version);
  }
  if (copies.length < 2) return { copies, versions, token: versions[0] ?? null };
  return { copies, versions, token: JSON.stringify({ driveRecord: 1, winner: copies[0].id, copies: copies.map((copy, i) => [copy.id, versions[i]]) }) };
}

// `of` binds readable targets to the snapshot that supplied their bytes.
// `readable` is the merged erase epoch. `seen` includes unreadable copies too.
interface Copies {
  of: string;
  targets: string[];
  readable: number;
  seen: number;
  refuse?: number | 'damaged';
}

function rawEraseEpoch(raw: unknown): number {
  return counterOf((raw as { meta?: { eraseEpoch?: unknown } } | null | undefined)?.meta?.eraseEpoch, 0);
}

async function downloadCopy(token: string, id: string, signal?: AbortSignal): Promise<unknown> {
  const res = await request(`${DRIVE_API}/files/${id}?alt=media`, { headers: auth(token), signal });
  if (res.status === 404) throw new ConflictError(`${PROVIDER} record disappeared during read`);
  if (!res.ok) await fail('read', res);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {}
  if (body === null) throw new StorageError(`${PROVIDER} read failed: a copy of the record is empty or not valid JSON.`, undefined, new SyntaxError('empty or invalid JSON'), undefined, undefined, 'no-answer');
  return body;
}

export async function readDriveRecord(token: string, known: Set<string>, signal?: AbortSignal, expectedId?: string): Promise<ReadResult> {
  const state = await recordSnapshot(token, known, signal, expectedId);
  if (!state.token) return { body: null, version: null };
  if (state.copies.length === 1) {
    // A single empty file reads as no record and can be overwritten.
    const body = await driveDownloadJson(token, state.copies[0].id, signal);
    signal?.throwIfAborted();
    return { body, version: state.token };
  }
  const context = recordContext();
  let merged: RoadmapFile | undefined;
  let refusal: unknown;
  let seen = 0;
  const targets: string[] = [];
  for (const copy of state.copies) {
    signal?.throwIfAborted();
    let raw: unknown;
    let parsed: RoadmapFile;
    try {
      raw = await downloadCopy(token, copy.id, signal);
      signal?.throwIfAborted();
      parsed = ROADMAP_DOC.migrate(raw, context);
    } catch (error) {
      // Saving over the winner could hide an unreadable copy's rows for good.
      if (!isRecordRefusal(error)) throw error;
      if (!(refusal instanceof SchemaTooNewError)) refusal = error;
      seen = Math.max(seen, rawEraseEpoch(raw));
      continue;
    }
    targets.push(copy.id);
    merged = merged ? ROADMAP_DOC.merge(merged, parsed, context) : parsed;
  }
  if (!merged) throw refusal;
  const readable = merged.meta.eraseEpoch ?? 0;
  const copies: Copies = {
    of: state.token, targets, readable, seen: Math.max(seen, readable),
    refuse: refusal instanceof SchemaTooNewError ? refusal.fileVersion : refusal ? 'damaged' : undefined,
  };
  return { body: merged, version: JSON.stringify({ driveRecord: 1, winner: state.copies[0].id, ...copies }) };
}

// Ordinary saves target the first readable copy. Only an erase may set everyCopy.
// An erase targets every readable copy and leaves unreadable copies untouched.
export async function writeDriveRecord(token: string, requested: object, expected: string | null, folder: () => Promise<string>, known: Set<string>, signal?: AbortSignal, { expectedId, everyCopy = false }: { expectedId?: string; everyCopy?: boolean } = {}): Promise<WriteResult & { fileId: string }> {
  const context = recordContext();
  let body = requested;
  const copies: Copies | null = expected?.startsWith('{') ? JSON.parse(expected) : null;
  if (copies?.refuse !== undefined) {
    const epoch = ROADMAP_DOC.migrate(body, context).meta.eraseEpoch ?? 0;
    // With unreadable copies, ordinary saves must exceed every epoch seen.
    // An erase retry may match the readable epoch. At the counter cap every save refuses.
    if (copies.seen >= MAX_COUNTER || (everyCopy ? epoch < copies.readable : epoch <= copies.seen)) {
      const ahead = !everyCopy && epoch > copies.readable;
      if (typeof copies.refuse === 'number') throw withHeld(new SchemaTooNewError(copies.refuse, CURRENT_SCHEMA_VERSION), ahead ? 'too-new' : null);
      throw withHeld(new StorageError(`A copy of the record in ${PROVIDER} could not be read, so saving is paused.`, DAMAGED_HINT, undefined, undefined, undefined, 'refused'), ahead ? 'damaged' : null);
    }
    if (epoch < copies.seen || (epoch === copies.seen && epoch > copies.readable)) body = { ...body, meta: { ...(body as RoadmapFile).meta, eraseEpoch: copies.seen + 1 } };
  }
  const state = await recordSnapshot(token, known, signal, expectedId);
  if (state.token !== (copies ? copies.of : expected)) throw new ConflictError(`${PROVIDER} record membership or contributing version changed`);
  const intended = ROADMAP_DOC.migrate(body, context);
  const json = JSON.stringify(body);

  async function verify(id: string) {
    try {
      signal?.throwIfAborted();
      const persisted = await driveDownloadJson(token, id, signal);
      signal?.throwIfAborted();
      if (persisted === null) throw new LostUpdateError(`${PROVIDER} canonical record missing after write`);
      verifyPersistedFile(ROADMAP_DOC, intended, ROADMAP_DOC.migrate(persisted, context), context);
    } catch (error) {
      if (error instanceof LostUpdateError) throw error;
      throw uncertain(`${PROVIDER} canonical record verification failed.`, error);
    }
  }

  let id = state.copies[0]?.id;
  if (!id) {
    let version: string;
    const parent = await folder();
    signal?.throwIfAborted();
    let res: Response;
    try {
      res = await driveCreateFile(token, ROADMAP_FILE_NAME, 'application/json', json, parent, signal);
      if (!res.ok) await fail('record create', res, true);
    } catch (error) {
      throw createFailed(`${PROVIDER} record create failed.`, error);
    }
    try {
      const created = await jsonBody<{ id?: string }>(res);
      if (!created.id) throw new Error('Create returned no ID');
      id = created.id;
      known.add(id);
      // Confirm by id, never by search: search lags create and a miss would make a duplicate copy.
      const confirmed = await driveFileVersion(token, id, signal);
      if (confirmed === null) throw new LostUpdateError(`${PROVIDER} record vanished after its create`);
      version = confirmed;
      if ((await discoverRecord(token, known, signal)).length > 1) {
        throw new LostUpdateError(`${PROVIDER} create landed alongside another record; reread and merge`);
      }
    } catch (error) {
      if (error instanceof LostUpdateError) throw error;
      throw uncertain(`${PROVIDER} record create failed.`, error);
    }
    await verify(id);
    return { version, fileId: id };
  }

  const winner = copies?.targets[0] ?? id;
  let result: WriteResult & { fileId: string } | undefined;
  let skipped = false;
  for (const [at, copy] of state.copies.entries()) {
    if (copy.id !== winner && !(everyCopy && copies?.targets.includes(copy.id))) continue;
    try {
      await driveCheckVersion(token, copy.id, state.versions[at], signal);
      const version = await driveUpdateFile(token, copy.id, json, signal).catch(error => {
        throw updateFailed(`${PROVIDER} record update failed.`, error);
      });
      await verify(copy.id);
      result ??= { version, fileId: copy.id };
    } catch (error) {
      if (!result || signal?.aborted) throw result ? uncertain(`${PROVIDER} record update failed.`, error) : error;
      // Even if the winner landed, retry the erase on every readable copy after rereading and merging.
      if (error instanceof ConflictError) throw error instanceof LostUpdateError ? error : new LostUpdateError(`${PROVIDER} a copy of the record moved during the erase; reread and merge`);
      skipped = true;
    }
  }
  if (!result) throw new ConflictError(`${PROVIDER} record membership changed`);
  if (body !== requested) result.written = body;
  const warning = [copies?.refuse !== undefined && ERASE_KEPT_COPY, skipped && UNREACHABLE_HINT].filter(Boolean).join(' ');
  return warning ? { ...result, warning } : result;
}
