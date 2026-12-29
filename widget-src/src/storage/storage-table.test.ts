/** @vitest-environment jsdom */
/**
 * US-10 AC4: one table of record cases that every storage the web app offers runs, through its real
 * adapter over a fake provider. A new storage fails the type check until it answers every case.
 * A cell is 'same' (the shared answer) or its own answer with the story criterion that accepts it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Blob as NodeBlob } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { StorageError, type StorageAdapter, type StorageBackendId } from '@roadmap/health-core/adapter';
import { RecordSession } from '@roadmap/health-core/record-session';
import { recordSync } from '@roadmap/health-core/roadmap-doc';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { FakeDrive, FakeDropbox } from '../../../ios/engine/cloud.test-helpers';
import { GoogleDriveAdapter } from './drive';
import { DropboxAdapter } from './dropbox';
import { GitHubAdapter } from './github';
import { LocalStorageAdapter } from './local-storage-adapter';
import { BACKEND_KEY, webRecordHost } from './web-record-host';
import { WebDavAdapter } from './webdav';

vi.mock('esbuild', () => ({ build: vi.fn() })); // the shared fakes' file loads it for the phone's bundle, and it refuses jsdom
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

type Storage = Exclude<StorageBackendId, 'file' | 'memory'> | 'self-host with no version tag';
type Cell = 'same' | readonly [answer: string, acceptedBy: `US-${number} AC${string}`];
type Row = readonly [shared: string, cells: Record<Storage, Cell>];

const LAST_WRITE_WINS = 'saved, other saved, holds a1+a2';
/** Each case: the shared answer, then every storage's cell. */
const TABLE = {
  'no file yet: opens empty, and the first save makes it': ['opened nothing, saved, holds a1',
    { 'google-drive': 'same', dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': 'same', local: 'same' }],
  'a stored record loads': ['opened a1',
    { 'google-drive': 'same', dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': 'same', local: 'same' }],
  'two first saves at once': ['saved, other saved, holds a1+b1',
    { 'google-drive': 'same', dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': 'same', local: 'same' }],
  'another writer saves after this save has read': ['saved, other saved, holds a1+a2+b1',
    { 'google-drive': 'same', dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': [LAST_WRITE_WINS, 'US-09 AC13d'], local: 'same' }],
  // Drive has no conditional write. The browser's version check and write are one synchronous step.
  'another writer saves while this upload is on its way': ['saved, other saved, holds a1+a2+b1',
    { 'google-drive': [LAST_WRITE_WINS, 'US-10 AC4a'], dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': [LAST_WRITE_WINS, 'US-09 AC13d'], local: ['no upload', 'US-10 AC5'] }],
  'a damaged file': ['open: no-answer, save: no-answer, file untouched',
    { 'google-drive': 'same', dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': 'same', local: 'same' }],
  'a record over 1 MB': ['opened a1, saved, holds a1+a2',
    { 'google-drive': 'same', dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': 'same', local: 'same' }],
  'a place anyone can read': ['no such check',
    { 'google-drive': 'same', dropbox: 'same', github: ['save: refused, holds no file', 'US-09 AC2b'], 'self-host': 'same', 'self-host with no version tag': 'same', local: 'same' }],
  'a refused sign-in': ['open: auth, save: auth, file untouched',
    { 'google-drive': 'same', dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': 'same', local: ['no sign-in', 'US-09 AC74'] }],
  'an erase, then a save from a copy made before it': ['erased, other saved, holds nothing, height gone',
    { 'google-drive': 'same', dropbox: 'same', github: 'same', 'self-host': 'same', 'self-host with no version tag': 'same', local: 'same' }],
} satisfies Record<string, Row>;
type Case = keyof typeof TABLE;

const NOW = '2026-12-01T10:00:00.000Z';
const GOOD = 'token-1'; // the token the shared Drive and Dropbox fakes accept
const RECORD_KEY = 'health_roadmap_file_v2';

interface Answer { status: number; headers?: Record<string, string>; body?: string }
interface Provider {
  file: { text: string } | null;
  isPrivate?: boolean;
  answer(url: string, headers: Record<string, string>, body: string | null, method: string): Answer;
}

/** GitHub's Contents API: the sha is checked on every PUT, and content over 1 MB comes only from the blob its sha names. */
class FakeGitHub implements Provider {
  file: { text: string } | null = null;
  isPrivate = true;
  private commits = 1;
  answer(url: string, headers: Record<string, string>, body: string | null, method: string): Answer {
    const reply = (status: number, json: object) => ({ status, body: JSON.stringify(json) });
    if (headers.authorization !== `Bearer ${GOOD}`) return reply(401, { message: 'Bad credentials' });
    if (url.endsWith('/repos/synthetic/record')) return reply(200, { private: this.isPrivate });
    const sha = this.file ? `sha-${this.commits}` : undefined;
    if (method === 'GET') {
      if (!this.file) return reply(404, { message: 'Not Found' });
      const size = this.file.text.length;
      const blob = url.endsWith(`/git/blobs/${sha}`);
      return reply(200, size > 1_000_000 && !blob ? { sha, size, content: '', encoding: 'none' } : { sha, size, content: btoa(this.file.text).replace(/.{60}/g, '$&\n'), encoding: 'base64' });
    }
    const sent = JSON.parse(body!) as { sha?: string; content: string };
    if (sent.sha !== sha) return reply(sent.sha ? 409 : 422, { message: 'sha does not match' });
    this.file = { text: atob(sent.content) };
    return reply(200, { content: { sha: `sha-${++this.commits}` } });
  }
}

/** A WebDAV server: If-Match and If-None-Match decide a PUT. One with no version tag sends no ETag. */
class FakeWebDav implements Provider {
  file: { text: string } | null = null;
  private saves = 1;
  constructor(private readonly tagged: boolean) {}
  answer(_url: string, headers: Record<string, string>, body: string | null, method: string): Answer {
    if (headers.authorization !== `Basic ${btoa(`synthetic:${GOOD}`)}`) return { status: 401 };
    const etag = () => (this.tagged ? { etag: `"${this.saves}"` } : undefined);
    if (method !== 'PUT') return this.file ? { status: 200, headers: etag(), body: method === 'HEAD' ? '' : this.file.text } : { status: 404 };
    if (headers['if-none-match'] === '*' && this.file) return { status: 412 };
    if (headers['if-match'] && headers['if-match'] !== etag()?.etag) return { status: 412 };
    this.file = { text: body! };
    this.saves++;
    return { status: 201, headers: etag() };
  }
}

const later = () => Date.now() + 3_600_000;
const keep = (key: string, value: object) => localStorage.setItem(key, JSON.stringify(value));
const openDav = (password: string) => new WebDavAdapter({ url: 'https://synthetic.invalid/dav', username: 'synthetic', password });
const STORAGES: Record<Storage, { provider?: () => Provider; open(token: string): StorageAdapter }> = {
  'google-drive': {
    provider: () => Object.assign(new FakeDrive(), { folderMade: true, missing: 'apple-health.json' }),
    open: (accessToken) => {
      keep('health_roadmap_gdrive_tokens', { accessToken, expiresAt: later() });
      return new GoogleDriveAdapter({ clientId: 'synthetic', scope: 's', redirectUri: 'https://example.test/', exchangeUrl: 'https://example.test/exchange' });
    },
  },
  dropbox: {
    provider: () => new FakeDropbox(),
    open: (accessToken) => {
      keep('health_roadmap_dropbox_tokens', { accessToken, refreshToken: 'test-token-good', expiresAt: later() });
      return new DropboxAdapter({ clientId: 'synthetic', redirectUri: 'https://example.test/' });
    },
  },
  github: { provider: () => new FakeGitHub(), open: (token) => new GitHubAdapter({ token, owner: 'synthetic', repo: 'record' }) },
  'self-host': { provider: () => new FakeWebDav(true), open: openDav },
  'self-host with no version tag': { provider: () => new FakeWebDav(false), open: openDav },
  local: { open: () => new LocalStorageAdapter() },
};

const record = (...ids: string[]): RoadmapFile => {
  const file = createEmptyFile({ deviceId: ids[0], now: NOW });
  file.measurements = ids.map((id) => createMeasurement({ id, metricType: 'weight', value: 80, recordedAt: `2026-11-${id === 'b1' ? '09' : `0${id[1]}`}`, createdAt: NOW }));
  return file;
};
const rows = (file: RoadmapFile) => file.measurements.map((row) => row.id).sort().join('+') || 'nothing';
const why = (error: unknown) => (error instanceof StorageError ? error.reason ?? error.outcome : String(error));

/** One storage with `text` in it. `beforeUpload` runs once, as an upload reaches the provider. */
function setUp(storage: Storage, text: string | null) {
  const { provider: make, open } = STORAGES[storage];
  const provider = make?.();
  const id = storage === 'self-host with no version tag' ? 'self-host' : storage;
  if (provider) {
    localStorage.setItem(BACKEND_KEY, id);
    if (text !== null) provider.file = { rev: 1, version: 1, text } as Provider['file'];
  } else if (text !== null) localStorage.setItem(RECORD_KEY, text);
  const at = {
    provider,
    beforeUpload: null as (() => Promise<void>) | null,
    open: (token = GOOD): StorageAdapter => open(token),
    text: (): string | null => (provider ? provider.file?.text ?? null : localStorage.getItem(RECORD_KEY)),
    holds: (): string => (at.text() === null ? 'holds no file' : `holds ${rows(JSON.parse(at.text()!) as RoadmapFile)}`),
    load: (adapter: StorageAdapter = at.open()): Promise<string> => recordSync(adapter, 'a', NOW).load().then((file) => `opened ${rows(file)}`, (error) => `open: ${why(error)}`),
    save: (file: RoadmapFile, adapter: StorageAdapter = at.open()): Promise<string> => recordSync(adapter, 'a', NOW).save(file).then(() => 'saved', (error) => `save: ${why(error)}`),
    other: async (file: RoadmapFile): Promise<string> => `other ${await at.save(file)}`,
    left: (): string => (at.text() === text ? 'file untouched' : at.holds()),
  };
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const [url, method] = [String(input), init.method ?? 'GET'];
    if (!provider) throw new Error(`unexpected request ${method} ${url}`);
    const run = method === 'PUT' || url.includes('/upload') ? at.beforeUpload : null;
    if (run) { at.beforeUpload = null; await run(); }
    const body = init.body == null ? null : await new Response(init.body).text();
    // The shared Drive fake does not answer whether its folder is live.
    const { status, headers, body: sent } = url.includes('/files/folder-1?') ? { status: 200, headers: {}, body: '{"id":"folder-1"}' }
      : provider.answer(url, Object.fromEntries(new Headers(init.headers)), body, method);
    return new Response(sent || null, { status, headers });
  });
  return at;
}

/** `file` saved while another writer's row lands between this save's read and its write. */
async function afterRead(at: ReturnType<typeof setUp>, file: RoadmapFile): Promise<string> {
  const adapter = at.open();
  const write = adapter.write.bind(adapter);
  let other = '';
  adapter.write = async (...args) => { other ||= await at.other(record('b1')); return write(...args); };
  return `${await at.save(file, adapter)}, ${other}, ${at.holds()}`;
}

const A1 = JSON.stringify(record('a1'));
const RUN: Record<Case, (storage: Storage) => Promise<string>> = {
  'no file yet: opens empty, and the first save makes it': async (storage) => {
    const at = setUp(storage, null);
    return `${await at.load()}, ${await at.save(record('a1'))}, ${at.holds()}`;
  },
  'a stored record loads': (storage) => setUp(storage, A1).load(),
  'two first saves at once': (storage) => afterRead(setUp(storage, null), record('a1')),
  'another writer saves after this save has read': (storage) => afterRead(setUp(storage, A1), record('a1', 'a2')),
  'another writer saves while this upload is on its way': async (storage) => {
    const at = setUp(storage, A1);
    let other = '';
    at.beforeUpload = async () => { other = await at.other(record('b1')); };
    const saved = await at.save(record('a1', 'a2'));
    return other ? `${saved}, ${other}, ${at.holds()}` : 'no upload';
  },
  'a damaged file': async (storage) => {
    const at = setUp(storage, A1.slice(0, -9));
    return `${await at.load()}, ${await at.save(record('a2'))}, ${at.left()}`;
  },
  'a record over 1 MB': async (storage) => {
    const at = setUp(storage, ' '.repeat(1_000_000) + A1);
    return `${await at.load()}, ${await at.save(record('a2'))}, ${at.left()}`;
  },
  'a place anyone can read': async (storage) => {
    const at = setUp(storage, null);
    if (at.provider?.isPrivate === undefined) return 'no such check';
    at.provider.isPrivate = false;
    return `${await at.save(record('a1'))}, ${at.holds()}`;
  },
  'a refused sign-in': async (storage) => {
    const at = setUp(storage, A1);
    if (!at.provider) return 'no sign-in';
    return `${await at.load(at.open('token-0'))}, ${await at.save(record('a2'), at.open('token-0'))}, ${at.left()}`;
  },
  'an erase, then a save from a copy made before it': async (storage) => {
    const at = setUp(storage, A1);
    const session = await RecordSession.open(webRecordHost(at.open()));
    const { success, error } = await session.erase();
    return `${success ? 'erased' : `not erased: ${error}`}, ${await at.other({ ...record('a1'), profile: { heightCm: 170, updatedAt: NOW, lamport: 1 } })}, ${at.holds()}, height ${JSON.parse(at.text()!).profile.heightCm ?? 'gone'}`;
  },
};

beforeEach(() => vi.stubGlobal('Blob', NodeBlob)); // Node's Response cannot read jsdom's Blob
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

describe.each(Object.keys(STORAGES) as Storage[])('US-10 AC4: %s', (storage) => {
  it.each(Object.keys(TABLE) as Case[])('%s', async (name) => {
    const [shared, cells]: Row = TABLE[name];
    const cell = cells[storage];
    expect(await RUN[name](storage)).toBe(cell === 'same' ? shared : cell[0]);
    if (cell === 'same') return;
    const [story, criterion] = cell[1].split(' ');
    expect(readFileSync(`docs/stories/${story}.md`, 'utf8')).toMatch(new RegExp(`^- ${criterion}\\b`, 'm'));
  });
});
