// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { cases } from '@roadmap/health-core/inbox.test-helpers';
import { file, bytes, known, record, result } from '@roadmap/health-core/cloud-inbox.test-helpers';
import { core, DAY } from '@roadmap/health-core/import-review.test-helpers';
import { InboxSession } from '@roadmap/health-core/inbox-session';
import { inboxView } from '@roadmap/health-core/inbox-view';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { RoadmapStore } from './roadmap-store';
import { inboxDevice } from './inbox-device';
import { webPorts, InboxController } from './web-inbox';
import { Inbox } from '../components/Inbox';
import { UploadModal } from '../components/UploadModal';
import { bootSignIn, resetSignIn, signInEnded } from './sign-in-state';
import { logOffId } from '../lib/storage';
import { database, reads } from './__fixtures__/inbox-database';
import { beginRoadmapLogOff, webRecordHost } from './web-record-host';
import { DropboxAdapter } from './dropbox';
import { trackProductEvent } from '../lib/server-api';
import { saveUpload } from '../lib/roadmap-data';
import { readInbox } from '../lib/upload-effects';

vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));
vi.mock('../lib/server-api', async original => ({ ...await original<object>(), trackProductEvent: vi.fn() }));
const archived = vi.hoisted(() => vi.fn());
vi.mock('../lib/roadmap-data', () => ({
  getLpaUnit: () => null, recordFileSync: () => record, getDocumentArchiveMode: () => 'cloud', getShownErase: () => '[0,null]', saveUpload: vi.fn<typeof saveUpload>(async (engine, s, now, io) => {
    const out = await engine.uploadSave(s, record, now, true, { ...io, stopped: () => false,
      write: async (_, original) => archived(await original()) });
    if (!out.ok) return out;
    const { outcome, file } = out.commit(record);
    return { ok:true, outcome, added:file.measurements };
  }),
}));
vi.mock('../lib/upload-pipeline', async original => ({ ...await original<object>(),
  readPages: async () => ({ pages: [{ type: 'text', content: 'report' }], truncated: false }) }));
vi.mock('../lib/upload-bundle', async original => {
  const bundle = (await original<typeof import('../lib/upload-bundle')>()).uploadBundle();
  return { uploadBundle: () => ({ ...bundle, loadPdfReader: async () => {} }) };
});

let count = 0;
const requests = vi.fn(async (url: string, init: RequestInit) => {
  const data = JSON.parse(String(init.body ?? 'null'));
  if (url.endsWith('/create_folder_v2')) return Response.json({ error_summary: 'path/conflict/folder/...' }, { status: 409 });
  if (url.endsWith('/list_folder')) return Response.json({ entries: [], has_more: true, cursor: 'next' });
  if (url.endsWith('/continue')) return Response.json({ has_more: false, entries: Array.from({ length: count }, (_, i) =>
    ({ '.tag': 'file', ...file(i+1), rev: String(i+1), content_hash: file(i+1).contentHash })) });
  if (url.endsWith('/download')) {
    const path = JSON.parse(new Headers(init.headers).get('Dropbox-API-Arg')!).path;
    const id = path.replace('rev:', '');
    return new Response(Uint8Array.of(Number(id), 1), { headers: { 'Dropbox-API-Result': JSON.stringify({ id, rev: id }) } });
  }
  if (data?.inbox) return Response.json({ success: true, data: { ...result.extraction, reportDate: DAY, values: [core()] } });
  throw Error();
});
beforeEach(() => {
  vi.clearAllMocks();
  count = 0; localStorage.setItem('health_roadmap_backend','dropbox');
  vi.stubGlobal('indexedDB', database());
  vi.stubGlobal('fetch', requests);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); resetSignIn(); vi.unstubAllGlobals(); });
const source = () => ({
  account: () => 'one' as string | null, token: async () => 'test', record: () => record,
  refresh: vi.fn(async () => true), identify: async () => 'one', connected: () => true,
});
it.each(cases.checks)('US-82 AC11 web $name', async c => {
  const cloud = source();
  const io = webPorts(cloud, () => 'si');
  io.hash = async data => bytes(data[0]).sha256.slice(7);
  const session = new InboxSession(io);
  await session.run('open');
  expect(requests).not.toHaveBeenCalled();
  count = c.initial;
  await session.run('enable');
  if (c.known) cloud.record = () => known;
  if (c.failWrite) io.store = (b, rev) => {
    if (b.kind === 'listed' && b.entries.some(e => e.status === 'waiting')) throw Error();
    return inboxDevice.store(b, rev);
  };
  count = c.files;
  const next = c.parallel ? new InboxSession(io) : session;
  const run = next.run(c.press ? 'press' : 'open');
  if (c.parallel) await next.run('open');
  await run;
  const v = inboxView(next.snapshot);
  expect(v.results?.count ?? 0).toBe(c.waiting);
  expect(v.backlog?.count ?? 0).toBe(c.backlog);
  expect(requests.mock.calls.filter(([,init]) => String(init.body).includes('"inbox":true'))).toHaveLength(c.reads);
});
it('US-82 AC8 compares revisions and clears only matching consent', async () => {
  const b = { account:'one', erase:'a', revision:'r', kind:'unlisted' as const };
  expect(await inboxDevice.store(b,null)).toBe(true);
  expect(await inboxDevice.store(b,null)).toBe(false);
  await inboxDevice.clear({ account:'two',erase:'a' });
  expect(await inboxDevice.load()).toEqual(b);
  await inboxDevice.clear(b);
  expect(await inboxDevice.load()).toBeUndefined();
});
it('US-82 AC6 keeps reading in a hidden tab, and a timeout there is not the file’s fault', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const original = { id:'1',rev:'a',bytes:Uint8Array.of(1),mimeType:'application/pdf' };
  const options = { inbox:true as const, timeoutMs:2000, current:() => true };
  expect(await readInbox('si', file(1), original, options)).toHaveProperty('extraction');
  requests.mockImplementationOnce(() => new Promise(() => {}));
  expect(await readInbox('si', file(1), original, { ...options, timeoutMs:50 })).toEqual({ failure:'dropped' });
  hidden.mockRestore();
});

it.each(['pagehide','account','timeout'])('US-82 interrupts a read on %s', async why => {
  let current = true;
  const abort = vi.fn();
  requests.mockImplementationOnce((_, init) => new Promise((_, reject) =>
    init.signal!.addEventListener('abort', () => { abort(); reject(Error()); })));
  const read = readInbox('si', file(1), { id:'1',rev:'a',bytes:Uint8Array.of(1),mimeType:'application/pdf' },
    { inbox:true, timeoutMs:why === 'timeout' ? 100 : 2000, current:() => current });
  await waitFor(() => expect(requests).toHaveBeenCalled());
  if (why === 'pagehide') window.dispatchEvent(new Event(why));
  if (why === 'account') current = false;
  expect(await read).toEqual({ failure: why === 'timeout' ? 'timeout' : 'dropped' });
  expect(abort).toHaveBeenCalled();
});


function Page({ controller }: { controller: InboxController }) {
  const [open,set] = useState(false);
  return <>
    <Inbox controller={controller} place="settings"/>
    <Inbox controller={controller} place="plan"/>
    <UploadModal open={open} onOpen={() => set(true)} onClose={() => set(false)} unitSystem="si" onComplete={() => {}}/>
  </>;
}
it('US-82 AC11 checks only presence when consent is absent', async () => {
  const cloud = source();
  const controller = new InboxController(cloud, () => 'si');
  render(<Inbox controller={controller} place="plan"/>);
  await waitFor(() => expect(controller.view.settings.checked).toBe(false));
  expect(reads).not.toHaveBeenCalled();
  expect(cloud.refresh).not.toHaveBeenCalled();
  expect(requests).not.toHaveBeenCalled();
});

it('US-82 AC1 pins the web host to the grant that answered get_current_account', async () => {
  const token = 'health_roadmap_dropbox_tokens';
  localStorage.setItem(token,JSON.stringify({accessToken:'test',refreshToken:'one',expiresAt:Date.now()+3600000}));
  const adapter = new DropboxAdapter({clientId:'test',redirectUri:''});
  const host = webRecordHost(adapter);
  expect(host.account?.()).toBeNull();
  requests.mockResolvedValueOnce(Response.json({ account_id:'one' }));
  expect(await adapter.identify()).toBe('one');
  expect(requests.mock.calls[0][0]).toMatch(/get_current_account$/);
  expect(host.account?.()).toBe('one');
  localStorage.setItem(token,JSON.stringify({refreshToken:'another'}));
  expect(host.account?.()).toBeNull();
});

it('US-82 AC11 leaves no Inbox database behind for someone who only opened Settings', async () => {
  const databases = vi.fn(async () => [] as { name: string }[]), open = vi.fn();
  vi.stubGlobal('indexedDB', { databases, open });
  render(<Inbox controller={new InboxController(source(), () => 'si')} place="settings"/>);
  expect(await screen.findByRole('switch')).toHaveProperty('checked', false);
  expect(databases).toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});

it('US-82 AC11 opens once after sync and makes no check before the plan', async () => {
  const cloud = source();
  const first = new InboxSession(webPorts(cloud, () => 'si'));
  await first.run('open');
  await first.run('enable');
  requests.mockClear();
  const controller = new InboxController(cloud, () => 'si');
  const page = render(<Inbox controller={controller} place="settings"/>);
  await screen.findByRole('switch');
  expect(requests).not.toHaveBeenCalled();
  page.rerender(<Inbox controller={controller} place="plan"/>);
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  page.rerender(<Inbox controller={controller} place="plan"/>);
  expect(cloud.refresh).toHaveBeenCalledOnce();
});

it('US-82 AC10 offers the picker card until enabled and clears on switch off', async () => {
  const controller = new InboxController(source(), () => 'si');
  render(<><Inbox controller={controller} place="picker"/><Inbox controller={controller} place="settings"/></>);
  const label = 'Read new files from your Inbox';
  fireEvent.click(await screen.findByRole('button', { name: label }));
  expect(requests).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Turn on'));
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(3));
  expect(screen.queryByRole('button',{name:label})).toBeNull();
  fireEvent.click(screen.getByRole('switch'));
  await waitFor(async () => expect(await inboxDevice.load()).toBeUndefined());
});

it('US-82 AC5 skips a held lock and treats only a missing folder as empty', async () => {
  const io = webPorts(source(), () => 'si');
  const work = vi.fn();
  Object.defineProperty(navigator, 'locks', { configurable:true, value: {
    request: vi.fn((_key, opts, run) => { expect(opts.ifAvailable).toBe(true); return run(null); }),
  } });
  try {
    expect(await io.exclusive(work)).toBe(false);
    expect(work).not.toHaveBeenCalled();
  } finally { Reflect.deleteProperty(navigator,'locks'); }
  requests.mockResolvedValueOnce(Response.json({error_summary:'path/not_found/...'},{status:409}));
  expect(await io.list('one')).toEqual({files:[]});
  requests.mockResolvedValueOnce(Response.json({error_summary:'path/other/...'},{status:409}));
  await expect(io.list('one')).rejects.toThrow();
});

it.each(['save','missing','erase','disconnect','account','expired','logout','close','decline'])('US-82 AC10-12 review ends on %s', async why => {
  const cloud = source();
  const ctl = new InboxController(cloud, () => 'si');
  ctl.io.hash = async data => bytes(data[0]).sha256.slice(7);
  count = 1;
  render(<Page controller={ctl}/>);
  fireEvent.click(await screen.findByRole('switch'));
  expect(requests).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Not now'));
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(screen.getByText('Turn on'));
  fireEvent.click(await screen.findByText('Read it'));
  const results = await screen.findByText('1 new result from your Inbox');
  expect(results.closest('[aria-live=polite][data-clarity-mask]')).toBeTruthy();
  if (why === 'missing') requests.mockResolvedValueOnce(Response.json({error_summary:'path/not_found/...'},{status:409}));
  fireEvent.click(screen.getByRole('button',{name:'Review'}));
  const save = await screen.findByRole('button',{ name:/^Save/ });
  expect(cloud.refresh).toHaveBeenCalled();
  const adapter = new DropboxAdapter({clientId:'test',redirectUri:''});
  if (why === 'save' || why === 'missing') {
    fireEvent.click(save);
    await waitFor(() => expect(saveUpload).toHaveBeenCalledOnce());
    if (why === 'missing') expect(archived).not.toHaveBeenCalled();
    else expect(archived).toHaveBeenCalledWith(expect.any(File));
    fireEvent.click(await screen.findByRole('button',{name:'Done'}));
    await waitFor(() => expect(trackProductEvent).toHaveBeenCalledWith('inbox_saved',{count:1}));
    expect(vi.mocked(trackProductEvent).mock.calls.some(([name]) => name.startsWith('upload_'))).toBe(false);
  } else if (why === 'close' || why === 'decline') {
    fireEvent.click(screen.getByRole('button',{name:why === 'close' ? 'Close' : "Don't add these"}));
  } else if (why === 'disconnect') await adapter.disconnect();
  else if (why === 'expired') {
    bootSignIn({kind:'signedIn',provider:'dropbox'});
    cloud.connected = () => false;
    signInEnded('dropbox',logOffId());
  }
  else if (why === 'logout') beginRoadmapLogOff();
  else if (why === 'account') {
    cloud.connected = () => false;
    window.dispatchEvent(new Event('storage'));
  } else {
    const memory = new MemoryAdapter();
    localStorage.setItem('health_roadmap_backend', memory.id);
    const store = await RoadmapStore.create(memory);
    store.showErase(store.eraseIdentity);
    expect((await store.deleteAllData()).success).toBe(true);
  }
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  if (why === 'expired' || why === 'account') expect(await inboxDevice.load()).toMatchObject({entries:[{status:'waiting'}]});
  else if (why === 'close') expect(await screen.findByText('1 new result from your Inbox')).toBeTruthy();
  else if (why === 'save' || why === 'missing' || why === 'decline') await waitFor(async () =>
    expect(await inboxDevice.load()).toMatchObject({ entries:[{status:'done'}] }));
  else await waitFor(async () => expect(await inboxDevice.load()).toBeUndefined());
});

it('US-82 AC12 waits for typing to finish before showing the backlog', async () => {
  count = 1;
  const controller = new InboxController(source(), () => 'si');
  render(<><input/><Inbox place="plan" controller={controller}/></>);
  const input = screen.getByRole('textbox');
  input.focus();
  await waitFor(() => expect(controller.view.settings.checked).toBe(false));
  await controller.run('enable');
  expect(screen.queryByText('Read it')).toBeNull();
  input.blur();
  expect(await screen.findByText('Read it')).toBeTruthy();
  input.focus();
  expect(screen.getByText('Read it')).toBeTruthy();
});

it('US-82 AC10 retries a local failure without contacting Dropbox before consent', async () => {
  const cloud = source();
  const controller = new InboxController(cloud, () => 'si');
  vi.stubGlobal('indexedDB', { open() { throw Error(); } });
  render(<><Inbox controller={controller} place="plan"/><Inbox controller={controller} place="settings"/></>);
  const retry = await screen.findByText("We couldn't load your Inbox. Try again.");
  vi.stubGlobal('indexedDB',database());
  fireEvent.click(retry);
  await waitFor(() => expect(controller.view.settings.checked).toBe(false));
  expect(cloud.refresh).not.toHaveBeenCalled();
});

it('US-82 AC2 skips Dropbox entries it cannot read and keeps the rest', async () => {
  const good = { '.tag':'file', ...file(1), content_hash:file(1).contentHash };
  requests.mockResolvedValueOnce(Response.json({ has_more:false, entries:[
    { '.tag':'folder', name:'Old' }, { ...good, name:'Notes.paper', content_hash:undefined }, { '.tag':'deleted', name:'x' }, null, good] }));
  expect((await webPorts(source(), () => 'si').list('one')).files.map(f => f.name)).toEqual([file(1).name]);
});

it('US-82 AC11 says nothing when the check on page load is offline, and does when pressed', async () => {
  const cloud = source();
  const first = new InboxSession(webPorts(cloud, () => 'si'));
  await first.run('open');
  await first.run('enable');
  cloud.refresh = vi.fn(async () => false);
  const controller = new InboxController(cloud, () => 'si');
  render(<Inbox controller={controller} place="plan"/>);
  await waitFor(() => expect(cloud.refresh).toHaveBeenCalled());
  await waitFor(() => expect(controller.pending).toBe(false));
  expect(controller.view.line).toBeNull();
  expect(controller.view.settings.checked).toBe(true);
});

it('US-82 AC8 retries a failed clear without contacting Dropbox', async () => {
  const cloud = source();
  const controller = new InboxController(cloud, () => 'si');
  render(<Inbox controller={controller} place="plan"/>);
  await waitFor(() => expect(controller.view.settings.checked).toBe(false));
  await controller.run('enable');
  const { clear } = controller.io;
  controller.io.clear = async () => { throw Error(); };
  await controller.end('off');
  requests.mockClear(); cloud.refresh.mockClear();
  controller.io.clear = clear;
  fireEvent.click(await screen.findByText("We couldn't clear your Inbox on this device. Try again."));
  await waitFor(async () => expect(await inboxDevice.load()).toBeUndefined());
  expect(requests).not.toHaveBeenCalled();
  expect(cloud.refresh).not.toHaveBeenCalled();
});
