// @vitest-environment jsdom
/** US-11 AC7a on the whole page, over the real Dropbox adapter: a tab hidden or closed while "Delete all my data"
 *  still reads the cloud. Only the network is a fake; its answer to the erase's first read is held. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { ERASE_UNREACHABLE } from '@roadmap/health-core/record-session';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { registerPageDeparture } from '../../standalone/page-departure';
import { BACKEND_KEY, DROPBOX_CONFIG_KEY, DROPBOX_TOKEN_KEY } from '../lib/browser-keys';
import { addMeasurement, flushRoadmapStore, getShownErase, initRoadmapStore } from '../lib/roadmap-data';
import { DropboxAdapter } from '../storage/dropbox';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { isSyncPending } from '../storage/web-record-host';
import { settle, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { deleteButton } from '../testing/settings';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn(), captureMessage: vi.fn() } }));
vi.mock('../lib/server-api', async (original) => ({ ...(await original<object>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));

import { HealthTool } from './HealthTool';

const cloud = { files: new Map<string, { text: string; rev: number }>(), uploads: 0, held: null as null | Promise<void> };
const put = (name: string, text: string) => { const rev = (cloud.files.get(name)?.rev ?? 0) + 1; cloud.files.set(name, { text, rev }); return `r${rev}`; };
async function dropbox(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const url = String(input);
  if (url.includes('longpoll')) return new Promise(() => {});
  if (url.includes('list_folder')) return Response.json({ cursor: 'c', entries: [], has_more: false });
  const name = JSON.parse(new Headers(init.headers).get('Dropbox-API-Arg')!).path.slice(1) as string;
  if (url.endsWith('/upload')) {
    if (name === ROADMAP_FILE_NAME) cloud.uploads += 1;
    return Response.json({ rev: put(name, await new Response(init.body as BodyInit).text()) });
  }
  const gate = cloud.held;
  cloud.held = null;
  await gate;
  const file = cloud.files.get(name);
  return file ? new Response(file.text, { headers: { 'Dropbox-API-Result': JSON.stringify({ rev: `r${file.rev}` }) } })
    : Response.json({ error_summary: 'path/not_found/' }, { status: 409 });
}
const weights = (file: RoadmapFile) => file.measurements.filter((m) => m.status === 'active').map((m) => m.value).sort();
const inCloud = () => weights(JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.text) as RoadmapFile);
const inBrowser = () => weights(new LocalStorageAdapter().readSync(ROADMAP_FILE_NAME).body as RoadmapFile);
const visit = () => initRoadmapStore(new DropboxAdapter(JSON.parse(localStorage.getItem(DROPBOX_CONFIG_KEY)!)));

let alerts: string[];
let leave: () => void;
useHealthToolLifecycle();
beforeEach(() => {
  alerts = [];
  Object.assign(cloud, { uploads: 0, held: null });
  cloud.files.clear();
  const now = '2026-12-01T10:00:00.000Z';
  const empty = createEmptyFile({ deviceId: 'other', now });
  put(ROADMAP_FILE_NAME, JSON.stringify({ ...empty, profile: { ...empty.profile, sex: 'male', heightCm: 180, birthYear: 1974, birthMonth: 1 },
    measurements: [createMeasurement({ id: 'w80', metricType: 'weight', value: 80, recordedAt: '2026-11-10', createdAt: now })] }));
  Object.assign(localStorage, { [BACKEND_KEY]: 'dropbox', [DROPBOX_CONFIG_KEY]: '{}',
    [DROPBOX_TOKEN_KEY]: JSON.stringify({ accessToken: 'test-token-good', refreshToken: 'test-token-good', expiresAt: Date.now() + 9e6 }) });
  vi.stubGlobal('fetch', dropbox);
  vi.stubGlobal('alert', (words: string) => { alerts.push(words); });
  vi.stubGlobal('confirm', () => true);
  trackLiveRefresh();
  leave = registerPageDeparture(() => {});
});
afterEach(() => { leave(); stopLiveRefresh(); delete (document as { visibilityState?: unknown }).visibilityState; });

/** An edit still on its save timer, then Delete pressed, its first read held, then the page hidden or closed. */
async function leaveMidErase(how: 'hidden' | 'pagehide') {
  await visit();
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.health-input-panel')).not.toBeNull());
  await settle(50);
  await act(async () => { await addMeasurement('weight', 91, '2026-11-21', getShownErase()); });
  let answer!: () => void; let refuse!: (error: Error) => void;
  cloud.held = new Promise<void>((resolve, reject) => { answer = resolve; refuse = reject; });
  fireEvent.click(deleteButton(view.container));
  await settle();
  expect(cloud.held).toBeNull(); // the erase's read is out
  if (how === 'hidden') Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  act(() => { (how === 'hidden' ? document : window).dispatchEvent(new Event(how === 'hidden' ? 'visibilitychange' : 'pagehide')); });
  expect([inBrowser(), isSyncPending()]).toEqual([[80, 91], true]);
  await settle(1000); // past the save timer
  expect([cloud.uploads, inCloud()]).toEqual([0, [80]]);
  return { answer, refuse };
}

it.each(['hidden', 'pagehide'] as const)('%s: nothing is sent, and the erase that goes on removes the edit everywhere', async (how) => {
  const { answer } = await leaveMidErase(how);
  const left = { ...localStorage };
  answer();
  await waitFor(() => expect(alerts).toHaveLength(1));
  expect([cloud.uploads, inCloud(), isSyncPending(), localStorage.getItem('health_roadmap_file_v2')]).toEqual([1, [], false, null]);
  // A page that closed after its erase reached the cloud, before it cleaned this browser.
  stopLiveRefresh();
  cleanup();
  Object.assign(localStorage, left);
  await visit();
  await flushRoadmapStore();
  expect([inCloud(), isSyncPending()]).toEqual([[], false]);
});

it.each(['hidden', 'pagehide'] as const)('%s: an erase that stops short sends the edit once', async (how) => {
  const { refuse } = await leaveMidErase(how);
  refuse(new TypeError('Failed to fetch'));
  await settle(1500);
  expect(alerts).toEqual([ERASE_UNREACHABLE]);
  expect([cloud.uploads, inCloud(), isSyncPending()]).toEqual([1, [80, 91], false]);
});

it('a page closed for good: the next visit sends the edit, another tab having saved meanwhile', async () => {
  await leaveMidErase('pagehide'); // its erase is never answered
  stopLiveRefresh();
  cleanup();
  const other = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.text) as RoadmapFile;
  put(ROADMAP_FILE_NAME, JSON.stringify({ ...other, measurements: [...other.measurements, { ...other.measurements[0], id: 'w85', value: 85, recordedAt: '2026-11-15' }] }));
  await visit();
  await flushRoadmapStore();
  expect([cloud.uploads, inCloud(), isSyncPending()]).toEqual([1, [80, 85, 91], false]);
});
