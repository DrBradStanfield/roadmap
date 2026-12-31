/** US-35: what one folder import reads, answers, charges and reports, in the cases no other test holds. */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
vi.mock('./single-use-claims.server', () => ({ claimSingleUse: vi.fn(async () => 'claimed') }));
vi.mock('./product-events.server', () => ({ recordServerEvent: vi.fn(async () => {}) }));
vi.mock('@sentry/react-router', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));
import * as Sentry from '@sentry/react-router';
import { recordServerEvent } from './product-events.server';
import { claimSingleUse } from './single-use-claims.server';
import { type Extractor, hostedImporter, MAX_IMPORT_FILE_BYTES, MAX_IMPORT_ZIP_BYTES, MCP_IMPORT_BUDGET_MS } from './mcp-import.server';
import { connectionKey, IMPORT_FILES_PER_DAY, importFiles, resetMcpMemory, spendWrites, WRITES_PER_HOUR } from './mcp-grants.server';
import { machineFiles } from './rate-limiter';
import { StorageError } from '../../packages/health-core/src/adapter';
import type { ImportPayload } from '../../packages/health-core/src/mcp-import';
import { MemoryAdapter } from '../../packages/health-core/src/memory-adapter';
import { createEmptyFile } from '../../packages/health-core/src/roadmap-file';

const NOW = '2026-09-02T10:00:00.000Z';
const KEY = connectionKey({ rt: 'rt' });
const record = createEmptyFile({ deviceId: 'test', now: NOW });
const PDF = new TextEncoder().encode('%PDF-1.4\n');
const pdf = (n: number) => new Uint8Array([...PDF, n]);
const hashOf = (bytes: Uint8Array) => `sha256-${createHash('sha256').update(bytes).digest('hex')}`;
const letter = { classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null };
const reads: Extractor = async () => letter;
const timesOut: Extractor = async () => { throw new DOMException('signal timed out', 'TimeoutError'); };
function sized(length: number, head: ArrayLike<number>) { const bytes = new Uint8Array(length); bytes.set(head); return bytes; }
async function zipOf(members: number, tag = 0) {
  const zip = new JSZip();
  for (let i = 0; i < members; i++) zip.file(`m${i}.pdf`, new Uint8Array([...PDF, tag, i]));
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }));
}

/** A folder listing in this order. Each file is `[listed name, bytes, listed size?]`, and its ref is `id:<index>`. */
type Listed = [name: string, bytes: Uint8Array, size?: number];
class Folder extends MemoryAdapter {
  downloads: string[] = [];
  constructor(private listed: Listed[], private download: (ref: string, signal?: AbortSignal) => Promise<void> = async () => {}) { super(); }
  async list() { return this.listed.map(([name, bytes, size], i) => ({ name, ref: `id:${i}`, size: size ?? bytes.length, modified: '' })); }
  async readDocument(ref: string, signal?: AbortSignal) {
    this.downloads.push(ref);
    await this.download(ref, signal);
    return new Blob([this.listed[Number(ref.slice(3))][1] as Uint8Array<ArrayBuffer>]);
  }
}
function importer(adapter: MemoryAdapter, extract: Extractor = reads, provider: 'dropbox' | 'google' = 'dropbox') {
  return hostedImporter({ token: { clientId: 'c.test', provider, rt: 'rt', exp: 0 }, adapter, client: 'claude', maxCorrectionAgeDays: 90, clock: () => Date.parse(NOW), extract });
}
async function answer(folder: MemoryAdapter, extract?: Extractor, fileNames?: string[], file = record) {
  const bundle = await importer(folder, extract).extract!({ fileNames }, file, Date.now() + MCP_IMPORT_BUDGET_MS);
  if (!('files' in bundle)) throw new Error(bundle.refusal);
  return bundle;
}
const rows = (bundle: Awaited<ReturnType<typeof answer>>) => bundle.files.map((f) => [f.name, f.status, f.reason]);
const events = () => vi.mocked(recordServerEvent).mock.calls;

beforeEach(() => { vi.stubEnv('MCP_SEAL_KEYS', Buffer.alloc(32, 7).toString('base64')); resetMcpMemory(); machineFiles.reset(); vi.clearAllMocks(); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('US-35 AC2, AC3: which files a call reads', () => {
  it('a Google connection and a store that cannot list are refused, each counted once with no files and nothing read', async () => {
    const folder = new Folder([['a.pdf', PDF]]);
    const noList = Object.assign(new Folder([]), { list: undefined }) as unknown as MemoryAdapter;
    for (const surface of [importer(folder, reads, 'google'), importer(noList)]) {
      expect(await surface.extract!({}, record, Date.now() + MCP_IMPORT_BUDGET_MS)).toEqual({ refusal: expect.stringMatching(/^This record lives in Google Drive/) });
    }
    expect(events()).toEqual(Array(2).fill(['mcp_import', { route: 'drive_refused', phase: 'extract', files: '0' }]));
    expect(folder.downloads).toEqual([]);
  });

  it('a listing that fails before the deadline throws the store\'s own error', async () => {
    const folder = new Folder([]);
    folder.list = async () => { throw new StorageError('Dropbox list failed (401)', undefined, undefined, 401, undefined, 'refused'); };
    await expect(answer(folder)).rejects.toMatchObject({ status: 401 });
  });

  it('a name that is not in the folder is said back on one line, beside what the folder holds', async () => {
    const wanted = ['bad\u0007\nname.pdf'];
    await expect(answer(new Folder([]), reads, wanted)).rejects.toThrow('“bad name.pdf” is not an importable file in the folder root. Nothing was read. The folder holds: no importable files.');
  });

  it('a file is named clean, downloaded once by the ref the listing gave, however often it is asked for', async () => {
    const folder = new Folder([['a.pdf', PDF], ['f\u0007.pdf', pdf(1)]]);
    expect(rows(await answer(folder, reads, ['f.pdf', 'f.pdf']))).toEqual([['f.pdf', 'extracted', undefined]]);
    expect(folder.downloads).toEqual(['id:1']);
  });
});

describe('US-35 AC5, AC13: what the size and the bytes decide', () => {
  const FILE = MAX_IMPORT_FILE_BYTES;
  const ZIP = MAX_IMPORT_ZIP_BYTES;
  const PK = [0x50, 0x4b, 3, 4];
  it.each<[string, Listed, downloads: number, unknown[]]>([
    ['a file listed one byte over the limit is not downloaded', ['a.pdf', PDF, FILE + 1], 0, ['a.pdf', 'failed', 'too_large']],
    ['a file listed at the limit is read', ['a.pdf', PDF, FILE], 1, ['a.pdf', 'extracted', undefined]],
    ['a file that arrives one byte over the limit is not read', ['a.pdf', sized(FILE + 1, PDF), 9], 1, ['a.pdf', 'failed', 'too_large']],
    ['a file that arrives at the limit is read', ['a.pdf', sized(FILE, PDF), 9], 1, ['a.pdf', 'extracted', undefined]],
    ['a ZIP listed one byte over its limit is not downloaded', ['a.zip', PDF, ZIP + 1], 0, ['a.zip', 'failed', 'too_large']],
    ['a .ZIP listed at its limit is downloaded', ['a.ZIP', PDF, ZIP], 1, ['a.ZIP', 'extracted', undefined]],
    ['a ZIP that arrives one byte over its limit is not opened', ['a.zip', sized(ZIP + 1, PK), 9], 1, ['a.zip', 'failed', 'too_large']],
    ['a ZIP that arrives at its limit is opened, and this one is damaged', ['a.zip', sized(ZIP, PK), 9], 1, ['a.zip', 'failed', 'unreadable']],
    ['bytes of no accepted type are unsupported', ['a.pdf', new TextEncoder().encode('plain text')], 1, ['a.pdf', 'failed', 'unsupported']],
  ])('%s', async (_what, listed, downloads, row) => {
    const folder = new Folder([listed]);
    expect(rows(await answer(folder))).toEqual([row]);
    expect(folder.downloads).toHaveLength(downloads);
    expect(events()).toEqual([['mcp_import', { route: 'dropbox', phase: 'extract', files: row[1] === 'extracted' ? '1' : '0' }]]);
  });

  it('ZIP bytes under a .pdf name open as a ZIP, and a ZIP that will not open does not stop the next', async () => {
    const folder = new Folder([['a.zip', new Uint8Array([...PK, 1, 2, 3])], ['b.pdf', await zipOf(1)]]);
    expect(rows(await answer(folder))).toEqual([['a.zip', 'failed', 'unreadable'], ['b.pdf/m0.pdf', 'extracted', undefined]]);
  });

  it('a 403 on a download ends the call, as a 401 does', async () => {
    const folder = new Folder([['a.pdf', PDF]], async () => { throw new StorageError('Dropbox download failed (403)', undefined, undefined, 403, undefined, 'refused'); });
    await expect(answer(folder)).rejects.toMatchObject({ status: 403 });
  });
});

describe('US-35 AC5b, AC10: the deadline and the shared ZIP budget', () => {
  it('files still queued at the deadline are not downloaded: they get no row and go to remaining ahead of the ones cut off', async () => {
    vi.useFakeTimers();
    const folder = new Folder(['a', 'b', 'c', 'd', 'e'].map((n, i): Listed => [`${n}.pdf`, pdf(i)]), (_ref, signal) => new Promise((_, reject) => { signal!.addEventListener('abort', () => reject(signal!.reason)); }));
    const pending = answer(folder);
    await vi.advanceTimersByTimeAsync(MCP_IMPORT_BUDGET_MS);
    const bundle = await pending;
    expect(rows(bundle)).toEqual(['a.pdf', 'b.pdf', 'c.pdf'].map((name) => [name, 'skipped', 'time']));
    expect(bundle.remaining).toEqual(['d.pdf', 'e.pdf', 'a.pdf', 'b.pdf', 'c.pdf']);
    expect(folder.downloads).toHaveLength(3);
  });

  it('a ZIP whose turn comes after the deadline is skipped for time, not opened, even with the budget spent', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    const load = JSZip.loadAsync.bind(JSZip);
    const opened = vi.spyOn(JSZip, 'loadAsync').mockImplementation(async (bytes) => {
      const zip = await load(bytes);
      await vi.advanceTimersByTimeAsync(MCP_IMPORT_BUDGET_MS);
      return zip;
    });
    const bundle = await answer(new Folder([['a.zip', await zipOf(20)], ['b.zip', await zipOf(1, 1)]]));
    expect(rows(bundle).at(-1)).toEqual(['b.zip', 'skipped', 'time']);
    expect(opened).toHaveBeenCalledTimes(1);
    expect(bundle.remaining).toEqual(['a.zip', 'b.zip']);
  });

  it('a file asked for by name whose download outlasts the budget is still named for another try', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const slow = new Folder([['a.pdf', PDF]], async () => { vi.setSystemTime(Date.now() + MCP_IMPORT_BUDGET_MS); });
    const bundle = await answer(slow, reads, ['a.pdf']);
    expect([rows(bundle), bundle.remaining]).toEqual([[['a.pdf', 'skipped', 'time']], ['a.pdf']]);
  });

  it('two ZIPs whose clean names are the same go to remaining once', async () => {
    const same: Listed[] = [['q\u0007.zip', await zipOf(2, 1)], ['q.zip', await zipOf(2, 2)]];
    // Both reach their turn with the budget spent.
    expect((await answer(new Folder([['a.zip', await zipOf(20)], ...same]))).remaining).toEqual(['q.zip']);
    // The first is cut short; the second is the sixth file.
    resetMcpMemory();
    const loose = [1, 2, 3].map((n): Listed => [`b${n}.pdf`, pdf(n)]);
    expect((await answer(new Folder([['a.zip', await zipOf(19)], ...loose, ...same]))).remaining).toEqual(['q.zip']);
  });

  it('an imported file whose download outlasts the budget is skipped for time, not called imported', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const filed = { ...record, documents: [{ id: 'd', title: 'Letter', type: 'clinic_letter', date: null, fileRef: '', contentHash: hashOf(PDF), mimeType: 'application/pdf', extractedText: '', addedAt: NOW, sourceFileName: 'x' }] } as unknown as typeof record;
    expect(rows(await answer(new Folder([['a.pdf', PDF]]), reads, undefined, filed))).toEqual([['a.pdf', 'already_imported', undefined]]);
    const slow = new Folder([['a.pdf', PDF]], async () => { vi.setSystemTime(Date.now() + MCP_IMPORT_BUDGET_MS); });
    expect(rows(await answer(slow, reads, undefined, filed))).toEqual([['a.pdf', 'skipped', 'time']]);
  });
});

describe('US-35 AC9, AC10, AC13: charges, rows and reports', () => {
  const base = { name: 'a.pdf', contentHash: hashOf(PDF), mimeType: 'application/pdf', status: 'failed' };
  it.each<[string, () => void, Extractor, object, left: { files: number; machine: number; writes: number }]>([
    ['the connection\'s own quota', () => importFiles.take(KEY, IMPORT_FILES_PER_DAY), reads, { reason: 'quota' }, { files: 0, machine: 0, writes: 0 }],
    ['the server\'s shared quota', () => machineFiles.take('machine', machineFiles.remaining('machine')), reads, { reason: 'quota', sharedLimit: true }, { files: IMPORT_FILES_PER_DAY, machine: 0, writes: 0 }],
    ['the hour\'s allowance', () => spendWrites(KEY, WRITES_PER_HOUR), reads, { reason: 'allowance' }, { files: IMPORT_FILES_PER_DAY, machine: 0, writes: 0 }],
    ['a model call that timed out keeps the write it cost', () => {}, timesOut, { reason: 'time' }, { files: IMPORT_FILES_PER_DAY, machine: 0, writes: 1 }],
  ])('%s: the row keeps the hash and type, and the counters say what stands', async (_what, spend, extract, row, left) => {
    spend();
    const machineBefore = machineFiles.remaining('machine');
    expect((await answer(new Folder([['a.pdf', PDF]]), extract)).files).toEqual([{ ...base, ...row }]);
    expect([importFiles.remaining(KEY), machineBefore - machineFiles.remaining('machine')]).toEqual([left.files, left.machine]);
    // Exactly `writes` were taken: the rest of the hour can still be spent, and nothing more.
    const rest = row && 'reason' in row && row.reason === 'allowance' ? 0 : WRITES_PER_HOUR - left.writes;
    expect([spendWrites(KEY, rest), spendWrites(KEY, 1)]).toEqual([true, false]);
  });

  it('a 413 is not an error report, a thrown value that is no Error is reported as unknown, and the model is called for the connector', async () => {
    const purposes: string[] = [];
    const throws = (error: unknown): Extractor => async (_pages, { purpose }) => { purposes.push(purpose); throw error; };
    await answer(new Folder([['a.pdf', PDF]]), throws(new Error('Anthropic API error (status 413) (request_too_large)')));
    expect(Sentry.captureException).not.toHaveBeenCalled();
    expect(rows(await answer(new Folder([['a.pdf', PDF]]), throws('words')))).toEqual([['a.pdf', 'failed', 'unreadable']]);
    expect(vi.mocked(Sentry.captureException).mock.calls).toEqual([[expect.objectContaining({ name: 'unknown' }), { tags: { feature: 'mcp_import', errorName: 'unknown' }, extra: { kind: 'application/pdf' } }]]);
    expect(purposes).toEqual(['CONNECTOR', 'CONNECTOR']);
  });
});

describe('US-35 AC7, AC18, AC21: the parked receipt', () => {
  const ID = '1111aaaa-2222-4333-8444-5555555555bb';
  const PENDING = `imports/pending-${ID}.json`;
  const deadline = () => Date.now() + MCP_IMPORT_BUDGET_MS;
  const at = (seconds: number) => new Date(Date.parse(NOW) + seconds * 1000).toISOString();
  const payload = { id: ID, route: 'assistant', createdAt: NOW, candidates: [{ id: 'c1', sourceFileName: 'a.pdf' }], documents: [{ sourceFileName: 'b.pdf' }] } as unknown as ImportPayload;
  const commit = (accept: string[] = []) => ({ receipt: ID, accept, replace: [], approval: 'Yes' });

  it('a claim is one per receipt and connection for its hour and two minutes, and counts the files of values and documents', async () => {
    const surface = importer(new MemoryAdapter());
    const other = hostedImporter({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'other', exp: 0 }, adapter: new MemoryAdapter(), client: 'claude', maxCorrectionAgeDays: 90, clock: () => 0 });
    expect([surface.client, surface.maxCorrectionAgeDays, surface.budgetMs]).toEqual(['claude', 90, MCP_IMPORT_BUDGET_MS]);
    for (const claimant of [surface, other]) expect(await claimant.claim!(payload, 0)).toBeTypeOf('function');
    const [mine, theirs] = vi.mocked(claimSingleUse).mock.calls;
    expect(mine.slice(1, 3)).toEqual(['mcp-import', 62 * 60_000]);
    expect(mine[0]).not.toBe(theirs[0]);
    expect(events()[0]).toEqual(['mcp_import', { route: 'assistant', phase: 'commit', files: '2-5' }]);
    spendWrites(KEY, WRITES_PER_HOUR - 1);
    expect(await surface.claim!(payload, 0)).toContain('write allowance');
    expect(surface.released).toBeUndefined();
  });

  it('the sweep takes files over two hours old one at a time, stops at the first it cannot delete, and counts that once', async () => {
    const adapter = new MemoryAdapter();
    const old = at(-7201);
    const listed = [['a', at(-7200)], ['b', ''], ['c', old], ['d', old], ['e', old]].map(([n, modified]) => ({ name: `imports/pending-${n}.json`, ref: n, size: 1, modified }));
    const calls: unknown[] = [];
    adapter.list = async (_folder, signal) => { calls.push(['list', signal instanceof AbortSignal]); return listed; };
    adapter.remove = async (name, signal) => {
      calls.push([name, signal instanceof AbortSignal]);
      await new Promise((resolve) => setTimeout(resolve, 1));
      if (name.includes('-d')) throw new Error('no');
      calls.push('deleted');
    };
    const write = vi.spyOn(adapter, 'write');
    expect(await importer(adapter).stash(payload, deadline(), record)).toHaveProperty('receipt', ID);
    expect(write.mock.calls).toEqual([[PENDING, expect.objectContaining({ v: 2 }), null, expect.any(AbortSignal)]]);
    expect(calls).toEqual([['list', true], ['imports/pending-c.json', true], 'deleted', ['imports/pending-d.json', true]]);
    expect(vi.mocked(Sentry.captureMessage).mock.calls).toEqual([['mcp_import: pending file not deleted', { level: 'warning', tags: { feature: 'mcp_import' } }]]);
  });

  it('a store that cannot delete is not swept, and a discard there reports nothing', async () => {
    const adapter = Object.assign(new MemoryAdapter(), { remove: undefined }) as unknown as MemoryAdapter;
    const list = vi.spyOn(adapter, 'list');
    await importer(adapter).stash(payload, deadline(), record);
    await importer(adapter).discard(payload, deadline());
    expect(list).not.toHaveBeenCalled();
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it.each([
    [new DOMException('x', 'TimeoutError'), 'TimeoutError'], [new DOMException('x', 'AbortError'), 'AbortError'], [new TypeError('secret-name'), 'other'],
  ])('a park that fails with %s is reported by class alone', async (error, errorClass) => {
    const adapter = new MemoryAdapter();
    adapter.write = async () => { throw error; };
    expect(await importer(adapter).stash(payload, deadline(), record)).toEqual({ refusal: 'The candidates could not be parked in the user’s folder, so there is nothing to commit. Try the import again.' });
    expect(vi.mocked(Sentry.captureMessage).mock.calls).toStrictEqual([['mcp_import: candidates not parked', { level: 'warning', tags: { feature: 'mcp_import', errorClass } }]]);
  });

  it('a pending file edited in any one part of its shape is not readable; read whole, an unknown id is said back on one line', async () => {
    const adapter = new MemoryAdapter();
    const surface = importer(adapter);
    await surface.stash(payload, deadline(), record);
    const stored = adapter.cloud.files.get(PENDING)!;
    const open = (accept?: string[]) => surface.open(commit(accept), record, at(11), deadline());
    for (const edit of [{ v: 1 }, { payload: 'x' }, { payload: null }, { issued: '5' }, { issued: 1.5 }, { mac: 7 }]) {
      adapter.cloud.files.set(PENDING, { ...stored, json: JSON.stringify({ ...JSON.parse(stored.json), ...edit }) });
      expect(await open(), JSON.stringify(edit)).toEqual({ refusal: 'The pending import is not readable. Nothing was written. Extract again.' });
    }
    adapter.cloud.files.set(PENDING, stored);
    expect(await open(['zz\u0001\n9'])).toEqual({ refusal: 'zz 9 is not a candidate in this receipt. Nothing was written.' });
    expect(await open(['c1'])).toEqual(payload);
  });

  it('a record erased before the extract still takes its own commit', async () => {
    const erased = { ...record, meta: { ...record.meta, eraseEpoch: 1, erasedAt: NOW } };
    const surface = importer(new MemoryAdapter());
    await surface.stash(payload, deadline(), erased);
    expect(await surface.open(commit(), erased, at(11), deadline())).toEqual(payload);
    expect(await surface.open(commit(), record, at(11), deadline())).toMatchObject({ reason: 'value-changed' });
  });

  it('a pending file the store refuses to read before the deadline throws the store\'s own error', async () => {
    const adapter = new MemoryAdapter();
    adapter.read = async () => { throw new StorageError('Dropbox read failed (401)', undefined, undefined, 401, undefined, 'refused'); };
    await expect(importer(adapter).open(commit(), record, NOW, deadline())).rejects.toMatchObject({ status: 401 });
  });
});

describe('US-35 AC10d: the whole-call budget setting', () => {
  // A cloud folder answers after a moment, and a request whose time is up fails.
  async function importWith(setting: string) {
    vi.stubEnv('MCP_IMPORT_BUDGET_MS', setting);
    vi.resetModules();
    const { hostedImporter: fresh } = await import('./mcp-import.server');
    const folder = new Folder([['a.pdf', PDF]]);
    const listed = await folder.list();
    folder.list = async (_prefix?: string, signal?: AbortSignal) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      signal?.throwIfAborted();
      return listed;
    };
    const surface = fresh({ token: { clientId: 'c.test', provider: 'dropbox', rt: 'rt', exp: 0 }, adapter: folder, client: 'claude', maxCorrectionAgeDays: 90, clock: () => Date.parse(NOW), extract: reads });
    return { budgetMs: surface.budgetMs, bundle: await surface.extract!({}, record, Date.now() + surface.budgetMs) };
  }

  it.each(['40s', '40,000', '40000   # whole-call budget', '-1', '   '])('%j is not a number of 0 or more: the call has 40 s, reads the folder and warns once by name', async (setting) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await importWith(setting)).toMatchObject({ budgetMs: 40_000, bundle: { files: [{ name: 'a.pdf', status: 'extracted' }], remaining: [] } });
    expect(warn.mock.calls).toEqual([['MCP_IMPORT_BUDGET_MS is not a number of 0 or more, so the default 40000 applies.']]);
  });

  it.each([['', 40_000], ['25000', 25_000]])('%j gives %i ms, with no warning', async (setting, budgetMs) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await importWith(setting)).toMatchObject({ budgetMs, bundle: { files: [{ name: 'a.pdf', status: 'extracted' }] } });
    expect(warn).not.toHaveBeenCalled();
  });
});
