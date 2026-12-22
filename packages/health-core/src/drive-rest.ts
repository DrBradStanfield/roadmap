// Browser and server must discover the same Drive file or they can create a second record.
import {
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
import { readDriveRecord, writeDriveRecord } from './drive-rest-record';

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

// Keep tokens and id caches per connection.
// The hosted server must never opt into document access. Its writes are append-only clinical values.
export class DriveAdapter implements StorageAdapter {
  readonly id = 'google-drive' as const;
  readonly label = PROVIDER;
  private readonly fileIds = new Map<string, string>();
  // The empty key means the app folder. Share one find-or-create across concurrent writes.
  private readonly documentFolders = new Map<string, Promise<string>>();

  constructor(
    private readonly accessToken: string,
    private readonly options: DocumentAccess = {},
    // The iPhone passes false because its HTTP allow-list has no orderBy.
    private readonly oldestFirst = true,
    // Share the record's copy ids across adapters so a token refresh keeps them.
    private readonly recordIds = new Set<string>(),
  ) {}

  // Read the version first. Pairing old bytes with a concurrent writer's new version
  // would pass the pre-upload check and silently drop their row.
  async read(fileName: string, signal?: AbortSignal): Promise<ReadResult> {
    if (fileName === ROADMAP_FILE_NAME) return readDriveRecord(this.accessToken, this.recordIds, signal);
    const fileId = await this.findFile(fileName, signal);
    if (!fileId) return { body: null, version: null };
    const version = await driveFileVersion(this.accessToken, fileId, signal);
    if (version == null) return { body: null, version: null };
    const body = await driveDownloadJson(this.accessToken, fileId, signal);
    // An empty file or JSON null keeps its version so a save can overwrite it.
    if (body == null && await driveFileVersion(this.accessToken, fileId, signal) == null) return { body: null, version: null };
    return { body, version };
  }

  async write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal, options?: WriteOptions): Promise<WriteResult> {
    if (fileName === ROADMAP_FILE_NAME) return writeDriveRecord(this.accessToken, body, expectedVersion, () => this.folderId(signal), this.recordIds, signal, { everyCopy: options?.everyCopy });
    const json = JSON.stringify(body);
    const fileId = await this.findFile(fileName, signal);

    if (!fileId) {
      // Never silently re-create a deleted or trashed file. Re-read first.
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

  async readDocument(ref: string, signal?: AbortSignal): Promise<Blob> {
    const { name, parentId } = await this.docTarget(ref, 'read', signal);
    return driveDownloadDocument(this.accessToken, name, parentId, signal);
  }

  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    const { name, parentId } = await this.docTarget(ref, 'write');
    return driveUploadDocument(this.accessToken, name, bytes, parentId);
  }

  async list(folder: string, signal?: AbortSignal): Promise<StoredFile[]> {
    const files = await driveListByPrefix(this.accessToken, `${folder}/`, signal);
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
    if (cached && await driveFileIsLive(this.accessToken, cached, fileName, signal)) return cached;
    this.fileIds.delete(fileName);
    // A record may still live at the Drive root. Do not filter by parent.
    const found = await driveFindFileId(this.accessToken, fileName, undefined, signal, this.oldestFirst);
    if (found) this.fileIds.set(fileName, found);
    return found;
  }

  private async docTarget(ref: string, verb: 'read' | 'write', signal?: AbortSignal): Promise<{ name: string; parentId: string }> {
    if (this.options.documents !== 'write') throw new StorageError(`The hosted server does not ${verb} uploaded documents.`, undefined, undefined, undefined, undefined, 'refused');
    const { folder, name } = splitDocumentRef(ref);
    return { name, parentId: await untilAborted(PROVIDER, this.documentFolder(folder), signal) }; // Abort only the wait. The lookup is shared.
  }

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

  // A renamed folder keeps its id. File originals beside the website's copies.
  // Let lookup errors other than 404 throw or the fallback may hide originals from the website.
  private async recordFolder(): Promise<string> {
    const fileId = await this.findFile(ROADMAP_FILE_NAME);
    const parents = fileId ? (await this.metadata<{ parents?: string[] }>(fileId, 'parents'))?.parents ?? [] : [];
    for (const parent of parents) {
      const folder = await this.metadata<{ mimeType?: string; trashed?: boolean; parents?: string[] }>(parent, 'mimeType,trashed,parents');
      // The Drive root has no parent. Never file documents there.
      if (folder?.mimeType === DRIVE_FOLDER_MIME && !folder.trashed && (folder.parents?.length ?? 0) > 0) return parent;
    }
    return this.folderId();
  }

  // Drive can return 404 for a file this app cannot see.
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
