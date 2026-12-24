// @vitest-environment jsdom
/**
 * US-14 AC6c: two different reports with one type, date and title, saved from two copies of a record that have not
 * synced, keep two originals on each storage. The real adapters run over a pretend provider; bytes are synthetic.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import { createHash } from 'node:crypto';
import { committedFile, labArchivePayload, saveDocuments } from '@roadmap/health-core/document-save';
import { mergeFiles } from '@roadmap/health-core/merge';
import { createEmptyFile, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { DropboxAdapter } from '@roadmap/health-core/dropbox-rest';
import { DriveAdapter } from '@roadmap/health-core/drive-rest';
import { GitHubAdapter } from './github';
import { LocalStorageAdapter } from './local-storage-adapter';
import { WebDavAdapter } from './webdav';

const PageBlob = Blob; // jsdom's FileReader reads only its own
const NOW = '2026-03-02T08:00:00.000Z';
const hashOf = (text: string) => `sha256-${createHash('sha256').update(text).digest('hex')}`;
/** Every stored original in order: Drive may hold one name twice, the rest replace by name. */
let files: Array<{ name: string; text: string }>;
let loseAnswer: boolean;

const put = (name: string, text: string, replace = true) => {
  if (replace) files = files.filter((f) => f.name !== name);
  files.push({ name, text });
  if (loseAnswer) throw new TypeError('synthetic lost answer');
};
const held = (name: string) => files.find((f) => f.name === name);

async function provider(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input));
  const method = init.method ?? 'GET';
  const body = init.body ? await new Response(init.body).text() : '';
  if (url.protocol === 'data:') return new Response(atob(url.href.split(',')[1]));
  if (url.hostname === 'content.dropboxapi.com') {
    const { path } = JSON.parse(new Headers(init.headers).get('Dropbox-API-Arg')!) as { path: string };
    if (url.pathname.endsWith('/download')) return new Response(held(path)!.text);
    put(path, body);
    return Response.json({ rev: '1' });
  }
  if (url.hostname === 'api.github.com') {
    if (!url.pathname.includes('/contents/')) return Response.json({ private: true });
    const old = held(url.pathname);
    if (method === 'GET') return Response.json({ content: btoa(old!.text), sha: 'old' });
    const sent = JSON.parse(body) as { content: string; sha?: string };
    if (old && sent.sha !== 'old') return new Response('sha required', { status: 422 });
    put(url.pathname, atob(sent.content));
    return Response.json({ content: { sha: 'old' } });
  }
  if (url.hostname === 'www.googleapis.com') {
    if (method === 'POST') {
      const [, meta, content] = body.split('\r\n\r\n');
      put((JSON.parse(meta.split('\r\n--')[0]) as { name: string }).name, content.split('\r\n--')[0], false);
      return Response.json({ id: 'new', trashed: false });
    }
    if (url.searchParams.get('alt')) return new Response(files[Number(url.pathname.split('/').pop())].text);
    const q = url.searchParams.get('q')!;
    if (q.includes('mimeType=')) return Response.json({ files: [{ id: 'folder', name: 'folder' }] });
    return Response.json({ files: files.flatMap((f, i) => (q.includes(`name='${f.name}'`) ? [{ id: String(i) }] : [])).slice(0, 1) });
  }
  if (method === 'GET') return new Response(held(url.pathname)!.text);
  put(url.pathname, body);
  return new Response('', { status: 201 });
}

const STORES = {
  drive: () => new DriveAdapter('test-token-good', { documents: 'write' }),
  dropbox: () => new DropboxAdapter('test-token-good', { documents: 'write' }),
  github: () => new GitHubAdapter({ token: 'test-token-good', owner: 'synthetic', repo: 'record' }),
  webdav: () => new WebDavAdapter({ url: 'https://dav.example.test/files/', username: 'synthetic', password: 'synthetic' }),
  browser: () => new LocalStorageAdapter(),
};
type Kind = keyof typeof STORES;

async function save(kind: Kind, record: RoadmapFile, text: string) {
  const store = STORES[kind]();
  const plan = await saveDocuments(record, [labArchivePayload('report.pdf', '2026-03-01', new (kind === 'browser' ? PageBlob : Blob)([text], { type: 'application/pdf' }))], {
    hash: async () => hashOf(text), write: (ref, bytes) => store.writeDocument(ref, bytes),
    stopped: () => false, mimeType: () => 'application/pdf', now: () => NOW,
  });
  return { unstored: plan.unstored, record: committedFile(record, plan) };
}
const copyOn = (deviceId: string) => createEmptyFile({ deviceId, now: NOW });
const count = (kind: Kind) => (kind === 'browser' ? Object.keys(localStorage).filter((k) => k.includes('Lab results/')).length : files.length);

beforeEach(() => {
  files = [];
  loseAnswer = false;
  localStorage.clear();
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('fetch', provider);
});
afterEach(() => vi.unstubAllGlobals());

it.each(Object.keys(STORES) as Kind[])('%s: two unsynced copies save different reports of one day, and each row opens its own', async (kind) => {
  const phone = await save(kind, copyOn('phone'), 'report A');
  const laptop = await save(kind, copyOn('laptop'), 'report B');
  const merged = mergeFiles(phone.record, laptop.record, { deviceId: 'phone', now: NOW });
  expect(merged.documents).toHaveLength(2);
  expect(count(kind)).toBe(2);
  for (const row of merged.documents) expect(hashOf(await (await STORES[kind]().readDocument(row.fileRef)).text())).toBe(row.contentHash);
});

// Drive creates by id, so it holds a second copy of the same bytes under the same name (US-09 AC53).
it.each([['dropbox', 1], ['github', 1], ['webdav', 1], ['browser', 1], ['drive', 2]] as Array<[Kind, number]>)(
  '%s: one report saved from two unsynced copies is %i file(s) under one name', async (kind, stored) => {
    const [a, b] = [await save(kind, copyOn('phone'), 'report A'), await save(kind, copyOn('laptop'), 'report A')];
    expect(b.record.documents[0].fileRef).toBe(a.record.documents[0].fileRef);
    expect(count(kind)).toBe(stored);
  });

it.each([['dropbox', 1], ['github', 1], ['webdav', 1], ['drive', 2]] as Array<[Kind, number]>)(
  '%s: a save whose answer was lost, saved again, is stored as %i file(s) and opens', async (kind, stored) => {
    loseAnswer = true;
    const lost = await save(kind, copyOn('phone'), 'report A');
    expect(lost.unstored).toBe(1);
    loseAnswer = false;
    const again = await save(kind, lost.record, 'report A');
    const row = again.record.documents.find((d) => !d.deleted)!;
    expect(again.unstored).toBe(0);
    expect(count(kind)).toBe(stored);
    expect(await (await STORES[kind]().readDocument(row.fileRef)).text()).toBe('report A');
  });

it('an original stored under a name with no mark still opens, and a new report never lands on it', async () => {
  const old = 'Lab results/2026-03-01 Blood test results.pdf';
  await STORES.dropbox().writeDocument(old, new Blob(['report A']));
  await save('dropbox', copyOn('laptop'), 'report B');
  expect(await (await STORES.dropbox().readDocument(old)).text()).toBe('report A');
});
