/**
 * US-09 AC13j: the WebDAV adapter's file read asks the server before it uses
 * an answer the browser stored (`cache: 'no-cache'`), as the GitHub read does
 * (AC13i). A WebDAV server that sends `Last-Modified` and no `Cache-Control`
 * lets a browser reuse a GET answer for a while without asking. A save that
 * read the old ETag was refused (412), read again, and could get the same
 * stored answer.
 *
 * The fetch here is a model, not a browser, the same model as
 * github-read-fresh.test.ts. It keeps a GET answer by URL. A later GET with no
 * cache mode gets the kept answer and the server is not asked. A GET with
 * `no-cache` asks the server: an unchanged ETag counts as a 304 and the kept
 * answer is handed back, a changed ETag is a full answer. `no-store` and
 * `reload` are a full answer each time. A PUT the server accepts drops the
 * kept answer. Synthetic values; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictError, ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { recordSync } from '@roadmap/health-core/roadmap-doc';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import { WebDavAdapter } from './webdav';

const NOW = '2026-11-17T00:00:00.000Z';
const CONFIG = { url: 'https://dav.example.test/health/', username: 'synthetic', password: 'synthetic-pass' };
const reply = (status: number, body: string | null, etag: string) => new Response(body, { status, headers: { ETag: etag, 'Last-Modified': 'Tue, 17 Nov 2026 00:00:00 GMT' } });

/** A WebDAV server holding one record, behind the cache model described above. */
function server() {
  const remote = { etag: '"e1"', body: JSON.stringify(createEmptyFile({ deviceId: 'device-b', now: NOW })), full: 0, notModified: 0, puts: [] as number[] };
  const kept = new Map<string, { etag: string; body: string }>();
  const fetchModel = vi.fn(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (method === 'PUT') {
      const ifMatch = new Headers(init?.headers).get('If-Match');
      const status = ifMatch && ifMatch !== remote.etag ? 412 : 201;
      remote.puts.push(status);
      if (status === 412) return new Response('precondition failed', { status });
      Object.assign(remote, { etag: `"e${remote.puts.length}-saved"`, body: String(init?.body) });
      kept.delete(url);
      return reply(201, null, remote.etag);
    }
    if (method !== 'GET') return reply(200, null, remote.etag);
    const mode = init?.cache ?? 'default';
    const stored = kept.get(url);
    if (stored && (mode === 'default' || mode === 'force-cache')) return reply(200, stored.body, stored.etag);
    if (stored && mode === 'no-cache' && stored.etag === remote.etag) {
      remote.notModified += 1;
      return reply(200, stored.body, stored.etag);
    }
    remote.full += 1;
    if (mode !== 'no-store') kept.set(url, { etag: remote.etag, body: remote.body });
    return reply(200, remote.body, remote.etag);
  });
  /** Another device saves: the file on the server gets a new ETag. */
  const otherDeviceSaves = () => Object.assign(remote, { etag: '"e9"', body: JSON.stringify(createEmptyFile({ deviceId: 'device-c', now: NOW })) });
  return { remote, fetchModel, otherDeviceSaves };
}

beforeEach(() => {
  const local = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k) });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('US-09 AC13j: a WebDAV read asks the server before it uses a stored answer', () => {
  it('a second read sees the ETag and record another device saved in between', async () => {
    const { remote, fetchModel, otherDeviceSaves } = server();
    vi.stubGlobal('fetch', fetchModel);
    const adapter = new WebDavAdapter(CONFIG);
    expect((await adapter.read(ROADMAP_FILE_NAME)).version).toBe('"e1"');
    otherDeviceSaves();
    const second = await adapter.read(ROADMAP_FILE_NAME);
    expect(second.version).toBe('"e9"');
    expect((second.body as { meta: { lastDeviceId: string } }).meta.lastDeviceId).toBe('device-c');
    expect(remote.full).toBe(2);
  });

  it('a second read with nothing changed is answered 304 in the model and gives the stored record', async () => {
    const { remote, fetchModel } = server();
    vi.stubGlobal('fetch', fetchModel);
    const adapter = new WebDavAdapter(CONFIG);
    const first = await adapter.read(ROADMAP_FILE_NAME);
    const second = await adapter.read(ROADMAP_FILE_NAME);
    expect(second).toEqual(first);
    expect(second.version).toBe('"e1"');
    expect({ full: remote.full, notModified: remote.notModified }).toEqual({ full: 1, notModified: 1 });
  });

  it('a save refused for an old ETag, read again, then lands', async () => {
    const { remote, fetchModel, otherDeviceSaves } = server();
    vi.stubGlobal('fetch', fetchModel);
    const adapter = new WebDavAdapter(CONFIG);
    const old = await adapter.read(ROADMAP_FILE_NAME);
    otherDeviceSaves();
    await expect(adapter.write(ROADMAP_FILE_NAME, { n: 3 }, old.version)).rejects.toBeInstanceOf(ConflictError);
    const reread = await adapter.read(ROADMAP_FILE_NAME);
    expect(reread.version).toBe('"e9"');
    await expect(adapter.write(ROADMAP_FILE_NAME, { n: 3 }, reread.version)).resolves.toEqual({ version: '"e2-saved"' });
    expect(remote.puts).toEqual([412, 201]);
  });

  it('a save after another device saved reads the new ETag and lands first time', async () => {
    const { remote, fetchModel, otherDeviceSaves } = server();
    vi.stubGlobal('fetch', fetchModel);
    const sync = recordSync(new WebDavAdapter(CONFIG), 'device-a', NOW);
    const loaded = await sync.load();
    otherDeviceSaves();
    const saved = await sync.save(loaded);
    expect(saved.attempts).toBe(0);
    expect(remote.puts).toEqual([201]);
    expect(remote.etag).toBe('"e1-saved"');
  });

  it('the read keeps its sign-in header, and the write and document read send no cache option', async () => {
    const { fetchModel } = server();
    vi.stubGlobal('fetch', fetchModel);
    const adapter = new WebDavAdapter(CONFIG);
    const { version } = await adapter.read(ROADMAP_FILE_NAME);
    await adapter.write(ROADMAP_FILE_NAME, { synthetic: true }, version);
    await adapter.readDocument('documents/synthetic.pdf');
    const inits = fetchModel.mock.calls.map(([, init]) => ({ method: init?.method ?? 'GET', cache: init?.cache }));
    expect(inits).toEqual([{ method: 'GET', cache: 'no-cache' }, { method: 'PUT', cache: undefined }, { method: 'GET', cache: undefined }]);
    const readHeaders = new Headers(fetchModel.mock.calls[0][1]?.headers);
    expect(readHeaders.get('Authorization')).toBe(`Basic ${btoa('synthetic:synthetic-pass')}`);
  });
});
