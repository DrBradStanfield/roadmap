import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROADMAP_FILE_NAME, UNREACHABLE_HINT } from './adapter';
import { DriveAdapter } from './drive-rest';
import { heldErase } from './erase-held';
import { MemoryAdapter } from './memory-adapter';
import { MAX_COUNTER, SchemaTooNewError } from './migrate';
import { RecordSession } from './record-session';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';

const now = '2026-12-01T00:00:00.000Z';

function record(id: string, eraseEpoch = 0) {
  const file = createEmptyFile({ deviceId: 'test', now });
  file.meta.eraseEpoch = eraseEpoch;
  file.measurements.push(createMeasurement({ id, metricType: 'weight', value: 80, recordedAt: '2026-11-01', createdAt: now }));
  return file;
}

type Copy = { id: string; content: string; version: number };

function fakeDrive(contents: string[], afterUpload?: (files: Copy[], id: string) => void, refuse?: string) {
  const files: Copy[] = contents.map((content, i) => ({ id: String(i), version: 1, content }));
  const uploads: string[] = [];
  const checks: string[] = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit) => {
    const url = new URL(input);
    if (url.searchParams.has('q')) return Response.json({ files: files.map(({ id }) => ({ id })) });
    const file = files.find(({ id }) => url.pathname.endsWith('/' + id));
    if (!file) throw new Error('Unexpected file');
    if (init.method === 'PATCH') {
      if (file.id === refuse) return new Response('refused', { status: 403 });
      uploads.push(file.id);
      file.content = String(init.body);
      const version = String(++file.version);
      afterUpload?.(files, file.id);
      return Response.json({ id: file.id, version });
    }
    if (url.searchParams.has('alt')) {
      if (uploads.includes(file.id)) checks.push(file.id);
      return new Response(file.content);
    }
    return Response.json({ version: String(file.version) });
  });
  return { files, uploads, checks };
}

/** Runs `change` once, on the first upload of copy `id`. */
function once(id: string, change: (files: Copy[]) => void) {
  let done = false;
  return (files: Copy[], uploaded: string) => {
    if (done || uploaded !== id) return;
    done = true;
    change(files);
  };
}

const open = (store = new DriveAdapter('test-token-good')) => RecordSession.open({
  tier: 'cloud', store,
  clearOffFileData() {},
  deviceId: () => 'test', clock: { now: () => Date.parse(now) },
  timers: { set: () => ({}), clear() {} }, remoteChanged() {},
  failureCause: () => 'unknown', report() {},
  mirror: {
    adapter: new MemoryAdapter(), pending: { get: () => false, set() {}, clear() {} },
    writesStopped: () => false, wipe: async () => {}, opened() {},
  },
});

const ids = (content: string) => (JSON.parse(content) as RoadmapFile).measurements.map((m) => m.id).sort();
const epochOf = (content: string) => (JSON.parse(content) as RoadmapFile).meta.eraseEpoch;

afterEach(() => vi.unstubAllGlobals());

describe('US-10 AC4a Drive record erase', () => {
  it('a copy that moves during the erase sends the save round again, and the retry erases every copy', async () => {
    const { files, uploads } = fakeDrive(['A', 'B', 'C'].map(id => JSON.stringify(record(id))), once('0', (copies) => {
      copies[1].content = JSON.stringify(record('D'));
      copies[1].version++;
    }));
    const result = await (await open()).deleteAllData();
    expect(result.success).toBe(true);
    expect(result.warning).toBeUndefined();
    expect(uploads).toEqual(['0', '0', '1', '2']);
    expect(new Set(files.map((file) => file.content)).size).toBe(1);
    expect(ids(files[0].content)).not.toEqual(expect.arrayContaining(['A']));
  });

  it('a copy whose readback misses the erase sends the save round again, and the retry erases it', async () => {
    const contents = ['A', 'B'].map(id => JSON.stringify(record(id)));
    const { files, uploads } = fakeDrive(contents, once('1', (copies) => { copies[1].content = contents[1]; }));
    const result = await (await open()).deleteAllData();
    expect(result.success).toBe(true);
    expect(result.warning).toBeUndefined();
    expect(uploads).toEqual(['0', '1', '0', '1']);
    expect(ids(files[1].content)).toEqual([]);
  });

  it('with an unreadable copy, the erase retry after its winner landed passes the hold and writes the copy that moved', async () => {
    const contents = ['{', ...['A', 'B'].map(id => JSON.stringify(record(id)))];
    const { files, uploads } = fakeDrive(contents, once('1', (copies) => {
      copies[2].content = JSON.stringify(record('D'));
      copies[2].version++;
    }));
    const result = await (await open()).deleteAllData();
    expect(result.success).toBe(true);
    expect(result.warning).toContain('left it untouched');
    expect(result.warning).not.toContain(UNREACHABLE_HINT);
    expect(uploads).toEqual(['1', '1', '2']);
    expect(files[0].content).toBe('{');
    expect(files[2].content).toBe(files[1].content);
    expect((JSON.parse(files[1].content) as RoadmapFile).meta.eraseEpoch).toBe(1); // the retry keeps the erase's epoch
  });

  it('a non-winning copy whose upload Drive refuses is left as it was and reported; the others are erased', async () => {
    const contents = ['A', 'B', 'C'].map(id => JSON.stringify(record(id)));
    const { files, uploads } = fakeDrive(contents, undefined, '1');
    const result = await (await open()).deleteAllData();
    expect(result).toMatchObject({ success: true, warning: UNREACHABLE_HINT });
    expect(uploads).toEqual(['0', '2']);
    expect(files[1].content).toBe(contents[1]);
    expect(ids(files[2].content)).toEqual([]);
  });

  it('an erase whose winner Drive refuses fails, and no other copy is written', async () => {
    const contents = ['A', 'B'].map(id => JSON.stringify(record(id)));
    const { files, uploads } = fakeDrive(contents, undefined, '0');
    const drive = new DriveAdapter('test-token-good');
    const read = await drive.read(ROADMAP_FILE_NAME);
    const erased = { ...record('X', 1), measurements: [] };
    await expect(drive.write(ROADMAP_FILE_NAME, erased, read.version, undefined, { everyCopy: true })).rejects.toThrow(/update failed/);
    expect(uploads).toEqual([]);
    expect(files.map((file) => file.content)).toEqual(contents);
  });

  it('the erase writes a copy another device missed even when the merged epoch already equals its own', async () => {
    const erased = { ...record('X', 1), measurements: [] };
    const contents = [JSON.stringify(erased), JSON.stringify(record('B'))];
    const { files, uploads } = fakeDrive(contents);
    const drive = new DriveAdapter('test-token-good');
    const read = await drive.read(ROADMAP_FILE_NAME);
    const result = await drive.write(ROADMAP_FILE_NAME, read.body as object, read.version, undefined, { everyCopy: true });
    expect(result.warning).toBeUndefined();
    expect(uploads).toEqual(['0', '1']);
    expect(files[1].content).toBe(files[0].content);
  });

  it('an ordinary save writes the winner only and leaves the other copies as they were', async () => {
    const contents = ['A', 'B'].map(id => JSON.stringify(record(id)));
    const { files, uploads } = fakeDrive(contents);
    const drive = new DriveAdapter('test-token-good');
    const read = await drive.read(ROADMAP_FILE_NAME);
    const result = await drive.write(ROADMAP_FILE_NAME, read.body as object, read.version);
    expect(result).not.toHaveProperty('warning');
    expect(result).toHaveProperty('fileId', '0');
    expect(uploads).toEqual(['0']);
    expect(files[1].content).toBe(contents[1]);
    expect(ids(files[0].content)).toEqual(['A', 'B']);
  });

  it('a record erased on this device, then edited, saves its new data to the winner only', async () => {
    const contents = ['A', 'B'].map(id => JSON.stringify(record(id)));
    const { files, uploads } = fakeDrive(contents);
    const session = await open();
    session.edit((file) => {
      file.meta.eraseEpoch = 3;
      file.measurements.push(createMeasurement({ id: 'N', metricType: 'weight', value: 81, recordedAt: '2026-11-30', createdAt: now }));
    }, session.shownErase);
    await session.flush();
    expect(uploads).toEqual(['0']);
    expect(files[1].content).toBe(contents[1]);
    expect(ids(files[0].content)).toContain('N');
  });

  it('while a copy is unreadable, an ordinary save with a raised epoch passes the hold and writes the winner only', async () => {
    const contents = ['{', ...['B', 'C'].map(id => JSON.stringify(record(id)))];
    const { files, uploads } = fakeDrive(contents);
    const drive = new DriveAdapter('test-token-good');
    const read = await drive.read(ROADMAP_FILE_NAME);
    const body = { ...(read.body as RoadmapFile), meta: { ...(read.body as RoadmapFile).meta, eraseEpoch: 4 } };
    const result = await drive.write(ROADMAP_FILE_NAME, body, read.version);
    expect(result.warning).toContain('left it untouched');
    expect(uploads).toEqual(['1']);
    expect(files[0].content).toBe('{');
    expect(files[2].content).toBe(contents[2]);
    expect(epochOf(files[1].content)).toBe(4); // past every epoch seen, so it keeps its own
  });

  it('while a copy is unreadable, an ordinary save at the readable epoch is refused and writes nothing', async () => {
    const contents = ['{', JSON.stringify(record('B'))];
    const { files, uploads } = fakeDrive(contents);
    const drive = new DriveAdapter('test-token-good');
    const read = await drive.read(ROADMAP_FILE_NAME);
    await expect(drive.write(ROADMAP_FILE_NAME, read.body as object, read.version)).rejects.toThrow(/saving is paused/);
    expect(uploads).toEqual([]);
    expect(files.map((file) => file.content)).toEqual(contents);
  });

  /** A copy this app cannot read (a newer schema) whose raw erase count is `epoch`. */
  const newer = (epoch: number) => JSON.stringify({ ...record('U', epoch), schemaVersion: 999 });

  it('US-10 AC24 keeps the count Drive wrote through the next save', async () => {
    const { files, uploads } = fakeDrive([JSON.stringify(record('A', 4)), newer(5)]);
    const store = new DriveAdapter('test-token-good');
    const write = vi.spyOn(store, 'write');
    const session = await open(store);
    expect(session.file.meta.eraseEpoch).toBe(4);
    expect((await session.erase()).success).toBe(true);
    expect(write.mock.calls[0][1]).toMatchObject({ meta: { eraseEpoch: 5 } });
    expect(epochOf(files[0].content)).toBe(6);
    expect(session.file.meta.eraseEpoch).toBe(6);

    // Replace the unreadable duplicate with the saved copy so AC22 allows ordinary saves.
    files[1].content = files[0].content;
    files[1].version++;
    expect(session.edit(file => { file.measurements.push(...record('B').measurements); }, session.eraseIdentity)).toBe(true);
    await session.flush();
    expect(uploads).toEqual(['0', '0']);
    expect(ids(files[0].content)).toEqual(['B']);
    expect(epochOf(files[0].content)).toBe(6);
    expect(session.file.meta.eraseEpoch).toBe(6);
  });

  async function save(contents: string[], epoch: number, everyCopy = false) {
    const drive = fakeDrive(contents);
    const adapter = new DriveAdapter('test-token-good');
    const read = await adapter.read(ROADMAP_FILE_NAME);
    const body = { ...(read.body as RoadmapFile), meta: { ...(read.body as RoadmapFile).meta, eraseEpoch: epoch } };
    const result = adapter.write(ROADMAP_FILE_NAME, body, read.version, undefined, everyCopy ? { everyCopy } : undefined);
    return { ...drive, result };
  }

  it.each([[1, 1], [1, 2], [2, 2]])(
    'while a copy is unreadable, an ordinary save never raises the erase count: epoch %i at or below the unreadable copy\'s %i is refused and writes nothing (US-10 AC22)', async (epoch, seen) => {
      const contents = [newer(seen), JSON.stringify(record('B'))];
      const { files, uploads, result } = await save(contents, epoch);
      await expect(result).rejects.toBeInstanceOf(SchemaTooNewError);
      expect(uploads).toEqual([]);
      expect(files.map((file) => file.content)).toEqual(contents);
    });

  it.each([
    ['an erase above the readable copies and equal to the unreadable one', 0, 1, 1, 2],
    ['an erase at the readable copies\' epoch, below the unreadable one', 1, 1, 3, 4],
    ['an erase retry equal to every copy', 1, 1, 1, 1],
    ['an erase one below the counter cap', 0, 1, MAX_COUNTER - 1, MAX_COUNTER],
  ])('while a copy is unreadable, a full erase writes every readable copy: %s (US-10 AC22)', async (_, readable, epoch, seen, written) => {
    const contents = [newer(seen), JSON.stringify(record('B', readable)), JSON.stringify(record('C', readable))];
    const { files, uploads, result } = await save(contents, epoch, true);
    expect((await result).warning).toContain('left it untouched');
    expect(uploads).toEqual(['1', '2']);
    expect(files[0].content).toBe(contents[0]);
    expect(files.slice(1).map((file) => epochOf(file.content))).toEqual([written, written]);
  });

  /** A copy whose JSON parses but is not a record's shape, at erase epoch `epoch`. */
  const damaged = (epoch: number) => JSON.stringify({ meta: { eraseEpoch: epoch }, measurements: 'not a list' });

  it.each([
    ['a newer-version copy', newer(1), 0, 1, 'too-new'],
    ['a copy that cannot be read', damaged(1), 0, 1, 'damaged'],
    ['a newer-version copy, the readable copy already holding the erase', newer(1), 1, 1, null],
    ['a copy that cannot be read, the readable copy already holding the erase', damaged(2), 1, 1, null],
  ] as const)('a save held by %s says whether its erase is ahead of the readable copies (US-10 AC23)', async (_, unreadable, readable, epoch, cause) => {
    const contents = [unreadable, JSON.stringify(record('B', readable))];
    const { uploads, result } = await save(contents, epoch);
    const error = await result.then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(heldErase(error)).toBe(cause);
    expect(uploads).toEqual([]);
  });

  it('while a copy is unreadable at the counter cap, a full erase is refused and writes nothing (US-10 AC22)', async () => {
    const contents = [newer(MAX_COUNTER), JSON.stringify(record('B'))];
    const { files, uploads, result } = await save(contents, 1, true);
    await expect(result).rejects.toBeInstanceOf(SchemaTooNewError);
    expect(heldErase(await result.catch((e: unknown) => e))).toBeNull(); // the erase's own refusal carries no hold (US-10 AC23)
    expect(uploads).toEqual([]);
    expect(files.map((file) => file.content)).toEqual(contents);
  });

  it.each([
    [undefined, 1],
    ['{', 1],
    [JSON.stringify({ ...record('C'), schemaVersion: 999, meta: { eraseEpoch: 5 } }), 6],
  ] as const)(
    'writes the same erase to each readable copy and reports any skipped copy (case %#)', async (other, epoch) => {
      const contents = ['A', 'B'].map(id => JSON.stringify(record(id)));
      const { files, uploads, checks } = fakeDrive(other ? [other, ...contents] : contents);
      const result = await (await open()).deleteAllData();
      expect(result.success).toBe(true);
      if (other) {
        expect(result.warning).toContain('left it untouched');
        expect(files.shift()).toMatchObject({ content: other, version: 1 });
      } else expect(result.warning).toBeUndefined();
      expect(uploads).toEqual(files.map(file => file.id));
      expect(checks.slice(0, 2)).toEqual(uploads);
      expect(files[1].content).toBe(files[0].content);
      const erased: RoadmapFile = JSON.parse(files[0].content);
      expect(erased.measurements).toEqual([]);
      expect(erased.erasedRows?.ids).toEqual(['A', 'B']);
      expect(erased.meta.eraseEpoch).toBe(epoch);
    });
});
