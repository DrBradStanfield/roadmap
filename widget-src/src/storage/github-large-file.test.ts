/**
 * US-09 AC13c: a GitHub file over 1 MB is read through its blob, and one GitHub
 * does not hand over is never "no record".
 *
 * The fake answers as GitHub was seen to on 2026-12-27, for a public file of
 * 1,102,547 bytes, read with this adapter's Accept and version headers and no
 * token: the contents address gives 200 with `content: ""`, `encoding: "none"`,
 * the size and the sha, and `git/blobs/<sha>` gives all the bytes in base64. A
 * sha is git's own hash of the bytes. Not tried there: a private repo with a
 * token, and a save. Synthetic data, no network.
 */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from '@roadmap/health-core/adapter';
import { ROADMAP_DOC } from '@roadmap/health-core/roadmap-doc';
import { createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { SyncManager } from '@roadmap/health-core/sync-manager';
import { GitHubAdapter } from './github';
import { ChatHistoryStore } from './chat-history-store';

const TOKEN = 'synthetic-token';
const REPO = 'https://api.github.com/repos/synthetic/synthetic-private';
const RECORD = 'health-roadmap.json';
const CHAT = 'chat-history.json';
const NOW = '2026-10-28T00:00:00.000Z';
const INLINE_LIMIT = 1_000_000;

const reply = (status: number, body: unknown) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const shaOf = (bytes: Buffer) => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');

/** A private repo. `onBlob` runs before a blob is served and may answer in its place. */
function gitHub(files: Record<string, string | Buffer> = {}) {
  const blobs = new Map<string, Buffer>();
  const heads = new Map<string, string>();
  const calls: string[] = [];
  const store = (path: string, content: string | Buffer) => {
    const bytes = Buffer.from(content);
    const sha = shaOf(bytes);
    blobs.set(sha, bytes);
    heads.set(path, sha);
    return sha;
  };
  for (const [path, content] of Object.entries(files)) store(path, content);
  const hub = {
    calls,
    store,
    sha: (path: string) => heads.get(path),
    text: (path: string) => blobs.get(heads.get(path)!)!.toString(),
    puts: () => calls.filter((call) => call.startsWith('PUT')),
    fields: {} as Record<string, unknown>, // laid over a large file's contents answer
    onBlob: undefined as ((sha: string) => Response | undefined) | undefined,
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? 'GET'} ${url.slice(REPO.length)}`);
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${TOKEN}`);
    if (url === REPO) return reply(200, { private: true });
    const answer = (sha: string) => ({ sha, size: blobs.get(sha)!.length, encoding: 'base64', content: blobs.get(sha)!.toString('base64').replace(/.{60}/g, '$&\n') });
    if (url.startsWith(`${REPO}/git/blobs/`)) {
      const sha = url.slice(`${REPO}/git/blobs/`.length);
      return hub.onBlob?.(sha) ?? (blobs.has(sha) ? reply(200, answer(sha)) : reply(404, { message: 'Not Found' }));
    }
    const path = decodeURIComponent(url.slice(`${REPO}/contents/`.length));
    const held = heads.get(path);
    if (init.method === 'PUT') {
      const sent = JSON.parse(String(init.body)) as { sha?: string; content: string };
      if (sent.sha !== held) return reply(sent.sha ? 409 : 422, { message: 'sha does not match' });
      return reply(200, { content: { sha: store(path, Buffer.from(sent.content, 'base64')) } });
    }
    if (!held) return reply(404, { message: 'Not Found' });
    const full = answer(held);
    return reply(200, full.size > INLINE_LIMIT ? { ...full, content: '', encoding: 'none', ...hub.fields } : full);
  }));
  return hub;
}

const adapter = () => new GitHubAdapter({ token: TOKEN, owner: 'synthetic', repo: 'synthetic-private' });
const sync = (device = 'dev') => new SyncManager(adapter(), device, ROADMAP_DOC, { now: () => NOW });
const record = (...ids: string[]): RoadmapFile => {
  const file = ROADMAP_DOC.migrate(null, { deviceId: 'dev', now: NOW });
  file.measurements = ids.map((id, i) => createMeasurement({ id, metricType: 'weight', value: 80, recordedAt: `2026-10-0${i + 1}`, createdAt: NOW }));
  return file;
};
const PAD = ' '.repeat(INLINE_LIMIT);
/** Real JSON, over 1 MB, with a letter that takes two bytes. */
const large = (body: object) => PAD + JSON.stringify({ ...body, note: 'é' });
const ids = (text: string) => (JSON.parse(text) as RoadmapFile).measurements.map((row) => row.id).sort();
const chat = (id: string) => ({ id, title: 'synthetic', createdAt: NOW, updatedAt: NOW, messages: [{ id: `${id}-m`, role: 'user', content: 'synthetic', createdAt: NOW }] });
const CHATS = { schemaVersion: 1, meta: { createdAt: NOW, updatedAt: NOW, lastDeviceId: 'dev', lamport: 1 }, conversations: [chat('c1')] };

beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => void items.set(k, v), removeItem: (k: string) => void items.delete(k) });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('US-09 AC13c: a GitHub file over 1 MB is read', () => {
  it.each([
    ['as GitHub documents it', {}],
    ['with no encoding field', { encoding: undefined }],
    ['with no size field', { size: undefined }],
  ])('the record, %s, with the sha of the bytes it read', async (_name, fields) => {
    const hub = gitHub({ [RECORD]: large({ hello: 'synthetic' }) });
    hub.fields = fields;
    await expect(adapter().read(RECORD)).resolves.toEqual({ body: { hello: 'synthetic', note: 'é' }, version: hub.sha(RECORD) });
    expect(hub.calls).toEqual([`GET /contents/${RECORD}`, `GET /git/blobs/${hub.sha(RECORD)}`]);
  });

  it('a save after a large read adds to the record and loses nothing', async () => {
    const hub = gitHub({ [RECORD]: large(record('a1')) });
    expect((await sync().load()).measurements.map((row) => row.id)).toEqual(['a1']);
    await sync().save(record('a1', 'a2'));
    expect(ids(hub.text(RECORD))).toEqual(['a1', 'a2']);
    expect(hub.puts()).toHaveLength(1);
  });

  it('a save whose own result is over 1 MB is checked after the write and opens again', async () => {
    const hub = gitHub({ [RECORD]: JSON.stringify(record('a1')) });
    const grown = record('a1', ...Array.from({ length: 5_000 }, (_, i) => `row-${i}`));
    await sync().save(grown);
    expect(hub.text(RECORD).length).toBeGreaterThan(INLINE_LIMIT);
    expect((await sync().load()).measurements).toHaveLength(5_001);
  });

  it('another device saves between the two requests: the old sha is refused, and both changes are kept', async () => {
    const hub = gitHub({ [RECORD]: large(record('a1')) });
    const before = hub.sha(RECORD);
    hub.onBlob = () => { hub.onBlob = undefined; hub.store(RECORD, large(record('a1', 'b1'))); return undefined; };
    const read = await adapter().read(RECORD);
    expect(read.version).toBe(before);
    expect(ids(JSON.stringify(read.body))).toEqual(['a1']);
    await expect(adapter().write(RECORD, record('a1'), read.version)).rejects.toMatchObject({ name: 'ConflictError' });

    hub.onBlob = () => { hub.onBlob = undefined; hub.store(RECORD, large(record('a1', 'b1', 'b2'))); return undefined; };
    await sync().save(record('a1', 'a2'));
    expect(ids(hub.text(RECORD))).toEqual(['a1', 'a2', 'b1', 'b2']);
    expect(hub.puts()).toHaveLength(3); // refused above, refused in the save, then landed
  });

  it('an open page asks for the sha at each check and downloads the file again only when it changed', async () => {
    const hub = gitHub({ [RECORD]: large(record('a1')) });
    const page = sync();
    const blobs = () => hub.calls.filter((call) => call.includes('/git/blobs/'));
    for (let minute = 0; minute < 60; minute++) {
      const file = await page.load();
      expect(file.measurements.map((row) => row.id)).toEqual(['a1']);
      file.measurements = []; // what the page does to its copy never reaches the next read
    }
    expect(hub.calls.filter((call) => call === `GET /contents/${RECORD}`)).toHaveLength(60);
    expect(blobs()).toHaveLength(1);

    hub.store(RECORD, large(record('a1', 'b1')));
    expect((await page.load()).measurements.map((row) => row.id)).toEqual(['a1', 'b1']);
    hub.store(RECORD, large(record('a1', 'b1', 'b2')));
    await page.save(record('a1', 'a2'));
    expect(ids(hub.text(RECORD))).toEqual(['a1', 'a2', 'b1', 'b2']);
    expect(hub.puts()).toHaveLength(1);
  });

  it('an answer cut short is not kept: the next read asks again and opens', async () => {
    const hub = gitHub({ [RECORD]: large({ hello: 'synthetic' }) });
    hub.onBlob = (sha) => { hub.onBlob = undefined; return reply(200, { sha, content: btoa('{"hello":"syn'), encoding: 'base64' }); };
    const github = adapter();
    await expect(github.read(RECORD)).rejects.toBeInstanceOf(StorageError);
    await expect(github.read(RECORD)).resolves.toMatchObject({ body: { hello: 'synthetic' } });
  });

  it('log-off drops the kept copy, and one during the download keeps none', async () => {
    const hub = gitHub({ [RECORD]: large({ hello: 'synthetic' }) });
    const github = adapter();
    await github.read(RECORD);
    expect(github['kept']?.sha).toBe(hub.sha(RECORD));
    await github.disconnect();
    expect(github['kept']).toBeUndefined();

    const leaving = adapter();
    hub.onBlob = () => { void leaving.disconnect(); return undefined; };
    await leaving.read(RECORD);
    expect(leaving['kept']).toBeUndefined();
  });

  it('the chat file opens with its chats, and a delete lands', async () => {
    const hub = gitHub({ [CHAT]: large(CHATS) });
    const store = await ChatHistoryStore.create(adapter());
    expect(store.listConversations().map((c) => c.id)).toEqual(['c1']);
    await store.deleteConversation('c1');
    expect(JSON.parse(hub.text(CHAT))).toMatchObject({ conversations: [{ id: 'c1', deleted: true }] });
  });

  it.each([
    ['a document', 'documents/lab #1.pdf', 'documents/lab #1.pdf'],
    ['a document under its older address', 'documents/lab #1.pdf', 'documents/lab '],
  ])('%s, byte for byte', async (_name, ref, stored) => {
    const bytes = Buffer.alloc(INLINE_LIMIT + 7, 0xff).fill(0x0a, 5, 900);
    gitHub({ [stored]: bytes });
    const read = Buffer.from(await (await adapter().readDocument(ref)).arrayBuffer());
    expect(read.equals(bytes)).toBe(true);
  });
});

/** Every way the second request can fail, with the start of the record read's error. */
const OTHER = Buffer.from(JSON.stringify({ hello: 'other' }));
const NO_FILE = 'GitHub read failed: the answer did not hold the file.';
const FAILURES: [string, (sha: string) => Response, string, number | undefined][] = [
  ['no such blob', () => reply(404, { message: 'Not Found' }), 'GitHub read failed (404).', 404],
  ['a refused token', () => reply(401, { message: 'Bad credentials' }), 'GitHub read failed (401).', 401],
  ['over 100 MB, or a rate limit', () => reply(403, { message: 'too large' }), 'GitHub read failed (403).', 403],
  ['a server error', () => reply(502, 'Bad gateway'), 'GitHub read failed (502).', 502],
  ['no network', () => { throw new TypeError('Failed to fetch'); }, 'GitHub did not answer', undefined],
  ['a 200 with no body', () => new Response(null), NO_FILE, undefined],
  ['a 200 that is not JSON', () => reply(200, '<html>'), NO_FILE, undefined],
  ['a 200 of null', () => reply(200, 'null'), NO_FILE, undefined],
  ['a 200 with empty content', (sha) => reply(200, { sha, size: 1_200_000, content: '', encoding: 'none' }), NO_FILE, undefined],
  ['a 200 with no content field', (sha) => reply(200, { sha, size: 1_200_000 }), NO_FILE, undefined],
  ['another blob', () => reply(200, { sha: shaOf(OTHER), size: OTHER.length, content: OTHER.toString('base64'), encoding: 'base64' }), NO_FILE, undefined],
];
const FULL_ONLY: typeof FAILURES = [
  ['content cut short', (sha) => reply(200, { sha, content: btoa('{"hello":"syn'), encoding: 'base64' }), 'GitHub read failed: file is not valid JSON', undefined],
  ['content of line ends only', (sha) => reply(200, { sha, content: '\n', encoding: 'base64' }), 'GitHub read failed: file is not valid JSON', undefined],
];

describe('US-09 AC13c: a large file GitHub does not hand over is never an empty record', () => {
  it.each([...FAILURES, ...FULL_ONLY])('%s: the read fails, nothing opens empty and nothing is written', async (_name, answer, message, status) => {
    const hub = gitHub({ [RECORD]: large(record('a1')), [CHAT]: large(CHATS) });
    hub.onBlob = answer;
    const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(console, level));
    const error = await adapter().read(RECORD).then((read) => read, (e: unknown) => e);
    expect(error).toBeInstanceOf(StorageError);
    expect(error).toMatchObject({ message: expect.stringContaining(message) as string, status });
    await expect(sync().load()).rejects.toBeInstanceOf(StorageError);
    await expect(sync().save(record('a2'))).rejects.toBeInstanceOf(StorageError);
    await expect(ChatHistoryStore.create(adapter())).rejects.toBeInstanceOf(StorageError);
    expect(hub.puts()).toEqual([]);
    const { message: said, hint, cause, stack } = error as StorageError;
    expect(`${said} ${hint} ${String(cause)} ${stack}`).not.toContain(TOKEN);
    expect(logged.flatMap((spy) => spy.mock.calls)).toEqual([]);
  });

  it.each(FAILURES)('%s: a document read fails', async (_name, answer, _message, status) => {
    const hub = gitHub({ 'documents/lab.pdf': Buffer.alloc(INLINE_LIMIT + 1) });
    hub.onBlob = answer;
    const words = status ? new RegExp(`^GitHub document read failed \\(${status}\\)\\.$`) : /GitHub (document read failed: the file is empty or did not arrive whole\.|did not answer)/;
    await expect(adapter().readDocument('documents/lab.pdf')).rejects.toMatchObject({ name: 'StorageError', status, message: expect.stringMatching(words) as string });
  });

  it('a document cut short inside a valid answer fails, over 1 MB and under', async () => {
    const bytes = Buffer.alloc(INLINE_LIMIT + 1, 7);
    const hub = gitHub({ 'documents/lab.pdf': bytes });
    const cut = (sha: string) => reply(200, { sha, size: bytes.length, content: bytes.subarray(0, 750_000).toString('base64'), encoding: 'base64' });
    hub.onBlob = cut;
    await expect(adapter().readDocument('documents/lab.pdf')).rejects.toMatchObject({ name: 'StorageError', outcome: 'no-answer' });
    vi.stubGlobal('fetch', vi.fn(async () => cut(shaOf(bytes))));
    await expect(adapter().readDocument('documents/lab.pdf')).rejects.toMatchObject({ name: 'StorageError', outcome: 'no-answer' });
  });

  it('over 100 MB, refused at the contents address: the read fails with GitHub\'s status, and no blob is asked for', async () => {
    const hub = gitHub();
    vi.stubGlobal('fetch', vi.fn(async (url: string) => { hub.calls.push(url); return reply(403, { message: 'too large' }); }));
    await expect(adapter().read(RECORD)).rejects.toMatchObject({ name: 'StorageError', status: 403, message: expect.stringMatching(/^GitHub read failed \(403\)/) as string });
    expect(hub.calls).toEqual([`${REPO}/contents/${RECORD}`]);
  });
});

describe('US-09 AC13c: a file of 1 MB or less makes the same single request', () => {
  it.each([
    ['a small record', JSON.stringify({ hello: 'synthetic' }), { hello: 'synthetic' }],
    ['an empty file, which reads as no record', '', null],
  ])('%s', async (_name, text, body) => {
    const hub = gitHub({ [RECORD]: text });
    await expect(adapter().read(RECORD)).resolves.toEqual({ body, version: hub.sha(RECORD) });
    expect(hub.calls).toEqual([`GET /contents/${RECORD}`]);
  });

  it('no file at all', async () => {
    const hub = gitHub();
    await expect(adapter().read(RECORD)).resolves.toEqual({ body: null, version: null });
    expect(hub.calls).toEqual([`GET /contents/${RECORD}`]);
  });

  it('a small document reads in one request, and an empty one still fails', async () => {
    const hub = gitHub({ 'documents/a.pdf': 'synthetic', 'documents/empty.pdf': '' });
    expect(await (await adapter().readDocument('documents/a.pdf')).text()).toBe('synthetic');
    await expect(adapter().readDocument('documents/empty.pdf')).rejects.toThrow('GitHub document read failed: the file is empty or did not arrive whole.');
    expect(hub.calls).toHaveLength(2);
  });
});
