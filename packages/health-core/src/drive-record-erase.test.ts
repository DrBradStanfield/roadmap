import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROADMAP_FILE_NAME, UNREACHABLE_HINT } from './adapter';
import { DriveAdapter } from './drive-rest';
import { MemoryAdapter } from './memory-adapter';
import { RecordSession } from './record-session';
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';

const now = '2026-12-01T00:00:00.000Z';

function record(id: string) {
  const file = createEmptyFile({ deviceId: 'test', now });
  file.measurements.push(createMeasurement({ id, metricType: 'weight', value: 80, recordedAt: '2026-11-01', createdAt: now }));
  return file;
}

function fakeDrive(contents: string[], afterUpload?: (files: { content: string; version: number }[], id: string) => void, refuse?: string) {
  const files = contents.map((content, i) => ({ id: String(i), version: 1, content }));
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

const open = () => RecordSession.open({
  tier: 'cloud', store: new DriveAdapter('test-token-good'),
  clearOffFileData() {}, clearedErase: () => null, noteCleared() {},
  deviceId: () => 'test', clock: { now: () => Date.parse(now) },
  timers: { set: () => ({}), clear() {} }, remoteChanged() {},
  failureCause: () => 'unknown', report() {},
  mirror: {
    adapter: new MemoryAdapter(), pending: { get: () => false, set() {}, clear() {} },
    writesStopped: () => false, wipe: async () => {}, opened() {},
  },
});

afterEach(() => vi.unstubAllGlobals());

describe('US-10 AC4a Drive record erase', () => {
  it('checks each version just before upload and continues with the remaining copies', async () => {
    const changed = JSON.stringify(record('D'));
    const { files, uploads } = fakeDrive(['A', 'B', 'C'].map(id => JSON.stringify(record(id))), (copies, id) => {
      if (id === '0') {
        copies[1].content = changed;
        copies[1].version++;
      }
    });
    const result = await (await open()).deleteAllData();
    expect(result).toMatchObject({ success: true, warning: UNREACHABLE_HINT });
    expect(uploads).toEqual(['0', '2']);
    expect(files[1].content).toBe(changed);
    expect(files[2].content).toBe(files[0].content);
  });

  it('reports a copy whose upload Drive refuses and erases the others', async () => {
    const contents = ['A', 'B', 'C'].map(id => JSON.stringify(record(id)));
    const { files, uploads } = fakeDrive(contents, undefined, '1');
    const result = await (await open()).deleteAllData();
    expect(result).toMatchObject({ success: true, warning: UNREACHABLE_HINT });
    expect(uploads).toEqual(['0', '2']);
    expect(files[1].content).toBe(contents[1]);
    expect(JSON.parse(files[2].content).measurements).toEqual([]);
  });

  it('an ordinary save writes the winner only and leaves the other copies as they were', async () => {
    const contents = ['A', 'B'].map(id => JSON.stringify(record(id)));
    const { files, uploads } = fakeDrive(contents);
    const drive = new DriveAdapter('test-token-good');
    const read = await drive.read(ROADMAP_FILE_NAME);
    const result = await drive.write(ROADMAP_FILE_NAME, read.body as object, read.version);
    expect(result.warning).toBeUndefined();
    expect(uploads).toEqual(['0']);
    expect(files[1].content).toBe(contents[1]);
    expect(JSON.parse(files[0].content).measurements.map((m: { id: string }) => m.id).sort()).toEqual(['A', 'B']);
  });

  it('reports a copy whose readback does not confirm the erase', async () => {
    const contents = ['A', 'B'].map(id => JSON.stringify(record(id)));
    const { files } = fakeDrive(contents, (copies, id) => {
      if (id === '1') copies[1].content = contents[1];
    });
    const result = await (await open()).deleteAllData();
    expect(result).toMatchObject({ success: true, warning: UNREACHABLE_HINT });
    expect(JSON.parse(files[0].content).measurements).toEqual([]);
    expect(files[1].content).toBe(contents[1]);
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
