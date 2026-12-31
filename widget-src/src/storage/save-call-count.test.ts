/** @vitest-environment jsdom */
/**
 * US-10 AC4: the calls one ordinary save makes in each cloud, through the page's own store and adapters.
 * Each call is time a person waits, and the largest is the whole record. A save that makes a new call, or
 * moves the whole record once more, fails here and the message names the call. A save that no longer reads
 * the record back after its upload fails too. Any other save that makes fewer passes, and prints the line
 * to lower by hand.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import type { StorageAdapter, StorageBackendId } from '@roadmap/health-core/adapter';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import { GoogleDriveAdapter } from './drive';
import { DropboxAdapter } from './dropbox';
import { GitHubAdapter } from './github';
import { RoadmapStore } from './roadmap-store';
import { BACKEND_KEY } from './web-record-host';
import { WebDavAdapter } from './webdav';

type Calls = Record<string, number>;
type Cloud = Exclude<StorageBackendId, 'file' | 'memory' | 'local'>;

const DOWN = 'downloads the whole record';
const UP = 'uploads the whole record';
/** One save after the first. Raise a number only for a call the save cannot do without. */
const CALLS: Record<Cloud, Calls> = {
  'google-drive': { 'searches by name': 3, 'reads the file\'s details': 3, [DOWN]: 3, [UP]: 1 },
  dropbox: { [DOWN]: 2, [UP]: 1 },
  github: { [DOWN]: 2, [UP]: 1 },
  'self-host': { [DOWN]: 2, [UP]: 1 },
};
/** Downloads that must follow the upload. The save loop reads the record back in every cloud (`verifyAfterWrite`
 *  in sync-manager.ts); Drive's adapter first reads back the copy it wrote (`verify` in drive-rest-record.ts). */
const CHECKS: Record<Cloud, number> = { 'google-drive': 2, dropbox: 1, github: 1, 'self-host': 1 };
const checksIn = (did: string[]) => did.slice(did.lastIndexOf(UP) + 1).filter((call) => call === DOWN).length;

const later = () => Date.now() + 3_600_000;
const keep = (key: string, value: object) => localStorage.setItem(key, JSON.stringify(value));
const OPEN: Record<Cloud, () => StorageAdapter> = {
  'google-drive': () => {
    keep('health_roadmap_gdrive', { folderId: 'folder', folderName: 'Health Plan by Dr Brad', fileIds: { 'health-roadmap.json': 'record' } });
    keep('health_roadmap_gdrive_tokens', { accessToken: 'synthetic', expiresAt: later() });
    return new GoogleDriveAdapter({ clientId: 'synthetic', scope: 's', redirectUri: 'https://example.test/', exchangeUrl: 'https://example.test/exchange' });
  },
  dropbox: () => {
    keep('health_roadmap_dropbox_tokens', { accessToken: 'synthetic', refreshToken: 'synthetic', expiresAt: later() });
    return new DropboxAdapter({ clientId: 'synthetic', redirectUri: 'https://example.test/' });
  },
  github: () => new GitHubAdapter({ token: 'synthetic', owner: 'synthetic', repo: 'record' }),
  'self-host': () => new WebDavAdapter({ url: 'https://dav.invalid/health', username: 'synthetic', password: 'synthetic' }),
};

/** All four clouds in one: a record, its version, and what each call did. A call it does not know is named by its address. */
class FakeCloud {
  text = JSON.stringify(createEmptyFile({ deviceId: 'other', now: '2026-12-01T10:00:00.000Z' }));
  version = 1;
  did: string[] = [];

  fetch = async (input: string | URL, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input));
    const method = init.method ?? 'GET';
    const body = init.body == null ? '' : await new Response(init.body).text();
    const github = url.host === 'api.github.com';
    const tag = `v${this.version}`;
    if (/\/health-roadmap\.json$|\/files\/record$|\/files\/(download|upload)$/.test(url.pathname)) {
      if (method === 'PUT' || method === 'PATCH' || url.pathname.endsWith('/upload')) {
        this.did.push(UP);
        this.text = github ? atob((JSON.parse(body) as { content: string }).content) : body;
        const next = `v${++this.version}`;
        return Response.json({ id: 'record', version: next, rev: next, content: { sha: next } }, { headers: { etag: next } });
      }
      if (url.searchParams.has('fields')) {
        this.did.push('reads the file\'s details');
        return Response.json({ id: 'record', name: 'health-roadmap.json', version: tag, trashed: false, parents: ['folder'] });
      }
      if (method !== 'HEAD') {
        this.did.push(DOWN);
        return github ? Response.json({ sha: tag, encoding: 'base64', content: btoa(this.text) })
          : new Response(this.text, { headers: { etag: tag, 'dropbox-api-result': JSON.stringify({ rev: tag }) } });
      }
    }
    if (url.searchParams.has('q')) {
      this.did.push('searches by name');
      return Response.json({ files: url.searchParams.get('q')!.includes('health-roadmap.json') ? [{ id: 'record' }] : [] });
    }
    this.did.push(`${method} ${url.host}${url.pathname}`);
    return Response.json({ private: true }); // what GitHub says of the repository before a page's first save
  };
}

/** The lines for calls above the list (`more`) and below it (`fewer`). */
function compare(listed: Calls, did: string[]): { more: string[]; fewer: string[] } {
  const made: Calls = {};
  for (const call of did) made[call] = (made[call] ?? 0) + 1;
  const line = (call: string) => `${call}: ${made[call] ?? 0}, listed ${listed[call] ?? 0}`;
  const calls = [...new Set([...Object.keys(listed), ...did])];
  return { more: calls.filter((c) => (made[c] ?? 0) > (listed[c] ?? 0)).map(line), fewer: calls.filter((c) => (made[c] ?? 0) < (listed[c] ?? 0)).map(line) };
}

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('US-10 AC4: the calls one save makes', () => {
  it.each(Object.keys(CALLS) as Cloud[])('%s', async (name) => {
    vi.stubGlobal('Blob', NodeBlob); // Node's Response cannot read jsdom's Blob
    const cloud = new FakeCloud();
    vi.stubGlobal('fetch', cloud.fetch);
    localStorage.setItem(BACKEND_KEY, name);
    const store = await RoadmapStore.create(OPEN[name]());
    let failed: unknown = 'no error';
    const save = async (weight: number, day: string): Promise<string[]> => {
      cloud.did = [];
      const added = store.addMeasurement('weight', weight, day, store.eraseIdentity);
      if (added.status !== 'inserted') throw new Error(`the weight was not added: ${added.status}`);
      await store.flush().catch((error: unknown) => { failed = error; }); // told below, after the calls
      await new Promise((done) => { setTimeout(done, 20); }); // a call the save does not wait for counts too, if it starts by then
      return cloud.did;
    };
    await save(80, '2026-12-01'); // a page's first save may also check the place it saves to
    const did = await save(81, '2026-12-02');

    const { more, fewer } = compare(CALLS[name], did);
    const listed = Object.values(CALLS[name]).reduce((sum, n) => sum + n, 0);
    expect(more, `One save to ${name} now makes ${did.length} calls, ${listed} listed. More than listed:\n  ${more.join('\n  ')}\nIn order: ${did.join(', ')}.\n`
      + 'Each one is time a person waits. If the save cannot do without it, set its number in CALLS (a new call needs a new line) and say why in the PR.').toEqual([]);
    expect(cloud.text, `the save did not reach ${name}: ${String(failed)}\nIf it now uses an address FakeCloud does not know, give FakeCloud its answer.`).toContain('"value":81');
    expect(checksIn(did), `One save to ${name} lost a check after writing: "${DOWN}" ran ${checksIn(did)} times after the upload, ${CHECKS[name]} needed.\nIn order: ${did.join(', ')}.\n`
      + 'Without it a save another device replaced can be reported as stored. If the save now checks another way, change CHECKS and say why in the PR.').toBeGreaterThanOrEqual(CHECKS[name]);
    if (fewer.length) console.log(`One save to ${name} makes fewer calls than listed. Lower the list in save-call-count.test.ts:\n  ${fewer.join('\n  ')}`);
  });

  it('names a new call and one more download, and passes a save that makes fewer', () => {
    const listed = { [DOWN]: 2, [UP]: 1 };
    expect(compare(listed, [DOWN, UP, DOWN])).toEqual({ more: [], fewer: [] });
    expect(compare(listed, [DOWN, UP, DOWN, DOWN, 'GET example.test/new']).more).toEqual([`${DOWN}: 3, listed 2`, 'GET example.test/new: 1, listed 0']);
    expect(compare(listed, [DOWN, UP])).toEqual({ more: [], fewer: [`${DOWN}: 1, listed 2`] });
    expect([[DOWN, UP, DOWN], [UP, DOWN], [DOWN, DOWN, UP]].map(checksIn)).toEqual([1, 1, 0]); // only a download after the upload is a check
  });
});
