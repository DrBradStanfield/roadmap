/**
 * US-25 AC57 (with AC18, the engine's fence): the calls the phone's cloud adapter sends, as one table the
 * iPhone's allow-list is held to. Each drive runs `PhoneCloudAdapter` (cloud-adapters.ts, the adapter the
 * engine uses) for one provider against an in-memory Dropbox or Google Drive behind a recording `fetch`,
 * through one branch of its four methods: read, write, readDocument and writeDocument. Every request is
 * reduced to its provider, method, host, path pattern (`*` for a Drive file id) and query names; a request
 * the reducer cannot place fails the run. `routes` is the union, a route's query names merged; `drives`
 * names each drive and the routes it sent, in order. Never written by hand.
 *
 * The table is packages/health-core/src/__fixtures__/engine-routes-cases.json, copied to the app's tests by
 * ios/scripts/build-engine.mjs. EngineRoutesTableTests.swift requires `EngineHTTP.routes` to equal `routes`,
 * both ways, and pins the counts and the table's SHA-256, which the last test here checks.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) `git diff` the table: a new
 * route is a new call the phone must be allowed to send; (3) set `tableSHA256` and the counts in
 * EngineRoutesTableTests.swift; (4) run that Swift test class.
 */
import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ROADMAP_FILE_NAME, type ReadResult } from '../../packages/health-core/src/adapter';
import { DRIVE_API, DRIVE_FOLDER_MIME, DRIVE_FOLDER_NAME, UPLOAD } from '../../packages/health-core/src/drive-rest-files';
import { DOWNLOAD_URL, UPLOAD_URL } from '../../packages/health-core/src/dropbox-rest';
import { createEmptyFile } from '../../packages/health-core/src/roadmap-file';
import { PhoneCloudAdapter, type Provider } from './cloud-adapters';

const CHAT = 'chat-history.json';
const record = () => createEmptyFile({ deviceId: 'route-table', now: '2026-12-11T00:00:00.000Z' });

interface Route { provider: Provider; method: string; host: string; path: string[]; query: string[] }
type Call = { method: string; url: string; headers: Record<string, string>; body: string | null };
type Answer = { status: number; body?: string; headers?: Record<string, string> };

/** The token Swift hands out: `token-1`, or `token-2` once a refresh is forced. */
let tokenNow = 'token-1';
/** Requests the fake answers 401 to while they carry this token. */
let refusedToken: string | null = null;
const calls: Call[] = [];
let server: { answer(call: Call): Answer; ids: Set<string> } | null = null;
const realFetch = globalThis.fetch;

beforeEach(() => {
  tokenNow = 'token-1';
  refusedToken = null;
  calls.length = 0;
  (globalThis as { __native?: unknown }).__native = {
    accessToken: (_provider: string, force: boolean, done: (token: string) => void) => {
      if (force) tokenNow = 'token-2';
      done(tokenNow);
    },
    notify: () => {},
  };
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const body = init?.body == null ? null : await new Response(init.body as BodyInit).text();
    const call = { method: (init?.method ?? 'GET').toUpperCase(), url: String(input), headers, body };
    calls.push(call);
    if (refusedToken && headers.authorization === `Bearer ${refusedToken}`) return new Response('expired', { status: 401 });
    const answer = server!.answer(call);
    return new Response(answer.body ?? null, { status: answer.status, headers: answer.headers });
  }) as typeof fetch;
});
afterEach(() => {
  delete (globalThis as { __native?: unknown }).__native;
  globalThis.fetch = realFetch;
  server = null;
});

// --- An in-memory Dropbox: the content API's two calls, with its rev rules ----------------------
function fakeDropbox(files: Record<string, string> = {}) {
  const store = new Map(Object.entries(files).map(([path, text]) => [path, { text, rev: 1 }]));
  let busy = false;
  return {
    ids: new Set<string>(),
    store,
    busyOnce() { busy = true; },
    answer({ url, headers, body }: Call): Answer {
      const arg = JSON.parse(headers['dropbox-api-arg']) as { path: string; mode?: { '.tag': string; update?: string } };
      const now = store.get(arg.path);
      if (url === DOWNLOAD_URL) {
        if (!now) return { status: 409, body: '{"error_summary":"path/not_found/"}' };
        return { status: 200, body: now.text, headers: { 'Dropbox-API-Result': JSON.stringify({ rev: `r${now.rev}` }) } };
      }
      if (busy) {
        busy = false;
        return { status: 429, body: 'too_many_requests' };
      }
      const tag = arg.mode?.['.tag'];
      if (tag !== 'overwrite' && (tag === 'update' ? arg.mode!.update : null) !== (now ? `r${now.rev}` : null)) {
        return { status: 409, body: '{"error_summary":"path/conflict/file/"}' };
      }
      store.set(arg.path, { text: body ?? '', rev: (now?.rev ?? 0) + 1 });
      return { status: 200, body: JSON.stringify({ rev: `r${store.get(arg.path)!.rev}` }) };
    },
  };
}

// --- An in-memory Google Drive: the v3 files calls the adapters make -----------------------------
interface DriveFile { id: string; name: string; parents: string[]; mimeType: string; version: number; createdTime: string; content: string; trashed: boolean }
function fakeDrive() {
  const files = new Map<string, DriveFile>();
  const ids = new Set<string>();
  /** Ids a search leaves out, as Drive's search lags a create. */
  const unsearched = new Set<string>();
  let minted = 0;
  let pageAtATime = false;
  const add = (name: string, parents: string[], mimeType: string, content = ''): DriveFile => {
    const id = `id${++minted}x`;
    ids.add(id);
    const file = { id, name, parents, mimeType, version: 1, createdTime: `2026-12-${String(minted).padStart(2, '0')}T00:00:00.000Z`, content, trashed: false };
    files.set(id, file);
    return file;
  };
  const meta = ({ content: _c, version, ...rest }: DriveFile) => ({ ...rest, version: String(version) });
  const search = (q: string): DriveFile[] => {
    const names = [...q.matchAll(/name='((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
    const parent = /'([^']+)' in parents/.exec(q)?.[1];
    const folders = q.includes(`mimeType='${DRIVE_FOLDER_MIME}'`);
    return [...files.values()].filter((f) => !f.trashed && !unsearched.has(f.id) && names.includes(f.name)
      && (!folders || f.mimeType === DRIVE_FOLDER_MIME) && (!parent || f.parents.includes(parent)));
  };
  return {
    ids, files, unsearched, add,
    pages() { pageAtATime = true; },
    answer({ method, url, body }: Call): Answer {
      const u = new URL(url);
      const id = /\/files\/([^/]+)$/.exec(u.pathname)?.[1];
      const file = id ? files.get(id) : undefined;
      if (id && !file) return { status: 404, body: '{}' };
      if (method === 'GET' && file) {
        return u.searchParams.get('alt') === 'media' ? { status: 200, body: file.content } : { status: 200, body: JSON.stringify(meta(file)) };
      }
      if (method === 'GET') {
        const found = search(u.searchParams.get('q') ?? '');
        const start = Number(u.searchParams.get('pageToken') ?? 0);
        const page = pageAtATime ? found.slice(start, start + 1) : found;
        const next = pageAtATime && start + 1 < found.length ? { nextPageToken: String(start + 1) } : {};
        return { status: 200, body: JSON.stringify({ files: page.map(meta), ...next }) };
      }
      if (method === 'POST' && url.startsWith(`${DRIVE_API}/files`)) {
        const { name, parents } = JSON.parse(body!) as { name: string; parents?: string[] };
        return { status: 200, body: JSON.stringify({ id: add(name, parents ?? ['root'], DRIVE_FOLDER_MIME).id }) };
      }
      if (method === 'POST') {
        const [, metadata, content] = /\r\n\r\n(\{.*?\})\r\n--[^\r]*\r\n[^\r]*\r\n\r\n([\s\S]*)\r\n--/.exec(body!)!;
        const { name, parents } = JSON.parse(metadata) as { name: string; parents: string[] };
        const made = add(name, parents, 'application/json', content);
        return { status: 200, body: JSON.stringify({ id: made.id, version: String(made.version) }) };
      }
      if (method === 'PATCH' && file) {
        file.content = body ?? '';
        file.version += 1;
        return { status: 200, body: JSON.stringify({ id: file.id, version: String(file.version) }) };
      }
      return { status: 400, body: 'not a call this fake knows' };
    },
  };
}

// --- The drives: one branch each, through the adapter the engine runs ----------------------------
type Drive = { name: string; provider: Provider; run: () => Promise<unknown> };
const quiet = (work: Promise<unknown>) => work.catch((error: unknown) => error);

const drives: Drive[] = [
  { name: 'record read, none saved', provider: 'dropbox', run: async () => {
    server = fakeDropbox();
    await new PhoneCloudAdapter('dropbox', 1).read(ROADMAP_FILE_NAME);
  } },
  { name: 'record first save, then a save over it', provider: 'dropbox', run: async () => {
    server = fakeDropbox();
    const cloud = new PhoneCloudAdapter('dropbox', 1);
    const { version } = await cloud.write(ROADMAP_FILE_NAME, record(), null);
    await cloud.write(ROADMAP_FILE_NAME, record(), version);
  } },
  { name: 'record read, then a save on a stale rev is refused, read again and saved', provider: 'dropbox', run: async () => {
    const dropbox = fakeDropbox({ [`/${ROADMAP_FILE_NAME}`]: JSON.stringify(record()) });
    server = dropbox;
    const cloud = new PhoneCloudAdapter('dropbox', 1);
    const first = await cloud.read(ROADMAP_FILE_NAME);
    dropbox.store.get(`/${ROADMAP_FILE_NAME}`)!.rev += 1;
    expect((await quiet(cloud.write(ROADMAP_FILE_NAME, record(), first.version))) as Error).toBeInstanceOf(Error);
    const again = await cloud.read(ROADMAP_FILE_NAME);
    await cloud.write(ROADMAP_FILE_NAME, record(), again.version);
  } },
  { name: 'a refused token: the call runs once more on a refreshed one', provider: 'dropbox', run: async () => {
    server = fakeDropbox();
    refusedToken = 'token-1';
    await new PhoneCloudAdapter('dropbox', 1).read(ROADMAP_FILE_NAME);
  } },
  { name: 'chat history read', provider: 'dropbox', run: async () => {
    server = fakeDropbox({ [`/${CHAT}`]: '{}' });
    await new PhoneCloudAdapter('dropbox', 1).read(CHAT);
  } },
  { name: 'chat history save', provider: 'dropbox', run: async () => {
    server = fakeDropbox();
    await new PhoneCloudAdapter('dropbox', 1).write(CHAT, {}, null);
  } },
  { name: 'original saved, then read back', provider: 'dropbox', run: async () => {
    server = fakeDropbox();
    const cloud = new PhoneCloudAdapter('dropbox', 1);
    await cloud.writeDocument('Lab results/2026-12-01 Lipids.pdf', new Blob(['pdf']));
    await cloud.readDocument('Lab results/2026-12-01 Lipids.pdf');
  } },
  { name: 'original save refused as busy', provider: 'dropbox', run: async () => {
    const dropbox = fakeDropbox();
    server = dropbox;
    dropbox.busyOnce();
    await quiet(new PhoneCloudAdapter('dropbox', 1).writeDocument('Lab results/a.pdf', new Blob(['pdf'])));
  } },

  { name: 'record read, none saved', provider: 'google-drive', run: async () => {
    server = fakeDrive();
    await new PhoneCloudAdapter('google-drive', 1).read(ROADMAP_FILE_NAME);
  } },
  { name: 'record first save with no app folder: the folder is made', provider: 'google-drive', run: async () => {
    server = fakeDrive();
    await new PhoneCloudAdapter('google-drive', 1).write(ROADMAP_FILE_NAME, record(), null);
  } },
  { name: 'record first save into the app folder found', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    drive.add(DRIVE_FOLDER_NAME, ['root'], DRIVE_FOLDER_MIME);
    await new PhoneCloudAdapter('google-drive', 1).write(ROADMAP_FILE_NAME, record(), null);
  } },
  { name: 'record read, then a save over the copy read', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    drive.add(ROADMAP_FILE_NAME, [drive.add(DRIVE_FOLDER_NAME, ['root'], DRIVE_FOLDER_MIME).id], 'application/json', JSON.stringify(record()));
    const cloud = new PhoneCloudAdapter('google-drive', 1);
    const { version } = await cloud.read(ROADMAP_FILE_NAME);
    await cloud.write(ROADMAP_FILE_NAME, record(), version);
  } },
  { name: 'record save on a stale version is refused before any upload, read again and saved', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    const copy = drive.add(ROADMAP_FILE_NAME, ['root'], 'application/json', JSON.stringify(record()));
    const cloud = new PhoneCloudAdapter('google-drive', 1);
    const first = await cloud.read(ROADMAP_FILE_NAME);
    copy.version += 1;
    expect((await quiet(cloud.write(ROADMAP_FILE_NAME, record(), first.version))) as Error).toBeInstanceOf(Error);
    const again: ReadResult = await cloud.read(ROADMAP_FILE_NAME);
    await cloud.write(ROADMAP_FILE_NAME, record(), again.version);
  } },
  { name: 'record read across two pages of copies', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    drive.pages();
    drive.add(ROADMAP_FILE_NAME, ['root'], 'application/json', JSON.stringify(record()));
    drive.add(ROADMAP_FILE_NAME, ['root'], 'application/json', JSON.stringify(record()));
    await new PhoneCloudAdapter('google-drive', 1).read(ROADMAP_FILE_NAME);
  } },
  { name: 'record copy the search has not caught up with is asked for by id', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    const cloud = new PhoneCloudAdapter('google-drive', 1);
    await cloud.write(ROADMAP_FILE_NAME, record(), null);
    for (const id of drive.ids) drive.unsearched.add(id);
    await cloud.read(ROADMAP_FILE_NAME);
  } },
  { name: 'a refused token: the call runs once more on a refreshed one', provider: 'google-drive', run: async () => {
    server = fakeDrive();
    refusedToken = 'token-1';
    await new PhoneCloudAdapter('google-drive', 1).read(ROADMAP_FILE_NAME);
  } },
  { name: 'chat history read, none saved', provider: 'google-drive', run: async () => {
    server = fakeDrive();
    await new PhoneCloudAdapter('google-drive', 1).read(CHAT);
  } },
  { name: 'chat history read, then read again by its known id, then saved over', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    drive.add(CHAT, ['root'], 'application/json', '{}');
    const cloud = new PhoneCloudAdapter('google-drive', 1);
    await cloud.read(CHAT);
    const { version } = await cloud.read(CHAT);
    await cloud.write(CHAT, {}, version);
  } },
  { name: 'chat history first save', provider: 'google-drive', run: async () => {
    server = fakeDrive();
    await new PhoneCloudAdapter('google-drive', 1).write(CHAT, {}, null);
  } },
  { name: 'original read from its folder beside the record', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    const folder = drive.add(DRIVE_FOLDER_NAME, ['root'], DRIVE_FOLDER_MIME);
    drive.add(ROADMAP_FILE_NAME, [folder.id], 'application/json', JSON.stringify(record()));
    const labs = drive.add('Lab results', [folder.id], DRIVE_FOLDER_MIME);
    drive.add('a.pdf', [labs.id], 'application/pdf', 'pdf');
    await new PhoneCloudAdapter('google-drive', 1).readDocument('Lab results/a.pdf');
  } },
  { name: 'original saved: its folder is made beside the record', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    drive.add(ROADMAP_FILE_NAME, [drive.add(DRIVE_FOLDER_NAME, ['root'], DRIVE_FOLDER_MIME).id], 'application/json', JSON.stringify(record()));
    await new PhoneCloudAdapter('google-drive', 1).writeDocument('Lab results/b.pdf', new Blob(['pdf']));
  } },
  { name: 'original saved with no record yet, into the app folder found by name', provider: 'google-drive', run: async () => {
    const drive = fakeDrive();
    server = drive;
    drive.add(DRIVE_FOLDER_NAME, ['root'], DRIVE_FOLDER_MIME);
    await new PhoneCloudAdapter('google-drive', 1).writeDocument('c.pdf', new Blob(['pdf']));
  } },
  { name: 'original saved with no app folder: the folder is made', provider: 'google-drive', run: async () => {
    server = fakeDrive();
    await new PhoneCloudAdapter('google-drive', 1).writeDocument('d.pdf', new Blob(['pdf']));
  } },
];

const PROVIDER_HOSTS: Record<Provider, string[]> = { dropbox: ['content.dropboxapi.com', 'api.dropboxapi.com'], 'google-drive': ['www.googleapis.com'] };

/** One request as a route, or why it cannot be placed. */
function reduce(provider: Provider, call: Call, ids: Set<string>): Route | string {
  const url = new URL(call.url);
  if (url.protocol !== 'https:' || !PROVIDER_HOSTS[provider].includes(url.host)) return `not a ${provider} host: ${call.url}`;
  if (!/^Bearer token-[12]$/.test(call.headers.authorization ?? '')) return `no token: ${call.url}`;
  const path = url.pathname.split('/').slice(1).map((segment) => (ids.has(segment) ? '*' : segment));
  return { provider, method: call.method, host: url.host, path, query: [...new Set(url.searchParams.keys())].sort() };
}

const key = (r: Route) => `${r.provider} ${r.method} ${r.host}/${r.path.join('/')}`;

async function generate() {
  const routes = new Map<string, Route>();
  const ran: { name: string; provider: Provider; routes: string[] }[] = [];
  const unplaced: string[] = [];
  let sent = 0;
  let placed = 0;
  for (const drive of drives) {
    tokenNow = 'token-1';
    refusedToken = null;
    calls.length = 0;
    await drive.run();
    sent += calls.length;
    const seen: string[] = [];
    for (const call of calls) {
      const route = reduce(drive.provider, call, server!.ids);
      if (typeof route === 'string') {
        unplaced.push(`${drive.name}: ${route}`);
        continue;
      }
      placed += 1;
      const k = key(route);
      const held = routes.get(k);
      routes.set(k, held ? { ...held, query: [...new Set([...held.query, ...route.query])].sort() } : route);
      seen.push(`${call.method} ${route.host}/${route.path.join('/')}${route.query.length ? `?${route.query.join('&')}` : ''}`);
    }
    ran.push({ name: drive.name, provider: drive.provider, routes: seen });
  }
  const sorted = [...routes.values()].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return {
    table: {
      reference: 'ios/engine/cloud-adapters.ts PhoneCloudAdapter, over packages/health-core/src/dropbox-rest.ts and drive-rest.ts (drive-rest-files.ts, drive-rest-record.ts)',
      routes: sorted,
      drives: ran,
    },
    sent, placed, unplaced,
  };
}

const tablePath = join(__dirname, '../../packages/health-core/src/__fixtures__/engine-routes-cases.json');

describe('US-25 AC57: the calls the phone\'s cloud adapter sends, generated by running it', () => {
  it('places every request the drives sent, and each drive sent one', async () => {
    const { table, sent, placed, unplaced } = await generate();
    expect(unplaced).toEqual([]);
    expect(placed).toBe(sent);
    expect(table.drives.filter((d) => d.routes.length === 0).map((d) => d.name)).toEqual([]);
  });

  it('equals the committed table', async () => {
    const { table } = await generate();
    await expect(`${JSON.stringify(table, null, 2)}\n`).toMatchFileSnapshot(tablePath);
  });

  it('every route is one the adapters\' route constants make: the base, its files, or one file', async () => {
    const { table } = await generate();
    const bases = [DOWNLOAD_URL, UPLOAD_URL, DRIVE_API, UPLOAD];
    const made = (r: Route) => bases.some((base) => [base, `${base}/files`, `${base}/files/*`].includes(`https://${r.host}/${r.path.join('/')}`));
    expect(table.routes.filter((r) => !made(r)).map(key)).toEqual([]);
  });

  // CI runs no Swift: a table changed without checking it against the phone's allow-list fails here.
  it('matches the hash the iPhone check was made against (EngineRoutesTableTests.swift)', () => {
    const hash = createHash('sha256').update(readFileSync(tablePath)).digest('hex');
    const swift = readCode(join(__dirname, '../HealthRoadmapTests/EngineRoutesTableTests.swift'));
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check EngineHTTP.routes, then update tableSHA256').toBe(hash);
  });
});
