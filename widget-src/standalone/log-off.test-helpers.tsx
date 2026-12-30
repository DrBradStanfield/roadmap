// The real page (boot, SyncControl, picker, store, adapters) over invented clouds. Only fetch, location, Sentry and events are fakes.
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { Blob as NodeBlob } from 'node:buffer';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { vi } from 'vitest';
import type { ReactElement } from 'react';
import { BACKEND_KEY, DRIVE_CONFIG_KEY, DRIVE_TOKENS_KEY, DROPBOX_CONFIG_KEY, DROPBOX_TOKEN_KEY, GITHUB_CONFIG_KEY, WEBDAV_CONFIG_KEY } from '../src/lib/browser-keys';
import type { Backend } from './connect';
import type { CloudBackend } from './providers';

export const CLOUDS = ['google-drive', 'dropbox', 'github', 'self-host', 'self-host with no version tag'] as const;
export type Cloud = (typeof CLOUDS)[number];
export const backendOf = (cloud: Cloud): CloudBackend => (cloud.startsWith('self-host') ? 'self-host' : cloud as CloudBackend);
export const NAME: Record<CloudBackend, string> = { 'google-drive': 'your Google Drive', dropbox: 'your Dropbox', github: 'your GitHub', 'self-host': 'your own server' };
const RECORD = 'health-roadmap.json';
const NOW = '2026-12-01T10:00:00.000Z';

export const server = {
  files: new Map<string, { text: string; v: number }>(),
  mode: 'ok' as 'ok' | 'offline' | 'full' | 'chat full' | 'silent' | 'refused',
  tagged: true,
  put(name: string, text: string) { server.files.set(name, { text, v: (server.files.get(name)?.v ?? 0) + 1 }); return server.files.get(name)!; },
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

async function fakeFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const [url, method] = [String(input), init.method ?? 'GET'];
  const at = new URL(url);
  if (url.includes('longpoll')) return new Promise(() => {});
  if (url.includes('/changes/startPageToken')) return json({ startPageToken: 't' });
  if (server.mode === 'silent') return new Promise(() => {});
  if (server.mode === 'offline') throw new TypeError('Failed to fetch');
  if (server.mode === 'refused') return json({ error: 'invalid_grant' }, url.includes('token') ? 400 : 401);
  const headers = new Headers(init.headers);
  const body = () => new Response(init.body as BodyInit).text();
  const full = (name: string) => server.mode === 'full' || (server.mode === 'chat full' && name === 'chat-history.json');
  if (at.hostname.endsWith('dropboxapi.com')) {
    if (url.includes('list_folder')) return json({ cursor: 'c', entries: [...server.files.keys()].map((name) => ({ '.tag': 'file', id: name, name })), has_more: false });
    const name = JSON.parse(headers.get('Dropbox-API-Arg')!).path.slice(1) as string;
    if (url.endsWith('/upload')) return full(name) ? json({ error_summary: 'path/insufficient_space/' }, 409) : json({ rev: `r${server.put(name, await body()).v}` });
    const file = server.files.get(name);
    return file ? new Response(file.text, { headers: { 'Dropbox-API-Result': JSON.stringify({ rev: `r${file.v}` }) } }) : json({ error_summary: 'path/not_found/' }, 409);
  }
  if (at.hostname === 'api.github.com') {
    if (!url.includes('/contents/')) return json({ private: true });
    const name = at.pathname.split('/contents/')[1];
    if (method === 'PUT') return full(name) ? json({}, 507) : json({ content: { sha: `s${server.put(name, atob(JSON.parse(await body()).content)).v}` } });
    const file = server.files.get(name);
    return file ? json({ content: btoa(file.text), sha: `s${file.v}`, encoding: 'base64', size: file.text.length }) : json({}, 404);
  }
  if (at.hostname === 'www.googleapis.com') {
    const q = at.searchParams.get('q') ?? '';
    if (at.pathname.endsWith('/changes')) return json({ changes: [], newStartPageToken: 't' });
    if (q.includes('mimeType=')) return json({ files: [{ id: 'folder' }] });
    if (at.pathname === '/drive/v3/files' && method === 'GET') { const name = /name='([^']+)'/.exec(q)![1]; return json({ files: server.files.has(name) ? [{ id: name, createdTime: NOW }] : [] }); }
    const quota = () => json({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }, 403);
    if (method === 'POST') { const [meta, text] = (await body()).split('\r\n\r\n').slice(1).map((part) => part.split('\r\n--')[0]); const { name } = JSON.parse(meta) as { name: string }; return full(name) ? quota() : json({ id: name, version: `${server.put(name, text).v}` }); }
    const name = at.pathname.split('/').pop()!;
    if (method === 'PATCH') return full(name) ? quota() : json({ id: name, version: `${server.put(name, await body()).v}` });
    if (name === 'folder') return json({ id: 'folder', trashed: false });
    const file = server.files.get(name);
    if (!file) return json({}, 404);
    return at.searchParams.get('alt') === 'media' ? new Response(file.text) : json({ id: name, name, version: `${file.v}`, createdTime: NOW, trashed: false, parents: ['folder'] });
  }
  if (at.hostname !== 'dav.invalid') throw new Error(`unexpected request ${method} ${url}`);
  const name = at.pathname.split('/').pop()!;
  const etag = () => (server.tagged ? { etag: `"${server.files.get(name)!.v}"` } : undefined);
  if (method === 'PUT') { if (full(name)) return new Response(null, { status: 507 }); server.put(name, await body()); return new Response(null, { status: 201, headers: etag() }); }
  return server.files.has(name) ? new Response(method === 'HEAD' ? null : server.files.get(name)!.text, { headers: etag() }) : new Response(null, { status: 404 });
}

/** What this browser stores once another tab has signed in to another account of the same cloud. */
const OTHER_TOKENS = JSON.stringify({ accessToken: 'test-token-other', refreshToken: 'test-token-other', expiresAt: Date.now() + 9e6 });
export const ANOTHER_ACCOUNT: Record<CloudBackend, Record<string, string>> = {
  'google-drive': { [DRIVE_TOKENS_KEY]: OTHER_TOKENS }, dropbox: { [DROPBOX_TOKEN_KEY]: OTHER_TOKENS },
  github: { [GITHUB_CONFIG_KEY]: JSON.stringify({ token: 'test-token-good', owner: 'synthetic-other', repo: 'record' }) },
  'self-host': { [WEBDAV_CONFIG_KEY]: JSON.stringify({ url: 'https://dav.invalid/x', username: 'synthetic-other', password: 'test-token-good' }) },
};

export const weights = (text: string | null | undefined) => (text ? (JSON.parse(text) as RoadmapFile).measurements.filter((m) => m.status === 'active').map((m) => m.value).sort().join('+') : '');
export const inCloud = () => { try { return weights(server.files.get(RECORD)?.text); } catch { return 'unreadable'; } };
export const record = (...values: number[]): RoadmapFile => ({ ...createEmptyFile({ deviceId: 'other', now: NOW }),
  measurements: values.map((value) => createMeasurement({ id: `w${value}`, metricType: 'weight', value, recordedAt: `2026-11-${value - 70}`, createdAt: NOW })) });

export const reload = vi.fn();
export function freshBrowser(): void {
  vi.resetModules();
  localStorage.clear(); sessionStorage.clear(); server.files.clear();
  Object.assign(server, { mode: 'ok', tagged: true });
  reload.mockReset();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = vi.fn();
  vi.stubGlobal('Blob', NodeBlob); vi.stubGlobal('fetch', fakeFetch);
  Object.defineProperty(window, 'location', { value: { ...window.location, reload, search: '' }, writable: true, configurable: true });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
}
export function putAway(): void { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); }

/** A signed-in browser whose cloud holds a weight of 80, and its page. */
export async function openPage(cloud: Cloud, app?: () => Promise<(backend: Backend, control: ReactElement) => ReactElement>) {
  const later = Date.now() + 9e6;
  const tokens = JSON.stringify({ accessToken: 'test-token-good', refreshToken: 'test-token-good', expiresAt: later });
  Object.assign(localStorage, { [BACKEND_KEY]: backendOf(cloud), [DROPBOX_CONFIG_KEY]: '{}', [DROPBOX_TOKEN_KEY]: tokens, [DRIVE_CONFIG_KEY]: '{}', [DRIVE_TOKENS_KEY]: tokens,
    [GITHUB_CONFIG_KEY]: JSON.stringify({ token: 'test-token-good', owner: 'synthetic', repo: 'record' }),
    [WEBDAV_CONFIG_KEY]: JSON.stringify({ url: 'https://dav.invalid/x', username: 'synthetic', password: 'test-token-good' }) });
  server.tagged = !cloud.endsWith('tag');
  if (!server.files.has(RECORD)) server.put(RECORD, JSON.stringify(record(80)));
  const [data, connect, { boot }, { SyncControl }, notice, access] = await Promise.all([import('../src/lib/roadmap-data'), import('./connect'), import('./boot'),
    import('./sync-control'), import('../src/lib/storage-notice'), import('../src/lib/chat-history-access')]);
  const { backend } = await boot(async () => ({ resolved: await connect.resolveRemembered() }), data.initRoadmapStore);
  const control = <SyncControl backend={backend} hasData />;
  const shown = app ? (await app())(backend, control) : control;
  render(<><button>opener</button>{shown}</>);
  return { data, access, notice,
    type: async (value: number) => { await data.addMeasurement('weight', value, `2026-11-${value - 70}`, data.getShownErase()); },
    /** The log-off step, from the panel's own button when it has one, else through the picker; then "Log off". */
    logOff: async () => { if (!button('Log off this device')) act(() => { opener().focus(); notice.openBackendPicker({ currentTarget: opener() } as never); }); await click('Log off this device'); await click('Log off'); } };
}
const opener = () => button('opener')!;
export const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === name);
export const settle = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); for (let i = 0; i < 150; i++) await new Promise<void>((done) => setImmediate(done)); }); };
export async function click(name: string, detail = 1): Promise<void> { fireEvent.click(button(name)!, { detail }); await settle(); }
export const says = () => [...document.querySelectorAll('dialog .hr-modal-sub')].map((p) => p.textContent).slice(1);
