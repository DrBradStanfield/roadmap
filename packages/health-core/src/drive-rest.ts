/** Share discovery across browser and server to avoid creating a second record. Restrict access to drive.file (US-32).
 * Drive v3 lacks conditional writes. Compare versions before upload and verify afterward because a writer can race the check. */
import {
  APPLE_HEALTH_FILE_NAME,
  ConflictError,
  ROADMAP_FILE_NAME,
  jsonBody,
  StorageError,
  untilAborted,
  type DocumentAccess,
  type ReadResult,
  type StorageAdapter,
  type StoredFile,
  type WriteOptions,
  type WriteResult,
} from './adapter';
import { splitDocumentRef } from './document-path';
import {
  auth,
  DRIVE_API,
  DRIVE_FOLDER_MIME,
  DRIVE_FOLDER_NAME,
  driveCreateFile,
  driveCreateFolder,
  driveDelete,
  driveDownloadDocument,
  driveDownloadJson,
  driveEnsureSubfolder,
  driveFileIsLive,
  driveFileVersion,
  driveFindFileId,
  driveFindFolder,
  driveListByPrefix,
  driveUpdateIfVersion,
  driveUploadDocument,
  fail,
  PROVIDER,
  request,
} from './drive-rest-files';
import { discoverCopies, readDriveRecord, writeDriveRecord } from './drive-rest-record';

export {
  DRIVE_API,
  DRIVE_FOLDER_MIME,
  DRIVE_FOLDER_NAME,
  DRIVE_LEGACY_FOLDER_NAME,
  driveCreateFile,
  driveCreateFolder,
  driveDownloadDocument,
  driveDownloadJson,
  driveEnsureSubfolder,
  driveFileIsLive,
  driveFileVersion,
  driveFindFileId,
  driveFindFolder,
  driveUpdateIfVersion,
  driveUploadDocument,
  GOOGLE_AUTHORIZE_URL,
  GOOGLE_DRIVE_SCOPE,
  GOOGLE_TOKEN_URL,
} from './drive-rest-files';
export { readDriveRecord, writeDriveRecord } from './drive-rest-record';

/** Scope token and id caches to one request to avoid retaining user state.
 * Only the phone may enable document writes. Hosted calls must never read or write originals. */
export class DriveAdapter implements StorageAdapter {
  readonly id = 'google-drive' as const;
  readonly label = PROVIDER;
  private readonly fileIds = new Map<string, string>();
  /** Document folder ids by ref folder ('' = the app folder), opted-in only.
   *  The promise is cached, so concurrent first writes share one find-or-create. */
  private readonly documentFolders = new Map<string, Promise<string>>();

  constructor(
    private readonly accessToken: string,
    private readonly options: DocumentAccess = {},
    /** Named-file lookups pick the oldest copy (`orderBy=createdTime`). The
     *  iPhone passes false: its HTTP allow-list (EngineHTTP.swift) has no orderBy. */
    private readonly oldestFirst = true,
    /** The record's copies as last found or made (US-10 AC4a). The iPhone
     *  passes one set to every adapter it makes, so a token refresh keeps it. */
    private readonly recordIds = new Set<string>(),
  ) {}

  /** Read the version before downloading. Otherwise a concurrent write can pair new version metadata with stale bytes and bypass the conflict check. */
  async read(fileName: string, signal?: AbortSignal): Promise<ReadResult> {
    if (fileName === ROADMAP_FILE_NAME) return readDriveRecord(this.accessToken, this.recordIds, signal);
    const fileId = await this.findFile(fileName, signal);
    if (!fileId) return { body: null, version: null };
    const version = await driveFileVersion(this.accessToken, fileId, signal);
    if (version == null) return { body: null, version: null }; // deleted between the two calls
    const body = await driveDownloadJson(this.accessToken, fileId, signal);
    // Null is a 404 (deleted after the version read) or a file that is empty
    // or holds `null`. Only a gone file reads with no version; an empty one
    // keeps it, so a save writes over it as it does the record (US-10 AC4).
    if (body == null && await driveFileVersion(this.accessToken, fileId, signal) == null) return { body: null, version: null };
    return { body, version };
  }

  /** Step 2 of design §7 (`driveUpdateIfVersion`); its `ConflictError` sends
   *  `SyncManager.save` round again. */
  async write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal, options?: WriteOptions): Promise<WriteResult> {
    if (fileName === ROADMAP_FILE_NAME) return writeDriveRecord(this.accessToken, body, expectedVersion, () => this.folderId(signal), this.recordIds, signal, { everyCopy: options?.everyCopy });
    const json = JSON.stringify(body);
    const fileId = await this.findFile(fileName, signal);

    if (!fileId) {
      // A first-ever create. If the caller thought there was a version, the
      // file it read has since been deleted or trashed — never silently
      // re-create it here: re-reading is what turns that into a decision.
      if (expectedVersion !== null) throw new ConflictError(`${PROVIDER} no longer holds that file`);
      const parentId = await this.folderId(signal);
      const res = await driveCreateFile(this.accessToken, fileName, 'application/json', json, parentId, signal);
      if (!res.ok) await fail('create', res, true);
      const created = await jsonBody<{ id?: string; version?: string }>(res);
      if (!created.id) throw new StorageError(`${PROVIDER} create returned no file id.`, undefined, undefined, undefined, undefined, 'may-have-landed');
      this.fileIds.set(fileName, created.id);
      return { version: JSON.stringify([created.id, String(created.version ?? '')]) };
    }

    return { version: await driveUpdateIfVersion(this.accessToken, fileId, json, expectedVersion, signal) };
  }

  /** Every copy of apple-health.json, so an erase or a turn-off leaves none behind (US-81 AC6). */
  async appleHealthCopyIds(): Promise<string[]> {
    const cached = this.fileIds.get(APPLE_HEALTH_FILE_NAME);
    return (await discoverCopies(this.accessToken, new Set(cached ? [cached] : []), undefined, APPLE_HEALTH_FILE_NAME)).map(({ id }) => id);
  }

  async readCopy(id: string): Promise<ReadResult> {
    const version = await driveFileVersion(this.accessToken, id);
    if (version === null) throw new ConflictError();
    return { version, body: await driveDownloadJson(this.accessToken, id) };
  }

  async writeCopy(id: string, body: object, expectedVersion: string | null): Promise<WriteResult> {
    return { version: await driveUpdateIfVersion(this.accessToken, id, JSON.stringify(body), expectedVersion) };
  }

  async readDocument(ref: string, signal?: AbortSignal, contentHash?: string | null): Promise<Blob> {
    const { name, parentId } = this.docTarget(ref, 'read', signal);
    return driveDownloadDocument(this.accessToken, name, parentId, signal, contentHash);
  }

  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    const { name, parentId } = this.docTarget(ref, 'write');
    return driveUploadDocument(this.accessToken, name, bytes, await parentId());
  }

  async list(folder: string, signal?: AbortSignal): Promise<StoredFile[]> {
    const files = await driveListByPrefix(this.accessToken, `${folder}/`, signal);
    // `remove` then pays one liveness GET, not a search (US-10 AC4b).
    for (const file of files) this.fileIds.set(file.name, file.ref);
    return files;
  }

  async remove(fileName: string, signal?: AbortSignal): Promise<void> {
    const fileId = await this.findFile(fileName, signal);
    if (!fileId) return;
    await driveDelete(this.accessToken, fileId, signal);
    this.fileIds.delete(fileName);
  }

  private async findFile(fileName: string, signal?: AbortSignal): Promise<string | undefined> {
    const cached = this.fileIds.get(fileName);
    // Only while it still names a live file: Drive serves a trashed file by
    // id, and the iPhone app keeps one instance for a token's hour (SE-6).
    if (cached && await driveFileIsLive(this.accessToken, cached, fileName, signal)) return cached;
    this.fileIds.delete(fileName);
    // No parent filter, exactly as the browser adapter searches: `drive.file`
    // already limits the result set to this app's own files, and a record
    // created before the folder existed still lives at the Drive root.
    const found = await driveFindFileId(this.accessToken, fileName, undefined, signal, this.oldestFirst);
    if (found) this.fileIds.set(fileName, found);
    return found;
  }

  /** Where a document ref lives, once the opt-in allows it. Without the
   *  opt-in this is the hosted server's refusal, word for word. */
  private docTarget(ref: string, verb: 'read' | 'write', signal?: AbortSignal): { name: string; parentId: () => Promise<string> } {
    if (this.options.documents !== 'write') throw new StorageError(`The hosted server does not ${verb} uploaded documents.`, undefined, undefined, undefined, undefined, 'refused');
    const { folder, name } = splitDocumentRef(ref);
    return { name, parentId: () => untilAborted(PROVIDER, this.documentFolder(folder), signal) }; // ends the wait, not the shared lookup
  }

  /** Find-or-create a document's folder ('Lab results') inside the app
   *  folder, as the browser adapter does; Drive needs real folder objects. A
   *  failed lookup is dropped from the cache, so the next call retries. */
  private documentFolder(folder: string | null): Promise<string> {
    const key = folder ?? '';
    let pending = this.documentFolders.get(key);
    if (!pending) {
      pending = folder
        ? this.documentFolder(null).then((root) => driveEnsureSubfolder(this.accessToken, folder, root))
        : this.recordFolder();
      this.documentFolders.set(key, pending);
      const settled = pending;
      settled.catch(() => {
        if (this.documentFolders.get(key) === settled) this.documentFolders.delete(key);
      });
    }
    return pending;
  }

  /** Follow the record’s parent id across renames so the browser can find originals.
   * Fall back by name only without a usable parent. Retry other failures to avoid filing in the wrong folder. */
  private async recordFolder(): Promise<string> {
    const fileId = await this.findFile(ROADMAP_FILE_NAME);
    const parents = fileId ? (await this.metadata<{ parents?: string[] }>(fileId, 'parents'))?.parents ?? [] : [];
    for (const parent of parents) {
      const folder = await this.metadata<{ mimeType?: string; trashed?: boolean; parents?: string[] }>(parent, 'mimeType,trashed,parents');
      // The Drive root is a folder with no parent of its own: never file documents there.
      if (folder?.mimeType === DRIVE_FOLDER_MIME && !folder.trashed && (folder.parents?.length ?? 0) > 0) return parent;
    }
    return this.folderId();
  }

  /** One file's fields; null when Drive says it is not there (404: gone, or not this app's to see). */
  private async metadata<T>(id: string, fields: string): Promise<T | null> {
    const res = await request(`${DRIVE_API}/files/${encodeURIComponent(id)}?fields=${fields}`, { headers: auth(this.accessToken) });
    if (res.status === 404) return null;
    if (!res.ok) await fail('folder lookup', res);
    return jsonBody<T>(res);
  }

  private async folderId(signal?: AbortSignal): Promise<string> {
    const found = await driveFindFolder(this.accessToken, undefined, undefined, signal);
    return found?.id ?? (await driveCreateFolder(this.accessToken, DRIVE_FOLDER_NAME, undefined, signal));
  }
}
