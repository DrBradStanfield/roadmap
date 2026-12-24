/** @vitest-environment jsdom */
/**
 * US-10 AC4d: the browser checks its cached Drive folder before it creates the
 * record or uploads an original. Real adapter and SyncManager; Drive is a fake
 * that reports `trashed` for a file or folder inside a trashed folder too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import { DRIVE_FOLDER_MIME, DRIVE_FOLDER_NAME, DRIVE_LEGACY_FOLDER_NAME } from '@roadmap/health-core/drive-rest';
import { recordSync } from '@roadmap/health-core/roadmap-doc';
import { createEmptyFile, createMeasurement } from '@roadmap/health-core/roadmap-file';
import { GoogleDriveAdapter } from './drive';

const NOW = '2026-12-01T00:00:00.000Z';
const RECORD = 'health-roadmap.json';
interface Item { id: string; name: string; parent?: string; trashed?: boolean; folder?: boolean; content: string; version: number }

let items: Item[];
let calls: string[];
/** Runs once, just before the next file upload lands. */
let beforeUpload: (() => void) | null;
let lookupStatus: number | null;
/** Runs once, while a folder lookup is under way. */
let duringLookup: (() => Promise<void>) | null;

const item = (id: string) => items.find((i) => i.id === id);
const inTrash = (i?: Item): boolean => !!i && (!!i.trashed || inTrash(item(i.parent ?? '')));
const live = (name: string) => items.filter((i) => i.name === name && !inTrash(i));
const add = (i: Omit<Item, 'id' | 'content' | 'version'> & Partial<Item>) => {
  const made = { id: `made-${items.length}`, content: '', version: 1, ...i };
  items.push(made);
  return Response.json({ id: made.id, version: '1', trashed: inTrash(made) });
};

async function drive(input: string | URL, init: RequestInit = {}): Promise<Response> {
  const url = new URL(String(input));
  const method = init.method ?? 'GET';
  const id = url.pathname.split('/files/')[1];
  const found = id ? item(id) : undefined;
  calls.push(`${method} ${url.pathname.startsWith('/upload/') ? 'upload' : id ? (found?.folder ? 'folder' : 'file') : 'search'}`);
  if (id && !found) return new Response('gone', { status: 404 });
  if (method === 'POST' && url.pathname.startsWith('/upload/')) {
    beforeUpload?.();
    beforeUpload = null;
    const [, meta, content] = (await new Response(init.body).text()).split('\r\n\r\n');
    const { name, parents } = JSON.parse(meta.split('\r\n--')[0]) as { name: string; parents: string[] };
    const answer = await add({ name, parent: parents[0], content: content.split('\r\n--')[0] }).json() as { trashed?: boolean };
    if (!url.searchParams.get('fields')!.split(',').includes('trashed')) delete answer.trashed;
    return Response.json(answer);
  }
  if (method === 'POST') {
    const { name, parents } = JSON.parse(String(init.body)) as { name: string; parents?: string[] };
    return add({ name, parent: parents?.[0], folder: true });
  }
  if (method === 'PATCH') {
    found!.content = String(init.body);
    return Response.json({ id, version: String(++found!.version) });
  }
  if (found) {
    if (found.folder) { const run = duringLookup; duringLookup = null; await run?.(); }
    if (found.folder && lookupStatus) return new Response('unavailable', { status: lookupStatus });
    if (url.searchParams.get('alt')) return new Response(found.content);
    return Response.json({ id, name: found.name, version: String(found.version), createdTime: NOW, trashed: inTrash(found) });
  }
  const q = url.searchParams.get('q')!;
  const parent = /'([^']+)' in parents/.exec(q)?.[1];
  return Response.json({ files: items.filter((i) => q.includes(`name='${i.name}'`) && !inTrash(i) && !!i.folder === q.includes(DRIVE_FOLDER_MIME) && (!parent || i.parent === parent))
    .map((i) => ({ id: i.id, name: i.name, createdTime: NOW })) });
}

function open() {
  const adapter = new GoogleDriveAdapter({ clientId: 'synthetic', scope: 's', redirectUri: 'https://example.test/', exchangeUrl: 'https://example.test/exchange' });
  const sync = recordSync(adapter, 'dev', NOW);
  const file = createEmptyFile({ deviceId: 'dev', now: NOW });
  file.measurements.push(createMeasurement({ id: 'm1', metricType: 'weight', value: 70, recordedAt: NOW, createdAt: NOW }));
  return { adapter, save: () => sync.save(file), upload: (ref: string) => adapter.writeDocument(ref, new Blob([ref])) };
}
const stored = () => JSON.parse(localStorage.getItem('health_roadmap_gdrive')!) as { folderId: string; subfolders?: Record<string, string> };
const trash = (id: string) => { item(id)!.trashed = true; };
const remove = (id: string) => { items = items.filter((i) => i.id !== id && i.parent !== id); };

beforeEach(() => {
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('fetch', drive);
  items = [];
  calls = [];
  beforeUpload = lookupStatus = duringLookup = null;
  add({ id: 'app', name: DRIVE_FOLDER_NAME, folder: true });
  add({ id: 'labs', name: 'Lab results', parent: 'app', folder: true });
  localStorage.setItem('health_roadmap_gdrive', JSON.stringify({ folderId: 'app', folderName: DRIVE_FOLDER_NAME, subfolders: { 'Lab results': 'labs' } }));
  localStorage.setItem('health_roadmap_gdrive_tokens', JSON.stringify({ accessToken: 'test-token-good', expiresAt: Date.now() + 3_600_000 }));
});
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe('US-10 AC4d: the record and originals are created in a live Drive folder', () => {
  it.each([
    ['trashed before the session', trash, false], ['deleted for good before the session', remove, false],
    ['trashed during the session', trash, true], ['deleted for good during the session', remove, true],
  ])('app folder %s: every save lands in one live record and the original reads back', async (_when, lose, midSession) => {
    const { adapter, save, upload } = open();
    if (midSession) { await save(); await upload('Lab results/first.pdf'); }
    lose('app');
    for (let n = 0; n < 3; n++) await save();
    await upload('Lab results/a.pdf');
    await upload('b.pdf');
    expect(live(RECORD)).toHaveLength(1);
    expect(live(RECORD)[0].content).toContain('m1');
    expect(items.filter((i) => i.name === RECORD && inTrash(i))).toHaveLength(midSession && lose === trash ? 1 : 0);
    expect(live(DRIVE_FOLDER_NAME)).toHaveLength(1);
    for (const ref of ['Lab results/a.pdf', 'b.pdf']) expect(await (await adapter.readDocument(ref)).text()).toBe(ref);
  });

  it.each([['before', false], ['during', true]])('only the documents subfolder trashed %s the session: a new one is made in the same app folder', async (_when, midSession) => {
    localStorage.setItem('health_roadmap_gdrive', JSON.stringify({ ...stored(), subfolders: { ...stored().subfolders, Letters: 'letters' } }));
    const { adapter, upload } = open();
    if (midSession) await upload('Lab results/first.pdf');
    trash('labs');
    await upload('Lab results/a.pdf');
    expect(await (await adapter.readDocument('Lab results/a.pdf')).text()).toBe('Lab results/a.pdf');
    expect(live('Lab results')).toMatchObject([{ parent: 'app' }]);
    expect(stored()).toMatchObject({ folderId: 'app', subfolders: { 'Lab results': live('Lab results')[0].id, Letters: 'letters' } });
  });

  it('four uploads at once into a trashed folder make one new folder and all read back', async () => {
    const { adapter, upload } = open();
    trash('app');
    const refs = ['Lab results/a.pdf', 'b.pdf', 'Lab results/c.pdf', 'd.pdf'];
    await Promise.all(refs.map(upload));
    expect([live(DRIVE_FOLDER_NAME).length, live('Lab results').length]).toEqual([1, 1]);
    for (const ref of refs) expect(await (await adapter.readDocument(ref)).text()).toBe(ref);
  });

  it.each(['Lab results/a.pdf', 'a.pdf'])('a folder trashed between the check and the upload fails the upload of %s, and the next one lands', async (ref) => {
    const { upload } = open();
    beforeUpload = () => trash('app');
    await expect(upload(ref)).rejects.toMatchObject({ outcome: 'may-have-landed' });
    await upload(ref);
    expect(live('a.pdf')).toHaveLength(1);
  });

  it('a lookup Drive answers 503 creates nothing and keeps the folder ids, and the next try lands', async () => {
    const { save, upload } = open();
    lookupStatus = 503;
    const before = stored();
    await expect(save()).rejects.toMatchObject({ status: 503 });
    await expect(upload('Lab results/a.pdf')).rejects.toMatchObject({ status: 503 });
    expect(items).toHaveLength(2);
    expect(stored()).toEqual(before);
    lookupStatus = null;
    await upload('Lab results/a.pdf');
    expect(live('a.pdf')[0].parent).toBe('labs');
  });

  it.each([
    ['two uploads queued', ['Lab results/a.pdf', 'Lab results/b.pdf'], false],
    ['a subfolder lookup answers trashed', ['Lab results/a.pdf'], true],
    ['an app folder lookup answers trashed', ['a.pdf'], true],
  ])('a disconnect while %s leaves Drive disconnected and creates nothing', async (_when, refs, inLookup) => {
    const { adapter, upload } = open();
    if (inLookup) { trash('app'); duringLookup = () => adapter.disconnect(); }
    const uploads = Promise.allSettled(refs.map(upload));
    if (!inLookup) await adapter.disconnect();
    expect((await uploads).map((u) => u.status)).toEqual(refs.map(() => 'rejected'));
    expect(adapter.isConnected()).toBe(false);
    expect([localStorage.getItem('health_roadmap_gdrive'), localStorage.getItem('health_roadmap_gdrive_tokens')]).toEqual([null, null]);
    expect(items).toHaveLength(2);
  });

  it('with live folders: one folder lookup per upload and per record create, none on a later save', async () => {
    const { save, upload } = open();
    for (const ref of ['Lab results/a.pdf', 'a.pdf']) {
      calls = [];
      await upload(ref);
      expect(calls).toEqual(['GET folder', 'POST upload']);
    }
    // No cached subfolder: the app folder is looked up, then the subfolder is found by name.
    localStorage.setItem('health_roadmap_gdrive', JSON.stringify({ ...stored(), subfolders: undefined }));
    calls = [];
    await open().upload('Lab results/b.pdf');
    expect(calls).toEqual(['GET folder', 'GET search', 'POST upload']);
    calls = [];
    await save();
    expect(calls.filter((c) => c === 'GET folder')).toHaveLength(1);
    calls = [];
    await save();
    expect(calls.filter((c) => c.endsWith('folder'))).toEqual([]);
  });
});

const FOLDER = { folderId: 'app', folderName: DRIVE_FOLDER_NAME };
const LABS = { subfolders: { 'Lab results': 'labs' } };
const EMAIL = 'a@example.test';
type Page = ReturnType<typeof open>;
type Writer = [name: string, start: object, arrange: () => void, run: (page: Page) => Promise<unknown>, last: string, stores: object];
const labs = (page: Page) => page.upload('Lab results/a.pdf');
const root = (page: Page) => page.upload('a.pdf');
/** Each write of the stored sign-in: what is stored at the start, what the page does, the last request before the write, and what an undisturbed run stores. */
const WRITERS: Writer[] = [
  ['an app folder found by name', {}, () => {}, root, 'GET search', FOLDER],
  ['a new app folder', {}, () => { items = []; }, root, 'POST search', { ...FOLDER, folderId: 'made-0' }],
  ['a renamed app folder', FOLDER, () => { trash('app'); add({ id: 'older', name: DRIVE_LEGACY_FOLDER_NAME, folder: true }); }, root, 'PATCH folder', { ...FOLDER, folderId: 'older' }],
  ['a document subfolder', FOLDER, () => {}, labs, 'GET search', { ...FOLDER, ...LABS }],
  ['a trashed app folder', { ...FOLDER, ...LABS }, () => trash('app'), root, 'GET folder', { ...FOLDER, folderId: 'made-2' }],
  ['a trashed document subfolder', { ...FOLDER, ...LABS }, () => trash('labs'), labs, 'GET folder', { ...FOLDER, subfolders: { 'Lab results': 'made-2' } }],
  ['a new record', FOLDER, () => {}, (page) => page.save(), 'POST upload', { ...FOLDER, fileIds: { [RECORD]: 'made-2' } }],
  ['a chat file that is gone', { ...FOLDER, fileIds: { 'chat-history.json': 'old', other: 'kept' } }, () => {}, (page) => page.adapter.read('chat-history.json'), 'GET file', { ...FOLDER, fileIds: { other: 'kept' } }],
  ['a refreshed account email', { ...FOLDER, accountEmail: 'old@example.test' }, () => signIn({ ...FOLDER, accountEmail: 'old@example.test' }, 'A', 0), root, 'POST exchange', { ...FOLDER, accountEmail: EMAIL }],
];

const KEY = 'health_roadmap_gdrive';
const signIn = (entry: object, grant: string, expiresAt = Date.now() + 3_600_000) => {
  localStorage.setItem(KEY, JSON.stringify(entry));
  localStorage.setItem(`${KEY}_tokens`, JSON.stringify({ accessToken: `test-token-${grant}`, refreshToken: `test-refresh-${grant}`, expiresAt }));
};
const entries = () => [localStorage.getItem(KEY), localStorage.getItem(`${KEY}_tokens`)];
/** Runs `act` once, when Drive has done `last` and its answer is on the way. */
function during(last: string, act: () => unknown) {
  let done = false;
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const at = calls.length;
    const exchange = String(input).endsWith('/exchange');
    if (exchange) calls.push('POST exchange');
    const answer = exchange
      ? Response.json({ accessToken: 'test-token-A', expiresIn: 3600, idToken: `x.${btoa(JSON.stringify({ email: EMAIL, email_verified: true }))}.x` })
      : await drive(input, init);
    if (!done && calls[at] === last) { done = true; await act(); }
    return answer;
  });
  return () => expect(done).toBe(true);
}
const settle = async (work: Promise<unknown>) => { await work.catch(() => undefined); await new Promise((r) => setTimeout(r, 5)); };

describe('US-10 AC4d: an adapter writes the stored Drive sign-in only while it is its own', () => {
  describe.each(WRITERS)('%s', (_name, start, arrange, run, last, stores) => {
    const page = () => { signIn(start, 'A'); arrange(); return open(); };

    it('is stored when nothing else happens', async () => {
      const reached = during(last, () => {});
      await settle(run(page()));
      reached();
      expect(JSON.parse(entries()[0]!)).toEqual({ ...stores, gen: null });
    });

    it.each([
      ['this adapter disconnects', (own: GoogleDriveAdapter) => own.disconnect(), false],
      ['a new adapter disconnects', () => open().adapter.disconnect(), false],
      ['this adapter disconnects and another account signs in', (own: GoogleDriveAdapter) => own.disconnect(), true],
      ['a new adapter disconnects and another account signs in', () => open().adapter.disconnect(), true],
    ])('changes nothing stored after %s', async (when, disconnect, another) => {
      const own = page();
      let after: (string | null)[] = [];
      const reached = during(last, async () => {
        await disconnect(own.adapter);
        if (another) signIn({ accountEmail: 'b@example.test', folderId: 'theirs' }, 'B');
        after = entries();
      });
      await settle(run(own));
      reached();
      expect(entries()).toEqual(after);
      if (when.startsWith('this')) expect(own.adapter.isConnected()).toBe(false);
    });
  });

  it.each([
    ['another tab refreshes the token', {}, () => signIn({}, 'A', Date.now() + 9_000_000), true],
    ['the same account signs in again', { accountEmail: EMAIL }, () => signIn({ accountEmail: EMAIL }, 'A2'), true],
    ['another tab forgets a refused grant', { accountEmail: EMAIL }, () => localStorage.removeItem(`${KEY}_tokens`), true],
    ['a sign-in with no known email replaces this one', {}, () => signIn({}, 'B'), false],
    ['another tab has removed the entry and not yet the token', {}, () => localStorage.removeItem(KEY), false],
  ])('%s while a folder id is found', async (_when, start, act, kept) => {
    signIn(start, 'A');
    const page = open();
    during('GET search', act);
    await page.upload('a.pdf');
    expect((stored() as { folderId?: string } | null)?.folderId).toBe(kept ? 'app' : undefined);
  });

  it('two tabs of one account each store the ids they make', async () => {
    signIn(FOLDER, 'A');
    const [one, two] = [open(), open()];
    await one.save();
    await two.upload('Lab results/a.pdf');
    expect(stored().subfolders).toEqual(LABS.subfolders);
    await one.upload('Lab results/b.pdf');
    expect(stored()).toEqual({ ...FOLDER, ...LABS, fileIds: { [RECORD]: 'made-2' }, gen: null });
  });

  it('a single stored file id from an older version moves into the list on load', () => {
    signIn({ ...FOLDER, fileId: 'rec', fileIds: { other: 'kept' } }, 'A');
    open();
    expect(stored()).toEqual({ ...FOLDER, fileId: 'rec', fileIds: { other: 'kept', [RECORD]: 'rec' }, gen: null });
  });

  it.each([
    ['another account signs in', () => signIn({ accountEmail: 'b@example.test' }, 'B')],
    ['storage is switched', () => open().adapter.disconnect()],
    ['the browser blocks storage', () => { vi.stubGlobal('localStorage', new Proxy({}, { get: () => { throw new DOMException('blocked', 'SecurityError'); } })); }],
  ])('uploads under way go on into one new folder after %s', async (_when, act) => {
    signIn({ ...FOLDER, ...LABS }, 'A');
    trash('app');
    const { adapter, upload } = open();
    during('GET folder', act);
    const refs = ['Lab results/a.pdf', 'b.pdf', 'Lab results/c.pdf'];
    await Promise.all(refs.map(upload));
    expect([live(DRIVE_FOLDER_NAME).length, live('Lab results').length]).toEqual([1, 1]);
    for (const ref of refs) expect(await (await adapter.readDocument(ref)).text()).toBe(ref);
  });
});
