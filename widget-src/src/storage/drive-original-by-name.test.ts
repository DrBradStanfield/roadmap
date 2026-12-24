/** @vitest-environment jsdom */
/** US-10 AC4e: which file "View original file" opens on Google Drive. Real adapter, store and page call; Drive is a fake. */
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DRIVE_FOLDER_MIME } from '@roadmap/health-core/drive-rest';
import { initRoadmapStore, readDocumentFile } from '../lib/roadmap-data';
import { GoogleDriveAdapter } from './drive';

const NAME = "2026-01-01 L'été \\ bilan 日本.pdf";
const REF = `Lab results/${NAME}`;
const hex = (text: string) => createHash('sha256').update(text).digest('hex');
const HASH = `sha256-${hex('right')}`;
type Item = { text?: string; in?: string; name?: string; trashed?: boolean; account?: string; checksum?: string | null };
type Answer = (url: URL) => Response | undefined;

let items: Record<string, Item>, calls: string[], answer: Answer;
const inTrash = (item?: Item): boolean => !!item && (!!item.trashed || inTrash(items[item.in ?? '']));
async function drive(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input));
  const account = new Headers(init.headers).get('Authorization')!.slice('Bearer '.length);
  const id = url.pathname.split('/files/')[1];
  const q = url.searchParams.get('q') ?? '';
  const parent = /'([^']+)' in parents/.exec(q)?.[1];
  calls.push(`${init.method ?? 'GET'} ${id ?? (parent ? `search in ${parent}` : 'search')}`);
  const special = answer(url); if (special) return special;
  if (id) return new Response(items[id].text);
  if (parent && !items[parent]) return new Response('File not found', { status: 404 });
  const name = /name='((?:\\.|[^'\\])*)'/.exec(q)![1].replace(/\\(.)/g, '$1');
  const found = Object.entries(items).filter(([, i]) => (i.name ?? NAME) === name && (i.account ?? 'test-token-good') === account
    && (!parent || i.in === parent) && !(q.includes('trashed=false') && inTrash(i)) && (i.text === undefined) === q.includes(DRIVE_FOLDER_MIME));
  return Response.json({ files: found.slice(0, Number(url.searchParams.get('pageSize'))).map(([fileId, i]) => ({
    id: fileId, ...(url.searchParams.get('fields')!.includes('sha256Checksum') && i.checksum !== null ? { sha256Checksum: i.checksum ?? hex(i.text ?? '') } : {}) })) });
}
const adapter = () => new GoogleDriveAdapter({ clientId: 'synthetic', scope: 's', redirectUri: 'https://example.test/', exchangeUrl: 'https://example.test/x' });
const open = (hash: string | null = HASH) => adapter()
  .readDocument(REF, undefined, hash).then((blob) => blob.text(), (e: { reason?: string; status?: number; outcome?: string }) => e.reason ?? `${e.status} ${e.outcome}`);

beforeEach(() => {
  vi.stubGlobal('fetch', drive);
  calls = [];
  answer = () => undefined;
  items = { app: { name: 'app' }, labs: { name: 'Lab results', in: 'app' }, app2: { name: 'app' }, labs2: { name: 'Lab results', in: 'app2' } };
  localStorage.setItem('health_roadmap_gdrive', JSON.stringify({ folderId: 'app', folderName: 'Health Plan by Dr Brad', subfolders: { 'Lab results': 'labs' } }));
  localStorage.setItem('health_roadmap_gdrive_tokens', JSON.stringify({ accessToken: 'test-token-good', expiresAt: Date.now() + 3_600_000 }));
});
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
const right: Item = { text: 'right', in: 'labs2' };
const other: Item = { text: 'other report', in: 'labs' };
const trashed = { app: { name: 'app', trashed: true } };
const HIT = ['GET search', 'GET a'], MISS = ['GET search', 'GET search in labs'];
it.each<[string, Record<string, Item | undefined>, string, string[], (string | null)?]>([
  ['the remembered folder is in the trash and another tab filed in a new one', { ...trashed, a: right }, 'right', HIT],
  ['the remembered app folder is deleted for good and no subfolder is remembered', { app: undefined, labs: undefined, a: right }, 'right', HIT],
  ['a restore left the original in the old folder', { a: { ...right, in: 'labs' }, labs2: undefined }, 'right', HIT],
  ['it is in the remembered folder', { a: { ...right, in: 'labs' } }, 'right', HIT],
  ['two folders hold the name, another report in the remembered one', { b: other, a: right }, 'right', HIT],
  ['one folder holds two files of the name', { b: other, a: { ...right, in: 'labs' } }, 'right', HIT],
  ['two folders hold the same bytes', { a: right, b: { ...right, in: 'labs' } }, 'right', HIT],
  ['neither of two files matches', { a: other, b: { ...other, in: 'labs2' } }, 'not-found', MISS],
  ['the only file of the name was changed in Drive', { a: { text: 'right, marked up', in: 'labs' } }, 'right, marked up', [...MISS, 'GET a']],
  ['the only file of the name is elsewhere with other bytes', { a: { ...other, in: 'labs2' } }, 'not-found', MISS],
  ['the original was changed and another folder holds the name', { a: { text: 'right, marked up', in: 'labs' }, b: { ...right, checksum: null } }, 'not-found', MISS],
  ['the only copy is in the trash', { a: { ...right, trashed: true } }, 'not-found', MISS],
  ['the only copy is in a trashed folder', { ...trashed, a: { ...right, in: 'labs' } }, 'not-found', MISS],
  ['the file belongs to another account', { a: { ...right, account: 'other' } }, 'not-found', MISS],
  ['a file elsewhere has no checksum (a shortcut or a Google file)', { a: { ...right, checksum: null } }, 'not-found', MISS],
  ['the file in the remembered folder has no checksum', { a: { ...right, in: 'labs', checksum: null } }, 'right', [...MISS, 'GET a']],
  ['its checksum is not in hex', { a: { ...right, in: 'labs', checksum: 'cmlnaHQ=' } }, 'right', [...MISS, 'GET a']],
  ['its checksum is in capitals', { a: { ...right, checksum: hex('right').toUpperCase() } }, 'right', HIT],
  ['no stored hash, in the remembered folder', { a: { ...right, in: 'labs' } }, 'right', ['GET search in labs', 'GET a'], null],
  ['no stored hash, in another folder', { a: right }, 'not-found', ['GET search in labs'], null],
])('US-10 AC4e: %s', async (_case, files, opens, asked, hash) => {
  for (const [id, item] of Object.entries(files)) if (item) items[id] = item; else delete items[id];
  if (!items.labs) localStorage.setItem('health_roadmap_gdrive', JSON.stringify({ folderId: 'app', folderName: 'Health Plan by Dr Brad' }));
  const before = JSON.stringify(localStorage);
  expect(await open(hash)).toBe(opens);
  expect(calls).toEqual(asked);
  expect(JSON.stringify(localStorage)).toBe(before);
});

const page = (body: object) => (url: URL) => (url.searchParams.has('q') && !url.searchParams.get('q')!.includes('in parents') ? Response.json(body) : undefined);
it.each<[string, Answer, string]>([
  ['Drive cannot be reached', () => { throw new TypeError('offline'); }, 'undefined no-answer'],
  ['Drive answers 503', () => new Response('', { status: 503 }), '503 no-answer'],
  ['the answer cannot be read', page({}), 'undefined no-answer'],
  ['Drive says the search is incomplete', page({ files: [], incompleteSearch: true }), 'undefined no-answer'],
  ['Drive repeats a page', page({ files: [], nextPageToken: 'p&2' }), 'undefined no-answer'],
  ['the match is on the second page', (url) => page(url.searchParams.get('pageToken') === 'p&2' ? { files: [{ id: 'a', sha256Checksum: hex('right') }] } : { files: [], nextPageToken: 'p&2' })(url), 'right'],
])('US-10 AC4e: when %s, a search that did not finish is not "not found"', async (_case, reply, result) => {
  items.a = right;
  answer = reply;
  expect(await open()).toBe(result);
});

it('US-10 AC4e: the page call hands the row\'s hash to Drive', async () => {
  items.a = right;
  await initRoadmapStore(adapter());
  expect(await (await readDocumentFile(REF, HASH))?.text()).toBe('right');
});
