// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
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
import { database } from './__fixtures__/inbox-database';
import { webRecordHost } from './web-record-host';
import { DropboxAdapter } from './dropbox';
import { trackProductEvent } from '../lib/server-api';
import { saveUpload } from '../lib/roadmap-data';
import { readInbox } from '../lib/upload-effects';

vi.mock('../lib/build-flags', () => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));
vi.mock('../lib/server-api', async original => ({ ...await original<object>(), trackProductEvent: vi.fn() }));
const archived = vi.hoisted(() => vi.fn());
vi.mock('../lib/roadmap-data', () => ({
  getLpaUnit: () => null, recordFileSync: () => record, getDocumentArchiveMode: () => 'cloud', getShownErase: () => '[0,null]', saveUpload: vi.fn<typeof saveUpload>(async (engine, s, now, io, person) => {
    const out = await engine.uploadSave(s, record, now, true, { ...io, stopped: () => false,
      write: async (_, original) => archived(await original()) }, person);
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

let count = 0, withFit = false;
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
  if (data?.inbox) return Response.json({ success: true, data: { ...result.extraction,
    ...(withFit && { stoolTests: [{ name: 'FIT', result: 'Negative', day: '2024-06-01', previous: false, unit: '', flag: '', range: '', symptoms: '' }] }), reportDate: DAY, values: [core()] } });
  throw Error();
});
beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  withFit = false;
  count = 0; localStorage.clear(); localStorage.setItem('health_roadmap_backend','dropbox');
  vi.stubGlobal('indexedDB', database());
  vi.stubGlobal('fetch', requests);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => { cleanup(); resetSignIn(); vi.unstubAllGlobals(); });
const source = () => {
  let current: typeof record = { ...record, profile: { updatedAt: record.profile.updatedAt } };
  return {
    account: () => 'one' as string | null, token: async () => 'test', record: () => current,
    write: (inbox: boolean) => { current = { ...current, profile: { ...current.profile, inbox } }; return true; },
    setting: () => current.profile.inbox, refresh: vi.fn(async () => true), identify: async () => 'one', connected: () => true,
  };
};
it('US-82 AC2 lists the whole Inbox tree and continues with just the cursor', async () => {
  const io = webPorts(source(), () => 'si');
  const page = await io.list('one');
  await io.list('one', page.cursor);
  expect(requests.mock.calls.filter(([url]) => url.includes('/list_folder'))
    .map(([, init]) => JSON.parse(String(init.body)))).toEqual([{ path: '/Inbox', recursive: true }, { cursor: 'next' }]);
});

it.each(cases.checks)('US-82 AC11 web $name', async c => {
  const cloud = source();
  const io = webPorts(cloud, () => 'si');
  io.hash = async data => bytes(data[0]).sha256.slice(7);
  const session = new InboxSession(io);
  cloud.write(true);
  if (c.known) cloud.record = () => known;
  if (c.failWrite) io.store = (b, rev) => {
    if (b.kind === 'listed' && b.entries.some(e => e.status === 'waiting')) throw Error();
    return inboxDevice.store(b, rev);
  };
  count = c.files;
  const next = c.parallel ? new InboxSession(io) : session;
  const run = next.run('open');
  if (c.parallel) await next.run('open');
  await run;
  const v = inboxView(next.snapshot);
  expect(v.results?.count ?? 0).toBe(c.waiting);
  expect(requests.mock.calls.filter(([,init]) => String(init.body).includes('"inbox":true'))).toHaveLength(c.reads);
});
it('US-82 AC8 compares revisions and clears only matching consent', async () => {
  const b = { account:'one', erase:'a', revision:'r', kind:'listed' as const, entries:[] };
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
  const options = { permitted: async () => true, inbox:true as const, timeoutMs:2000, current:() => true };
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
    { permitted: async () => true, inbox:true, timeoutMs:why === 'timeout' ? 100 : 2000, current:() => current });
  await waitFor(() => expect(requests).toHaveBeenCalled());
  if (why === 'pagehide') window.dispatchEvent(new Event(why));
  if (why === 'account') current = false;
  expect(await read).toEqual({ failure: why === 'timeout' ? 'timeout' : 'dropped' });
  expect(abort).toHaveBeenCalled();
});


type Parts = Pick<typeof import('../components/Inbox') & typeof import('../components/UploadModal'), 'Inbox' | 'UploadModal'>;
function Page({ controller, parts: { Inbox, UploadModal } }: { controller: InboxController; parts: Parts }) {
  const [open,set] = useState(false);
  return <>
    <Inbox controller={controller} place="settings"/>
    <Inbox controller={controller} place="plan"/>
    <UploadModal age={60} open={open} onOpen={() => set(true)} onClose={() => set(false)} unitSystem="si" onComplete={() => {}}/>
  </>;
}
it('US-82 AC11 lists an empty folder quietly', async () => {
  const controller = new InboxController(source(), () => 'si');
  const page = render(<Inbox controller={controller} place="plan"/>);
  await waitFor(() => expect(controller.phase).toBe('quiet'));
  expect(requests).toHaveBeenCalledTimes(2);
  expect(page.container.childNodes).toHaveLength(0);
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
  expect(await screen.findByRole('switch')).toHaveProperty('checked', true);
  expect(databases).not.toHaveBeenCalled();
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

it('US-82 AC10 shows the picker line only while on and asks again from Settings', async () => {
  const controller = new InboxController(source(), () => 'si');
  render(<><Inbox controller={controller} place="picker"/><Inbox controller={controller} place="settings"/></>);
  expect(screen.getByText(/You can also put/)).toBeTruthy();
  fireEvent.click(screen.getByRole('switch'));
  await waitFor(() => expect(screen.queryByText(/You can also put/)).toBeNull());
  fireEvent.click(screen.getByRole('switch'));
  fireEvent.click(await screen.findByText('Agree'));
  await waitFor(() => expect(controller.phase).toBe('idle'));
  expect(screen.getByText(/You can also put/)).toBeTruthy();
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
  expect(await io.list('one')).toEqual({files:[], missing:true});
  requests.mockResolvedValueOnce(Response.json({error_summary:'path/other/...'},{status:409}));
  await expect(io.list('one')).rejects.toThrow();
});

/** A page of its own for the log-off, which stops the writes of the page it ran on for good (US-09 AC2c). */
async function ownPage() {
  vi.resetModules();
  onTestFinished(() => { vi.resetModules(); });
  return { ...await import('./web-inbox'), ...await import('../components/Inbox'), ...await import('../components/UploadModal') };
}

it.each(['save','fit','missing','erase','disconnect','account','expired','logout','close','decline'])('US-82 AC10-12 review ends on %s', async why => {
  withFit = why === 'fit'; // US-13 AC30
  const cloud = source();
  const page = why === 'logout' ? await ownPage() : { InboxController, Inbox, UploadModal };
  const ctl = new page.InboxController(cloud, () => 'si');
  ctl.io.hash = async data => bytes(data[0]).sha256.slice(7);
  count = 1;
  render(<Page controller={ctl} parts={page}/>);
  fireEvent.click(await screen.findByText('Agree'));
  const results = await screen.findByText('1 new file from your Inbox');
  expect(results.closest('[aria-live=polite][data-clarity-mask]')).toBeTruthy();
  if (why === 'missing') requests.mockResolvedValueOnce(Response.json({error_summary:'path/not_found/...'},{status:409}));
  fireEvent.click(screen.getByRole('button',{name:'Review'}));
  const save = await screen.findByRole('button',{ name:/^Save/ });
  expect(cloud.refresh).toHaveBeenCalled();
  const adapter = new DropboxAdapter({clientId:'test',redirectUri:''});
  if (withFit || why === 'save' || why === 'missing') {
    fireEvent.click(save);
    await waitFor(() => expect(saveUpload).toHaveBeenCalledOnce());
    if (why === 'missing') expect(archived).not.toHaveBeenCalled();
    else expect(archived).toHaveBeenCalledWith(expect.any(File));
    fireEvent.click(await screen.findByRole('button',{name:'Done'}));
    await waitFor(() => expect(trackProductEvent).toHaveBeenCalledWith('inbox_saved', withFit ? { count: 2, screeningsOffered: 1, screeningsSaved: 1 } : {count:1}));
    expect(vi.mocked(trackProductEvent).mock.calls.some(([name]) => name.startsWith('upload_'))).toBe(false);
  } else if (why === 'close' || why === 'decline') {
    fireEvent.click(screen.getByRole('button',{name:why === 'close' ? 'Close' : "Don't add these"}));
  } else if (why === 'disconnect') await adapter.disconnect();
  else if (why === 'expired') {
    bootSignIn({kind:'signedIn',provider:'dropbox'});
    cloud.connected = () => false;
    signInEnded('dropbox',logOffId());
  }
  else if (why === 'logout') (await import('./web-record-host')).beginRoadmapLogOff();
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
  else if (why === 'close') expect(await screen.findByText('1 new file from your Inbox')).toBeTruthy();
  else if (withFit || why === 'save' || why === 'missing' || why === 'decline') await waitFor(async () =>
    expect(await inboxDevice.load()).toMatchObject({ entries:[{status:'done'}] }));
  else await waitFor(async () => expect(await inboxDevice.load()).toBeUndefined());
});

it.each(['typing', 'dialog'])('US-82 AC12 waits for %s and asks once', async why => {
  count = 1;
  const controller = new InboxController(source(), () => 'si');
  const page = render(<><input/>{why === 'dialog' && <dialog open/>}<Inbox place="plan" controller={controller}/></>);
  const input = screen.getByRole('textbox');
  if (why === 'typing') input.focus();
  await waitFor(() => expect(controller.view.ask).toBe(true));
  expect(screen.queryByText('Agree')).toBeNull();
  input.blur();
  page.rerender(<><input/>{false}<Inbox place="plan" controller={controller}/></>);
  fireEvent.click(await screen.findByText('Not now'));
  await waitFor(() => expect(controller.phase).toBe('off'));
  page.rerender(<Inbox place="plan" controller={controller}/>);
  expect(screen.queryByText('Agree')).toBeNull();
  expect(requests).toHaveBeenCalledTimes(2);
});

it.each(['Not now', 'Escape', 'Agree'])('US-14 AC15 the question opened by the Settings switch gives it the focus back on %s', async how => {
  const cloud = source();
  cloud.write(false);
  const controller = new InboxController(cloud, () => 'si');
  render(<><button>Earlier</button><Inbox place="settings" controller={controller}/></>);
  screen.getByText('Earlier').focus();
  fireEvent.click(screen.getByRole('switch')); // Safari's click moves no focus to it
  const agree = await screen.findByText('Agree');
  if (how === 'Escape') fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
  else fireEvent.click(how === 'Agree' ? agree : screen.getByText(how));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(screen.getByRole('switch'));
});

it('US-14 AC15 a question that opened by itself returns to the place the person was at', async () => {
  count = 1;
  render(<><button>Reading here</button><Inbox place="plan" controller={new InboxController(source(), () => 'si')}/></>);
  screen.getByText('Reading here').focus();
  const no = await screen.findByText('Not now');
  no.focus();
  fireEvent.click(no);
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.activeElement).toBe(screen.getByText('Reading here'));
});

it('US-82 AC12 ignores a closed dialog a shop theme keeps in the page', async () => {
  count = 1;
  const shown = Element.prototype.checkVisibility;
  Element.prototype.checkVisibility = function () { return !this.closest('.theme'); };
  try {
    const controller = new InboxController(source(), () => 'si');
    render(<><div className="theme" role="dialog" aria-modal="true">Search</div><Inbox place="plan" controller={controller}/></>);
    expect(await screen.findByText('Agree')).toBeTruthy();
  } finally { Element.prototype.checkVisibility = shown; }
});

it('US-82 AC14 the switch shows the answer in the record while offline', async () => {
  const cloud = source();
  cloud.write(false);
  cloud.refresh.mockResolvedValue(false);
  const controller = new InboxController(cloud, () => 'si');
  render(<Inbox controller={controller} place="settings"/>);
  await controller.auto();
  window.dispatchEvent(new Event('storage'));
  expect(screen.getByRole('switch')).toHaveProperty('checked', false);
  fireEvent.click(screen.getByRole('switch'));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', "We couldn't load your Inbox. Try again.");
  expect(screen.getByRole('switch')).toHaveProperty('checked', false);
});

it('US-82 AC10 retries a local failure without contacting Dropbox before consent', async () => {
  const cloud = source();
  const controller = new InboxController(cloud, () => 'si');
  vi.stubGlobal('indexedDB', { open() { throw Error(); } });
  render(<><Inbox controller={controller} place="plan"/><Inbox controller={controller} place="settings"/></>);
  const retry = await screen.findByRole('button', { name: "We couldn't load your Inbox. Try again." });
  vi.stubGlobal('indexedDB',database());
  fireEvent.click(retry);
  await waitFor(() => expect(controller.phase).toBe('quiet'));
  expect(cloud.refresh).toHaveBeenCalledTimes(2);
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
  await waitFor(() => expect(controller.phase).toBe('quiet'));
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

it('US-82 AC14 a known off record hides the picker even before the plan mounts', async () => {
  const cloud = source();
  cloud.write(false);
  const controller = new InboxController(cloud, () => 'si');
  render(<><Inbox place="settings" controller={controller}/><Inbox place="picker" controller={controller}/></>);
  expect(screen.queryByText(/You can also put/)).toBeNull();
  fireEvent.click(screen.getByRole('switch'));
  expect(await screen.findByText('Agree')).toBeTruthy();
  expect(requests).not.toHaveBeenCalled();
});

it('US-82 AC5 rechecks the device list after conversion before sending', async () => {
  const permitted = vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  const original = { id:'1', rev:'a', bytes:Uint8Array.of(1), mimeType:'application/pdf' };
  expect(await readInbox('si', file(1), original, { inbox:true, timeoutMs:2000, current:() => true, permitted }))
    .toEqual({ failure:'dropped' });
  expect(permitted).toHaveBeenCalledTimes(2);
  expect(requests).not.toHaveBeenCalled();
});
