import {
  ConflictError,
  type ReadResult,
  type StorageAdapter,
  type StoredFile,
  type WriteResult,
} from './adapter';

// One per simulated user, shared by their devices.
export class MemoryCloud {
  files = new Map<string, { json: string; version: number; modified?: string }>();
  docs = new Map<string, Blob>();
}

export class MemoryAdapter implements StorageAdapter {
  readonly id = 'memory' as const;
  readonly label = 'In-memory (test)';

  constructor(public readonly cloud: MemoryCloud = new MemoryCloud()) {}

  async read(fileName: string, signal?: AbortSignal): Promise<ReadResult> {
    signal?.throwIfAborted();
    const entry = this.cloud.files.get(fileName);
    if (entry == null) return { body: null, version: null };
    return { body: JSON.parse(entry.json), version: String(entry.version) };
  }

  async write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal): Promise<WriteResult> {
    signal?.throwIfAborted();
    const entry = this.cloud.files.get(fileName);
    const current = entry == null ? null : String(entry.version);
    if (expectedVersion !== current) {
      throw new ConflictError(`expected version ${expectedVersion}, but remote is ${current}`);
    }
    const version = (entry?.version ?? 0) + 1;
    this.cloud.files.set(fileName, { json: JSON.stringify(body), version, modified: new Date().toISOString() });
    return { version: String(version) };
  }

  async readDocument(ref: string, signal?: AbortSignal): Promise<Blob> {
    signal?.throwIfAborted();
    const blob = this.cloud.docs.get(ref);
    if (!blob) throw new Error(`document not found: ${ref}`);
    return blob;
  }

  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    this.cloud.docs.set(ref, bytes);
  }

  async list(folder: string, signal?: AbortSignal): Promise<StoredFile[]> {
    signal?.throwIfAborted();
    const inFolder = (name: string) => (folder ? name.startsWith(`${folder}/`) : !name.includes('/'));
    const out: StoredFile[] = [];
    for (const [name, entry] of this.cloud.files) if (inFolder(name)) out.push({ name, ref: name, size: entry.json.length, modified: entry.modified ?? '' });
    for (const [name, blob] of this.cloud.docs) if (inFolder(name)) out.push({ name, ref: name, size: blob.size, modified: '' });
    return out;
  }

  async remove(fileName: string, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    this.cloud.files.delete(fileName);
  }
}
