/**
 * US-32 phase 2 · Google Drive without a conditional write.
 *
 * Drive v3 removed `etag`, so design §7 replaces the precondition with four
 * steps, and each one is tested here on its own before the whole loop is:
 *
 *   1. read with `fields=version`
 *   2. re-fetch the version immediately before the upload; abort if it moved
 *   3. after writing, re-read and assert every row id survived
 *   4. bounded retry
 *
 * The fake Drive below is deliberately hostile: it can be told to write a
 * competing file at the exact instant between step 2's check and the upload,
 * which is the window step 2 CANNOT close and step 3 exists to catch.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, LostUpdateError, ROADMAP_FILE_NAME, StorageError } from './adapter';
import { DriveAdapter, driveCreateFile, driveCreateFolder, DRIVE_FOLDER_NAME, DRIVE_LEGACY_FOLDER_NAME, readDriveRecord } from './drive-rest';
import { ROADMAP_DOC } from './roadmap-doc';
import { SyncManager, type DocumentSpec } from './sync-manager';
import { createEmptyChatHistoryFile, mergeChatHistoryFiles, migrateChatHistoryFile, type ChatHistoryFile } from './chat-history';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  version: number;
  content: string;
  parents: string[];
}

/**
 * Drive v3, in memory: name search, multipart create, media PATCH, and a
 * `version` that bumps on every content change — the only four behaviours the
 * adapter depends on.
 */
class FakeDrive {
  files = new Map<string, DriveFile>();
  private nextId = 1;
  /** Fires after a `fields=version` read has captured its answer — a writer
   *  landing BEFORE our upload, which step 2 is meant to catch. */
  onVersionRead: (() => void) | null = null;
  /** Fires after our upload has landed — a writer landing AFTER it, which step
   *  2 cannot see at all and only step 3's row-id verify catches. */
  onUpload: (() => void) | null = null;
  /** Fires while the body is being downloaded — the window between the two
   *  calls step 1 makes. */
  onDownload: (() => void) | null = null;
  requests: string[] = [];

  create(name: string, content: string, mimeType = 'application/json', parents: string[] = []): DriveFile {
    const file: DriveFile = { id: `id-${this.nextId++}`, name, mimeType, version: 1, content, parents };
    this.files.set(file.id, file);
    return file;
  }

  /** Someone else's write, landing whenever the test says so. */
  clobber(fileId: string, content: string): void {
    const file = this.files.get(fileId)!;
    file.content = content;
    file.version += 1;
  }

  find(name: string, mimeType?: string, parent?: string): DriveFile | undefined {
    for (const file of this.files.values()) {
      if (file.name !== name) continue;
      if (mimeType && file.mimeType !== mimeType) continue;
      if (parent && !file.parents.includes(parent)) continue;
      return file;
    }
    return undefined;
  }

  install(): void {
    vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => this.handle(new URL(String(input)), init));
  }

  private async handle(url: URL, init?: RequestInit): Promise<Response> {
    const method = init?.method ?? 'GET';
    this.requests.push(`${method} ${url.pathname}${url.search}`);
    const q = decodeURIComponent(url.searchParams.get('q') ?? '');
    const fileMatch = /\/files\/([^/?]+)$/.exec(url.pathname);

    // Search: `name='x' [or name='y'] and mimeType='…' and '<parent>' in parents`
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      const names = [...q.matchAll(/name='([^']*)'/g)].map((m) => m[1]);
      const mimeType = /mimeType='([^']*)'/.exec(q)?.[1];
      const parent = /'([^']*)' in parents/.exec(q)?.[1];
      const hits = [...this.files.values()].filter((f) => names.includes(f.name) && (!mimeType || f.mimeType === mimeType) && (!parent || f.parents.includes(parent)));
      const pageSize = Number(url.searchParams.get('pageSize') ?? 100);
      return Response.json({ files: hits.slice(0, pageSize).map((f) => ({ id: f.id, name: f.name })) });
    }

    // Create a folder (metadata only).
    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const body = JSON.parse(String(init!.body)) as { name: string; mimeType: string; parents?: string[] };
      const made = this.create(body.name, '', body.mimeType, body.parents ?? []);
      return Response.json({ id: made.id });
    }

    if (fileMatch && method === 'GET') {
      const file = this.files.get(fileMatch[1]);
      if (!file) return new Response('not found', { status: 404 });
      if (url.searchParams.get('alt') === 'media') {
        const answer = new Response(file.content, { headers: { 'Content-Type': file.mimeType } });
        this.onDownload?.();
        return answer;
      }
      const version = String(file.version);
      this.onVersionRead?.();
      return Response.json({ version, parents: file.parents, name: file.name, mimeType: file.mimeType, trashed: false });
    }

    // Multipart create: metadata part, then the content part.
    if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const text = await new Response(init!.body as BodyInit).text();
      const parts = text.split(/--rm_boundary_health_roadmap-*\r?\n?/).filter((p) => p.trim());
      const metadata = JSON.parse(parts[0].split('\r\n\r\n')[1].trim()) as { name: string; parents: string[] };
      const [head, rest] = parts[1].split('\r\n\r\n');
      const content = rest.replace(/\r\n$/, '');
      // Drive keeps the media part's Content-Type as the file's mimeType.
      const made = this.create(metadata.name, content, /Content-Type: (.*)/.exec(head)![1].trim(), metadata.parents);
      return Response.json({ id: made.id, version: String(made.version) });
    }

    if (/\/upload\/drive\/v3\/files\/[^/?]+$/.test(url.pathname) && method === 'PATCH') {
      const file = this.files.get(/files\/([^/?]+)$/.exec(url.pathname)![1])!;
      file.content = String(init!.body);
      file.version += 1;
      const answer = Response.json({ id: file.id, version: String(file.version) });
      this.onUpload?.();
      return answer;
    }

    return new Response('unhandled', { status: 500 });
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function record(build: (file: RoadmapFile) => void = () => {}): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'seed', now: '2026-01-01T00:00:00.000Z' });
  build(file);
  return file;
}

function measurement(id: string, day: string) {
  return createMeasurement({
    id,
    metricType: 'weight',
    value: 80,
    recordedAt: `${day}T00:00:00.000Z`,
    createdAt: `${day}T00:00:00.000Z`,
  });
}

function sync(deviceId: string): SyncManager<RoadmapFile> {
  return new SyncManager(new DriveAdapter('access-token'), deviceId, ROADMAP_DOC, { now: () => '2026-02-01T00:00:00.000Z' });
}

function seed(drive: FakeDrive): DriveFile {
  const folder = drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME);
  return drive.create(ROADMAP_FILE_NAME, JSON.stringify(record()), 'application/json', [folder.id]);
}

// ---------------------------------------------------------------------------
// Step 1 — read carries the version
// ---------------------------------------------------------------------------

describe('step 1: read with fields=version (US-32 phase 2)', () => {
  it('returns the body and the file version', async () => {
    const drive = new FakeDrive();
    drive.install();
    const file = seed(drive);

    const read = await new DriveAdapter('access-token').read(ROADMAP_FILE_NAME);
    expect((read.body as RoadmapFile).schemaVersion).toBe(1);
    expect(read.version).toBe(JSON.stringify([file.id, String(file.version)]));
    expect(drive.requests.some((r) => r.includes('fields=version'))).toBe(true);
  });

  it('reads the version BEFORE the bytes, so a writer mid-download conflicts', async () => {
    const drive = new FakeDrive();
    drive.install();
    const file = seed(drive);

    // They save while our download is in flight. If the version were read
    // afterwards we would come away with THEIR version number attached to OUR
    // bytes, the pre-upload check would find nothing moved, and their row would
    // vanish with no error and no retry.
    let struck = false;
    drive.onDownload = () => {
      if (struck) return;
      struck = true;
      const theirs = record((f) => {
        f.measurements.push(measurement('theirs', '2026-01-09'));
        f.meta.lamport = 99;
      });
      drive.clobber(file.id, JSON.stringify(theirs));
    };

    const saved = await sync('mcp').save(record((f) => f.measurements.push(measurement('ours', '2026-01-10'))));
    expect(saved.attempts).toBeGreaterThan(0);
    const ids = (JSON.parse(drive.files.get(file.id)!.content) as RoadmapFile).measurements.map((m) => m.id).sort();
    expect(ids).toEqual(['ours', 'theirs']);
  });

  it('an absent file is an empty read, not a failure', async () => {
    const drive = new FakeDrive();
    drive.install();
    expect(await new DriveAdapter('access-token').read(ROADMAP_FILE_NAME)).toEqual({ body: null, version: null });
  });

  it('finds the file the browser adapter made, under either folder name', async () => {
    const drive = new FakeDrive();
    drive.install();
    const legacy = drive.create(DRIVE_LEGACY_FOLDER_NAME, '', FOLDER_MIME);
    const made = drive.create(ROADMAP_FILE_NAME, JSON.stringify(record()), 'application/json', [legacy.id]);

    const read = await new DriveAdapter('access-token').read(ROADMAP_FILE_NAME);
    expect(read.body).toEqual(record());
    expect(read.version).toBe(JSON.stringify([made.id, String(made.version)]));
  });

  it('creates the record inside the app folder the browser adapter uses', async () => {
    const drive = new FakeDrive();
    drive.install();
    await sync('mcp').save(record((f) => f.measurements.push(measurement('m1', '2026-01-02'))));

    const folder = drive.find(DRIVE_FOLDER_NAME, FOLDER_MIME)!;
    const written = drive.find(ROADMAP_FILE_NAME)!;
    expect(written.parents).toEqual([folder.id]);
  });
});

// ---------------------------------------------------------------------------
// Step 2 — the version is re-checked immediately before the upload
// ---------------------------------------------------------------------------

describe('step 2: a version that moved raises ConflictError (US-32 phase 2)', () => {
  it('refuses the upload and writes nothing', async () => {
    const drive = new FakeDrive();
    drive.install();
    const file = seed(drive);
    const adapter = new DriveAdapter('access-token');
    const { version } = await adapter.read(ROADMAP_FILE_NAME);

    drive.clobber(file.id, JSON.stringify(record()));
    const before = file.content;

    await expect(adapter.write(ROADMAP_FILE_NAME, record(), version)).rejects.toBeInstanceOf(ConflictError);
    expect(file.content).toBe(before);
  });

  it('with one copy, one version read is the last call before the upload, and the file is made ready before it', async () => {
    const drive = new FakeDrive();
    drive.install();
    seed(drive);
    const adapter = new DriveAdapter('access-token');
    const { version } = await adapter.read(ROADMAP_FILE_NAME);

    const migrate = vi.spyOn(ROADMAP_DOC, 'migrate');
    const stringify = vi.spyOn(JSON, 'stringify');
    const work = () => migrate.mock.calls.length + stringify.mock.calls.filter(([value]) => (value as RoadmapFile | null)?.measurements).length;
    const order: string[] = [];
    const answer = globalThis.fetch;
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
      order.push(`${init?.method ?? 'GET'} ${/fields=version|alt=media|q=/.exec(input)?.[0] ?? 'upload'}, work done ${work()}`);
      return answer(input, init);
    });
    await adapter.write(ROADMAP_FILE_NAME, record(), version);
    vi.restoreAllMocks();
    expect(order.slice(0, 3)).toEqual(['GET q=, work done 2', 'GET fields=version, work done 2', 'PATCH upload, work done 2']);
  });

  it('with two copies, the version of the one it writes is read again before the upload', async () => {
    const drive = new FakeDrive();
    drive.install();
    const file = seed(drive);
    drive.create(ROADMAP_FILE_NAME, JSON.stringify(record()));
    const adapter = new DriveAdapter('access-token');
    const { version } = await adapter.read(ROADMAP_FILE_NAME);

    // Another device saves after the write has read both versions.
    let reads = 0;
    drive.onVersionRead = () => { if (++reads === 2) drive.clobber(file.id, JSON.stringify(record())); };
    await expect(adapter.write(ROADMAP_FILE_NAME, record(), version)).rejects.toBeInstanceOf(ConflictError);
    expect(drive.requests.some((r) => r.startsWith('PATCH'))).toBe(false);
  });

  it('the SyncManager re-merges on that conflict, and both writers survive', async () => {
    const drive = new FakeDrive();
    drive.install();
    const file = seed(drive);

    // Our writer reads, then a second device writes its own row underneath us.
    const ours = record((f) => f.measurements.push(measurement('ours', '2026-01-03')));
    let interfered = false;
    drive.onVersionRead = () => {
      if (interfered) return;
      interfered = true;
      const theirs = record((f) => f.measurements.push(measurement('theirs', '2026-01-04')));
      drive.clobber(file.id, JSON.stringify(theirs));
    };

    const saved = await sync('mcp').save(ours);
    expect(saved.attempts).toBe(1); // one conflict, one retry
    const ids = (JSON.parse(drive.files.get(file.id)!.content) as RoadmapFile).measurements.map((m) => m.id).sort();
    expect(ids).toEqual(['ours', 'theirs']);
  });

  it('a file that vanished after the read conflicts rather than being re-created', async () => {
    const drive = new FakeDrive();
    drive.install();
    const file = seed(drive);
    const adapter = new DriveAdapter('access-token');
    const { version } = await adapter.read(ROADMAP_FILE_NAME);
    drive.files.delete(file.id);

    // A stale writer silently re-creating a record the user deleted is exactly
    // the resurrection hazard Dropbox's `strict_conflict` closes (design §7).
    await expect(adapter.write(ROADMAP_FILE_NAME, record(), version)).rejects.toBeInstanceOf(ConflictError);
  });
});

// ---------------------------------------------------------------------------
// Step 3 — the post-write row-id verify catches what step 2 cannot
// ---------------------------------------------------------------------------

describe('step 3: a writer that lands AFTER our upload (US-32 phase 2)', () => {
  it('is invisible to the version check, caught by the row-id verify, and retried', async () => {
    const drive = new FakeDrive();
    drive.install();
    const file = seed(drive);

    // Their upload lands after ours, so our rows are gone from the file we
    // just wrote. The version check cannot see this — it had already passed —
    // and lamport cannot either, because their write advances it. The row-id
    // verify is the only thing left, and it must REPORT the loss rather than
    // confirm the write. Once only, so the retry proves recovery too.
    let struck = false;
    drive.onUpload = () => {
      if (struck) return;
      struck = true;
      // Their own merged file: a real competing writer's lamport is ahead of
      // ours, so lamport alone cannot see the loss — only the row ids can.
      const theirs = record((f) => {
        f.measurements.push(measurement('theirs', '2026-01-05'));
        f.meta.lamport = 99;
      });
      drive.clobber(file.id, JSON.stringify(theirs));
    };

    const saved = await sync('mcp').save(record((f) => f.measurements.push(measurement('ours', '2026-01-06'))));
    expect(saved.attempts).toBe(1);
    const ids = (JSON.parse(drive.files.get(file.id)!.content) as RoadmapFile).measurements.map((m) => m.id).sort();
    expect(ids).toEqual(['ours', 'theirs']);
  });
});

// ---------------------------------------------------------------------------
// Step 4 — bounded retry, and the error it gives up with
// ---------------------------------------------------------------------------

describe('step 4: bounded retry (US-32 phase 2)', () => {
  it('gives up with the conflict-storm error, and does not claim nothing was written', async () => {
    const drive = new FakeDrive();
    drive.install();
    const file = seed(drive);

    // A writer that never stops: every upload of ours is overwritten.
    let round = 0;
    drive.onUpload = () => {
      const theirs = record((f) => {
        f.measurements.push(measurement(`theirs-${round++}`, '2026-01-07'));
        f.meta.lamport = 99 + round;
      });
      drive.clobber(file.id, JSON.stringify(theirs));
    };

    const failure = await sync('mcp')
      .save(record((f) => f.measurements.push(measurement('ours', '2026-01-08'))))
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(StorageError);
    expect((failure as StorageError).message).toContain('conflict storm');
    expect((failure as StorageError).cause).toBeInstanceOf(LostUpdateError);
    expect((failure as StorageError).hint).toContain('may have landed');
    expect(round).toBe(5); // MAX_SAVE_ATTEMPTS, then it stops
  });
});

// ---------------------------------------------------------------------------
// The network going away (US-32 AC17)
// ---------------------------------------------------------------------------

describe('a network outage is the adapter’s failure, not an unknown one (US-32 AC17)', () => {
  it('turns `fetch`’s bare TypeError into a StorageError with a hint', async () => {
    // `fetch` rejects with a TypeError when there is no network. Left raw it
    // is indistinguishable from a bug in us, and the surfaces above have to
    // guess — so the adapter owns it here.
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const failure = await new DriveAdapter('token').read(ROADMAP_FILE_NAME).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StorageError);
    expect((failure as StorageError).message).toContain('Google Drive did not answer');
    expect((failure as StorageError).hint).toContain('Try once more');
  });
});

describe('a 2xx with a body that is not JSON is a failed call, not a crash', () => {
  it('reports “returned no id” when the folder create answers 200 with garbage', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>maintenance</html>', { status: 200 })));
    const failure = await driveCreateFolder('token', 'Health Roadmap').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(StorageError);
    expect((failure as StorageError).message).toContain('returned no id');
  });
});

describe('a document upload gets more than the 30 s a record save does', () => {
  /** The bound `driveCreateFile` asks for, in ms. */
  async function boundFor(content: Blob | string): Promise<number> {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"id":"f1","version":"1"}', { status: 200 })));
    await driveCreateFile('token', 'x', 'application/octet-stream', content, 'folder');
    const ms = timeout.mock.calls[0][0];
    timeout.mockRestore();
    return ms;
  }

  it('keeps a record-file create at 30 s', async () => {
    expect(await boundFor(JSON.stringify({ measurements: [] }))).toBe(30_000);
  });

  it('scales the bound with the bytes, so a 10 MB PDF is not aborted mid-upload', async () => {
    // 10 MB (the UploadModal cap) at 1 Mbps is ~80 s of uplink; under the flat
    // 30 s bound every slow-connection upload aborted as “Drive did not answer”.
    expect(await boundFor(new Blob([new Uint8Array(10 * 1024 * 1024)]))).toBe(300_000);
    expect(await boundFor(new Blob([new Uint8Array(600 * 1024)]))).toBeGreaterThan(80_000);
  });

  it('A1-6: a 1 MB document still gets exactly 130 s (30 s + 1 s per 10 KB)', async () => {
    expect(await boundFor(new Blob([new Uint8Array(1_000_000)]))).toBe(130_000);
  });
});

describe('a caller’s signal reaches `fetch` on every call the import makes (US-35 AC5)', () => {
  it('aborts the request in flight when the caller aborts, and reports the abort as the adapter’s failure', async () => {
    const fetchSpy = vi.fn((_url: unknown, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
    }));
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new DriveAdapter('token');
    const calls: Array<(signal: AbortSignal) => Promise<unknown>> = [
      (s) => adapter.read(ROADMAP_FILE_NAME, s),
      (s) => adapter.write(ROADMAP_FILE_NAME, record(), null, s),
      (s) => adapter.list('imports', s),
      (s) => adapter.remove('imports/pending-x.json', s),
    ];
    for (const call of calls) {
      const controller = new AbortController();
      const pending = call(controller.signal);
      controller.abort();
      const failure = await pending.catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(StorageError);
      expect((failure as StorageError).cause).toMatchObject({ name: 'AbortError' });
      expect((fetchSpy.mock.calls.at(-1)![1] as RequestInit).signal!.aborted).toBe(true);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(calls.length);
  });
});

// The hosted MCP server constructs `new DriveAdapter(token)` and must keep
// refusing documents word for word; only an explicit opt-in reads or writes.
describe('documents: refused by default, written only on opt-in', () => {
  it('a bare adapter refuses document reads and writes with the same messages, and calls nothing', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new DriveAdapter('token');
    await expect(adapter.readDocument('Lab results/a.pdf')).rejects.toThrow(new StorageError('The hosted server does not read uploaded documents.', undefined, undefined, undefined, undefined, 'refused'));
    await expect(adapter.writeDocument('Lab results/a.pdf', new Blob(['x']))).rejects.toThrow(new StorageError('The hosted server does not write uploaded documents.', undefined, undefined, undefined, undefined, 'refused'));
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an opted-in adapter files the document in its folder inside the app folder, and reads it back', async () => {
    const drive = new FakeDrive();
    drive.install();
    const adapter = new DriveAdapter('token', { documents: 'write' });
    await adapter.writeDocument('Lab results/2026-01-01 Blood test results.pdf', new Blob(['pdf bytes'], { type: 'application/pdf' }));
    await adapter.writeDocument('Lab results/2026-01-02 Blood test results.pdf', new Blob(['more bytes']));
    const app = drive.find(DRIVE_FOLDER_NAME, FOLDER_MIME)!;
    const labs = drive.find('Lab results', FOLDER_MIME, app.id)!;
    expect([...drive.files.values()].filter((f) => f.mimeType === FOLDER_MIME)).toHaveLength(2); // one app folder, one subfolder
    expect(drive.find('2026-01-01 Blood test results.pdf', undefined, labs.id)?.content).toBe('pdf bytes');
    const back = await adapter.readDocument('Lab results/2026-01-01 Blood test results.pdf');
    expect(await back.text()).toBe('pdf bytes');
    expect(back.type).toBe('application/pdf'); // the web viewer picks how to show it by this (DocumentLightbox)
  });

  it('US-73 AC12 (#979): a document missing from Drive is a StorageError whose reason is not-found', async () => {
    new FakeDrive().install();
    const adapter = new DriveAdapter('token', { documents: 'write' });
    const failure = await adapter.readDocument('Lab results/2026-01-01 Gone.pdf').then(() => null, (e: unknown) => e);
    expect(failure).toBeInstanceOf(StorageError);
    expect((failure as StorageError).reason).toBe('not-found');
    expect((failure as Error).message).toBe('Google Drive document not found.');
  });

  it('US-52 AC13d (R4): an opted-in write files into the folder that holds the record, not the first folder of that name', async () => {
    const drive = new FakeDrive();
    drive.install();
    const root = drive.create('My Drive', '', FOLDER_MIME); // Drive's root: the one folder with no parent
    drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME, [root.id]); // a stray folder of the same name, found first by name
    const home = drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME, [root.id]);
    drive.create(ROADMAP_FILE_NAME, '{}', 'application/json', [home.id]);
    const adapter = new DriveAdapter('token', { documents: 'write' });
    await adapter.writeDocument('Letters/2026-01-01 Clinic letter.pdf', new Blob(['letter']));
    const letters = drive.find('Letters', FOLDER_MIME)!;
    expect(letters.parents).toEqual([home.id]);
    expect(drive.find('2026-01-01 Clinic letter.pdf', undefined, letters.id)?.content).toBe('letter');
  });

  it('US-52 AC13d: a renamed app folder still holds the originals, by its id, not a folder found by name', async () => {
    const drive = new FakeDrive();
    drive.install();
    const root = drive.create('My Drive', '', FOLDER_MIME);
    const renamed = drive.create('My health', '', FOLDER_MIME, [root.id]); // the person renamed the app folder
    drive.create(ROADMAP_FILE_NAME, '{}', 'application/json', [renamed.id]);
    drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME, [root.id]); // another folder still carrying the app's name
    const adapter = new DriveAdapter('token', { documents: 'write' });
    await adapter.writeDocument('Letters/2026-01-01 Clinic letter.pdf', new Blob(['letter']));
    expect(drive.find('Letters', FOLDER_MIME)!.parents).toEqual([renamed.id]);
  });

  it('US-52 AC13d: a failed look at the record\'s folder fails the save, never files elsewhere, and the next save retries', async () => {
    const drive = new FakeDrive();
    drive.install();
    const root = drive.create('My Drive', '', FOLDER_MIME);
    const renamed = drive.create('My health', '', FOLDER_MIME, [root.id]);
    drive.create(ROADMAP_FILE_NAME, '{}', 'application/json', [renamed.id]);
    drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME, [root.id]);
    const real = globalThis.fetch;
    let fail = true;
    vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (fail && url.includes(`/files/${renamed.id}?fields=`)) return Promise.resolve(new Response('busy', { status: 503 }));
      return real(input, init);
    });
    const adapter = new DriveAdapter('token', { documents: 'write' });
    await expect(adapter.writeDocument('Letters/a.pdf', new Blob(['a']))).rejects.toThrow(/503/);
    expect(drive.find('Letters', FOLDER_MIME)).toBeUndefined();
    fail = false;
    await adapter.writeDocument('Letters/a.pdf', new Blob(['a']));
    expect(drive.find('Letters', FOLDER_MIME)!.parents).toEqual([renamed.id]);
  });

  it('US-52 AC13d: a record with several parents files into the one that is an app folder, not the root', async () => {
    const drive = new FakeDrive();
    drive.install();
    const root = drive.create('My Drive', '', FOLDER_MIME);
    const renamed = drive.create('My health', '', FOLDER_MIME, [root.id]);
    drive.create(ROADMAP_FILE_NAME, '{}', 'application/json', [root.id, renamed.id]);
    const adapter = new DriveAdapter('token', { documents: 'write' });
    await adapter.writeDocument('Letters/a.pdf', new Blob(['a']));
    expect(drive.find('Letters', FOLDER_MIME)!.parents).toEqual([renamed.id]);
  });

  it('US-52 AC13d (R4): a record at the Drive root does not pull documents there; they go to the app folder by name', async () => {
    const drive = new FakeDrive();
    drive.install();
    const root = drive.create('My Drive', '', FOLDER_MIME);
    drive.create(ROADMAP_FILE_NAME, '{}', 'application/json', [root.id]);
    const adapter = new DriveAdapter('token', { documents: 'write' });
    await adapter.writeDocument('Letters/a.pdf', new Blob(['a']));
    const app = drive.find(DRIVE_FOLDER_NAME, FOLDER_MIME)!;
    expect(drive.find('Letters', FOLDER_MIME)!.parents).toEqual([app.id]);
  });

  it('two concurrent first writes into a new folder share one find-or-create', async () => {
    const drive = new FakeDrive();
    drive.install();
    const adapter = new DriveAdapter('token', { documents: 'write' });
    await Promise.all([
      adapter.writeDocument('Scans/2026-01-01 A.pdf', new Blob(['a'])),
      adapter.writeDocument('Scans/2026-01-02 B.pdf', new Blob(['b'])),
    ]);
    const folderCreates = drive.requests.filter((r) => r === 'POST /drive/v3/files?fields=id');
    expect(folderCreates).toHaveLength(2); // the app folder once, 'Scans' once
    expect([...drive.files.values()].filter((f) => f.name === 'Scans')).toHaveLength(1);
  });

  it('a failed folder lookup is not cached: the next write retries it', async () => {
    const drive = new FakeDrive();
    drive.install();
    const real = globalThis.fetch;
    let fail = true;
    vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => {
      if (fail) { fail = false; return Promise.resolve(new Response('busy', { status: 503 })); }
      return real(input, init);
    });
    const adapter = new DriveAdapter('token', { documents: 'write' });
    await expect(adapter.writeDocument('Scans/a.pdf', new Blob(['a']))).rejects.toBeInstanceOf(StorageError);
    await adapter.writeDocument('Scans/a.pdf', new Blob(['a']));
    expect(drive.find('a.pdf')?.content).toBe('a');
  });

  it('an opted-in write that Drive refuses is a StorageError with the status', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL) => (String(input).includes('/upload/')
      ? new Response('quota', { status: 403 })
      : Response.json({ files: [{ id: 'folder', name: DRIVE_FOLDER_NAME }] }))));
    const failure = await new DriveAdapter('token', { documents: 'write' }).writeDocument('a.pdf', new Blob(['x'])).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(StorageError);
    expect((failure as StorageError).message).toBe('Google Drive document create failed (403).');
    expect((failure as StorageError).status).toBe(403);
  });
});

/**
 * A Drive that answers the record search with `pages` (a page token `pN` asks
 * for page N) and a by-id lookup from `byId`; every copy holds an empty record.
 */
function stubRecordSearch(
  pages: Array<{ files: Array<{ id: string; createdTime?: string }>; nextPageToken?: string }>,
  byId: Record<string, { name: string; createdTime?: string; trashed?: boolean }> = {},
): void {
  const body = JSON.stringify(createEmptyFile({ deviceId: 'd', now: '2026-01-01T00:00:00.000Z' }));
  vi.stubGlobal('fetch', async (input: string | URL) => {
    const url = new URL(String(input));
    if (url.pathname === '/drive/v3/files') return Response.json(pages[Number(url.searchParams.get('pageToken')?.slice(1) ?? 0)]);
    const id = /\/files\/([^/?]+)$/.exec(url.pathname)![1];
    if (url.searchParams.get('alt') === 'media') return new Response(body);
    if (url.searchParams.get('fields') === 'version') return Response.json({ version: '1' });
    return byId[id] ? Response.json({ id, ...byId[id] }) : new Response('not found', { status: 404 });
  });
}

describe('US-10 AC4a: which Drive copies are the record, and which one wins', () => {
  // The winner is the oldest createdTime, so one copy cannot be read with two:
  // the search spans pages and is not one snapshot. No AC states this refusal;
  // it is drive-rest-record.ts's own ("record metadata changed during enumeration").
  it('refuses the read when one copy\'s createdTime changes between search pages', async () => {
    stubRecordSearch([
      { files: [{ id: 'A', createdTime: '2026-01-01T00:00:00.000Z' }], nextPageToken: 'p1' },
      { files: [{ id: 'A', createdTime: '2026-03-01T00:00:00.000Z' }] },
    ]);
    await expect(readDriveRecord('token', new Set())).rejects.toThrow(/metadata changed during enumeration/);
  });

  it('refuses the read when one copy\'s createdTime appears or disappears between search pages', async () => {
    for (const [first, second] of [['2026-01-01T00:00:00.000Z', undefined], [undefined, '2026-01-01T00:00:00.000Z']]) {
      stubRecordSearch([
        { files: [{ id: 'A', createdTime: first }], nextPageToken: 'p1' },
        { files: [{ id: 'A', createdTime: second }] },
      ]);
      await expect(readDriveRecord('token', new Set())).rejects.toThrow(/metadata changed during enumeration/);
    }
  });

  // "Legacy/missing creation metadata: use ID order for the entire set"
  // (drive-rest-record.ts): dates that some copies lack are never mixed, so
  // every device picks the same winner and saves to the same copy.
  it('with one copy undated, the winner is the lowest id, not the oldest dated copy', async () => {
    stubRecordSearch([{ files: [
      { id: 'z', createdTime: '2026-01-01T00:00:00.000Z' },
      { id: 'a', createdTime: '2026-02-01T00:00:00.000Z' },
      { id: 'm' },
    ] }]);
    const read = await readDriveRecord('token', new Set());
    expect(JSON.parse(read.version!).winner).toBe('a');
  });

  // The record is every nontrashed health-roadmap.json. A cached id whose file
  // was renamed or trashed is not one: other devices search by name and never
  // see it. k2, still health-roadmap.json, shows the by-id lookup ran.
  it('drops a cached copy that was renamed away from health-roadmap.json or trashed, and reads one still named so', async () => {
    stubRecordSearch([{ files: [] }], {
      k1: { name: 'old-record.json', createdTime: '2026-01-01T00:00:00.000Z' },
      k2: { name: ROADMAP_FILE_NAME, createdTime: '2026-02-01T00:00:00.000Z' },
      k3: { name: ROADMAP_FILE_NAME, createdTime: '2026-03-01T00:00:00.000Z', trashed: true },
    });
    const known = new Set(['k1', 'k2', 'k3']);
    const read = await readDriveRecord('token', known);
    expect(read.version).toBe(JSON.stringify(['k2', '1']));
    expect(read.body).not.toBeNull();
    expect([...known]).toEqual(['k2']);
  });
});

// US-10 AC4: every adapter hands SyncManager a version from read(). A
// chat-history.json that exists but is empty or holds JSON `null` is still a
// file: it reads as no history WITH its version, so a save writes over it, as
// the browser adapter and the record path do. Only a missing file (no search
// hit, or a 404) reads with no version.
describe('US-10 AC4: a chat-history.json that is there but empty keeps its version', () => {
  const CHAT = 'chat-history.json';
  const NOW = '2026-02-01T00:00:00.000Z';
  const CHAT_DOC: DocumentSpec<ChatHistoryFile> = { fileName: CHAT, migrate: migrateChatHistoryFile, merge: mergeChatHistoryFiles, verify: false };

  it.each(['', 'null'])('a %j chat-history.json reads with its version, and a save writes over it', async (content) => {
    const drive = new FakeDrive();
    drive.install();
    const folder = drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME);
    const file = drive.create(CHAT, content, 'application/json', [folder.id]);

    expect(await new DriveAdapter('access-token').read(CHAT)).toEqual({ body: null, version: JSON.stringify([file.id, '1']) });

    const mine = createEmptyChatHistoryFile({ deviceId: 'phone', now: NOW });
    mine.conversations.push({ id: 'c1', title: 'Synthetic', createdAt: NOW, updatedAt: NOW, messages: [] });
    await new SyncManager(new DriveAdapter('access-token'), 'phone', CHAT_DOC, { now: () => NOW }).save(mine);
    const saved = JSON.parse(drive.files.get(file.id)!.content) as ChatHistoryFile;
    expect(saved.conversations.map((c) => c.id)).toEqual(['c1']);
    expect([...drive.files.values()].filter((f) => f.name === CHAT)).toHaveLength(1);
  });

  it('an empty chat-history.json written by another device during the download keeps both conversations', async () => {
    const drive = new FakeDrive();
    drive.install();
    const folder = drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME);
    const file = drive.create(CHAT, '', 'application/json', [folder.id]);
    // The read must keep the version it took BEFORE the bytes. The later check
    // sees the other device's version; handing that one back would let the
    // save write over their conversation without seeing it.
    drive.onDownload = () => {
      drive.onDownload = null;
      const theirs = createEmptyChatHistoryFile({ deviceId: 'laptop', now: NOW });
      theirs.conversations.push({ id: 'theirs', title: 'Synthetic', createdAt: NOW, updatedAt: NOW, messages: [] });
      drive.clobber(file.id, JSON.stringify(theirs));
    };

    const mine = createEmptyChatHistoryFile({ deviceId: 'phone', now: NOW });
    mine.conversations.push({ id: 'c1', title: 'Synthetic', createdAt: NOW, updatedAt: NOW, messages: [] });
    await new SyncManager(new DriveAdapter('access-token'), 'phone', CHAT_DOC, { now: () => NOW }).save(mine);
    const saved = JSON.parse(drive.files.get(file.id)!.content) as ChatHistoryFile;
    expect(saved.conversations.map((c) => c.id).sort()).toEqual(['c1', 'theirs']);
  });

  it.each([403, 500])('a %i on the extra version read of an empty chat-history.json fails the read', async (status) => {
    const drive = new FakeDrive();
    drive.install();
    drive.create(CHAT, '', 'application/json', [drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME).id]);
    const fake = globalThis.fetch;
    let versionReads = 0;
    vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) =>
      String(input).includes('fields=version') && ++versionReads === 2 ? Promise.resolve(new Response('synthetic', { status })) : fake(input, init));

    await expect(new DriveAdapter('access-token').read(CHAT)).rejects.toThrow(`version read failed (${status})`);
  });

  it('a missing chat-history.json, or one deleted between the version read and the download, reads with no version', async () => {
    const drive = new FakeDrive();
    drive.install();
    expect(await new DriveAdapter('access-token').read(CHAT)).toEqual({ body: null, version: null });

    const folder = drive.create(DRIVE_FOLDER_NAME, '', FOLDER_MIME);
    const file = drive.create(CHAT, JSON.stringify(createEmptyChatHistoryFile({ deviceId: 'seed', now: NOW })), 'application/json', [folder.id]);
    drive.onVersionRead = () => {
      drive.onVersionRead = null;
      drive.files.delete(file.id);
    };
    expect(await new DriveAdapter('access-token').read(CHAT)).toEqual({ body: null, version: null });
    // The read reached the version read (the hook ran), so the file was found and then gone.
    expect(drive.onVersionRead).toBeNull();
  });
});
