// @vitest-environment jsdom
/** US-09 AC89a: log off is offered wherever a cloud is chosen, and asks about input the record does not hold. */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { AddLabTest } from '../src/components/AddLabTest';
import { ValueCell } from '../src/components/MatrixSavedCells';
import { useChatState } from '../src/hooks/useChatState';
import { useListSaves } from '../src/hooks/useListSaves';
import { useProfileSave } from '../src/hooks/useProfileSave';
import { useUploadFlow } from '../src/hooks/useUploadFlow';
import { BACKEND_KEY, BT_TIMELINE_DRAFT_KEY, pageDraftKey, VITALS_DRAFT_KEY } from '../src/lib/browser-keys';
import { HOST_ROOT, OWN_SCREEN } from '../src/lib/host-page';
import { noteCloudPage } from '../src/lib/storage';
import { hasUnfinished } from '../src/lib/unfinished';
import { useMatrixDraft } from '../src/lib/useMatrixDraft';
import { useValuePage } from '../src/lib/useValuePage';
import type { Backend } from './connect';
import { openAboutYou, showTables } from '../src/testing/health-tool-harness';
import { openSettings } from '../src/testing/settings';
import { readCode } from '../../tests/source-code.mjs';
import { button, click, CLOUDS, freshBrowser, inCloud, NAME, backendOf, openPage, putAway, record, reload, says, server, settle } from './log-off.test-helpers';

vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn(), captureMessage: vi.fn() }, initSentry: vi.fn() }));
vi.mock('../src/lib/server-api', async (original) => ({ ...(await original<object>()), trackProductEvent: vi.fn() }));
vi.mock('./reminders', () => ({ remindersSupported: () => false, clearAutoEnrolBlock: vi.fn() }));
vi.mock('./reminders-control', () => ({ RemindersControl: () => null }));
vi.mock('../src/components/ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('../src/components/ChatSection', () => ({ ChatSection: () => null }));

beforeEach(() => {
  freshBrowser();
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {} }));
  Element.prototype.scrollIntoView = () => {};
});
afterEach(putAway);

const UNFINISHED = "Something you typed or uploaded hasn't been saved. If you log off now, it may be lost.";
const CHANGES = (name: string) => `We couldn't confirm that ${name} has all your changes. If you log off now, any changes held only in this browser will be removed.`;
const ERASE = (name: string) => `We couldn't confirm that your erase reached ${name}. If you log off now, your old record may still be there.`;
const heights = () => (JSON.parse(server.files.get('health-roadmap.json')!.text) as { profile: { heightCm?: number } }).profile.heightCm;

const wholePage = async () => {
  const { HealthTool } = await import('../src/components/HealthTool');
  return (_backend: Backend, control: React.ReactElement) => <HealthTool syncControl={() => control} />;
};

describe('US-09 AC89a: each place that holds input before the record does', () => {
  const noop = () => {};
  const type = (box: Element, value: string) => { fireEvent.change(box, { target: { value } }); };
  it.each<[string, () => void]>([
    ['a new blood test', () => { render(<AddLabTest onAdded={noop} />); fireEvent.click(screen.getByText('+ Add a blood test')); type(document.querySelector('input:not([type="date"])')!, '4'); }],
    ['a correction', () => { render(<ValueCell value={4} rowId="r1" pinned={false} onCorrect={async () => 'ok'} />); fireEvent.click(screen.getByRole('button')); type(screen.getByRole('textbox'), '5'); }],
    ['a table draft', () => { localStorage.setItem(BACKEND_KEY, 'dropbox'); noteCloudPage('dropbox'); const { result } = renderHook(() => useMatrixDraft(VITALS_DRAFT_KEY, { onScreen: () => true, rowsUnder: () => ({}) })); act(() => result.current.type([null, 'ldl'], '3')); }],
    ['a table draft another tab stored', () => localStorage.setItem(BT_TIMELINE_DRAFT_KEY, '{}')],
    ['a blood-test draft a page stored under its own key', () => localStorage.setItem(pageDraftKey(BT_TIMELINE_DRAFT_KEY, 'one'), '{}')],
    ['a vitals draft a page stored under its own key', () => localStorage.setItem(pageDraftKey(VITALS_DRAFT_KEY, 'one'), '{}')],
    ['a value page', () => { const { result } = renderHook(() => useValuePage(null as never, { current: null }, noop)); result.current.pageDirty.current = true; }],
    ['a list change on its timer', () => { const { result } = renderHook(() => useListSaves({ screenings: [], patchMedication: noop, patchScreening: noop, patchSupplement: noop, stopSupplement: noop }, noop)); act(() => result.current.handleSupplementChange('zinc', 'Zinc', 5, 'mg')); }],
    ['an upload', () => { server.mode = 'silent'; const { result } = renderHook(() => useUploadFlow({ unitSystem: 'si', onComplete: noop, onClose: noop })); act(() => result.current.pick([new File(['x'], 'a.png')] as never)); }],
    ...['reviewing', 'saving', 'saveFailed'].map((phase): [string, () => void] => [`an upload ${phase}`, () => { const { result } = renderHook(() => useUploadFlow({ unitSystem: 'si', onComplete: noop, onClose: noop }));
      result.current.live.current = { ...result.current.upload, phase: phase === 'reviewing' ? 'open' : phase, files: [{ status: { s: 'known' } }] } as never; }]),
    ...(['weightKg', 'psa'] as const).map((field): [string, () => void] => [`${field} on the form`, () => { const inputs = { [field]: 3 }; renderHook(() => useProfileSave({ inputs, inputsRef: { current: inputs }, setInputs: noop, loaded: false, onSettled: noop, writeRefused: noop, units: { pending: () => undefined, saved: noop } })); }]),
    ['a chat question being answered', () => { server.mode = 'silent'; const { result } = renderHook(() => useChatState({ isLoggedIn: true })); act(() => result.current.actions.handleInputChange('why?')); act(() => void result.current.actions.handleSend()); expect(result.current.state).toMatchObject({ inputText: '', isLocalSender: true }); }],
    ['a question in the chat box', () => { const { result } = renderHook(() => useChatState({ isLoggedIn: true })); act(() => result.current.actions.handleInputChange('why?')); }],
    ['text a box on the page refused', () => { render(<div id={HOST_ROOT.tool}><input aria-invalid /></div>); }],
    ['text a box in a dialog of ours refused', () => { render(<dialog data-clarity-mask="true"><input aria-invalid /></dialog>); }],
  ])('%s', (_name, hold) => {
    expect(hasUnfinished()).toBe(false);
    hold();
    expect(hasUnfinished()).toBe(true);
    cleanup();
    localStorage.clear();
    expect(hasUnfinished()).toBe(false);
  });

  it('a height still on its timer: the question names it, and the page that closes after "Log off anyway" does not save it', async () => {
    server.put('health-roadmap.json', JSON.stringify({ ...record(80), profile: { heightCm: 170, sex: 'male', birthYear: 1980, birthMonth: 1, unitSystem: 'si', updatedAt: '2026-12-01T10:00:00.000Z', lamport: 1 } }));
    const page = await openPage('dropbox', wholePage);
    await settle();
    const { hasUnfinished: waits } = await import('../src/lib/unfinished'); // this page's
    expect(waits()).toBe(false); // a loaded record holds nothing unfinished
    const height = async (value: string) => { openAboutYou(); type(document.getElementById('heightCm')!, value); };
    await height('17'); // out of range, so no timer will save it
    await page.logOff();
    expect(says()).toEqual([UNFINISHED]);
    await click('Stay');
    await height('171');
    expect(waits()).toBe(true);
    await settle(2_000);
    expect(waits()).toBe(false);
    await height('178');
    act(() => page.notice.openBackendPicker());
    fireEvent.click(button('Log off this device')!);
    fireEvent.click(button('Log off')!);
    for (let i = 0; i < 150 && !button('Stay'); i++) await act(async () => { await new Promise<void>((done) => setImmediate(done)); });
    expect(says()).toEqual([UNFINISHED]);
    reload.mockImplementation(() => { for (const name of ['beforeunload', 'pagehide']) window.dispatchEvent(new Event(name)); vi.clearAllTimers(); });
    await click('Log off anyway');
    await settle(5_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(heights()).toBe(171);
  });
});

describe.each(CLOUDS)('US-09 AC89a: a page that could not read %s', (cloud) => {
  it('offers log off, always asks, and names an erase this browser holds', async () => {
    localStorage.setItem('health_roadmap_file_v2', JSON.stringify({ ...record(), meta: { ...record().meta, eraseEpoch: 1, erasedAt: '2026-12-02T10:00:00.000Z' } }));
    server.put('health-roadmap.json', JSON.stringify(record(80)));
    server.mode = 'offline';
    const page = await openPage(cloud);
    await page.type(91);
    server.mode = 'ok';
    await page.logOff();
    expect(says()).toEqual([ERASE(NAME[backendOf(cloud)]), CHANGES(NAME[backendOf(cloud)])]);
    expect(reload).not.toHaveBeenCalled();
    await click('Log off anyway');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(inCloud()).toBe('80');
    expect(localStorage.getItem('health_roadmap_file_v2')).toBeNull();
    expect(localStorage.getItem('health_roadmap_backend')).toBeNull();
  });
});

it.each(CLOUDS)('US-09 AC89a: on %s, a form filled in and saved logs off with no question', async (cloud) => {
  server.put('health-roadmap.json', JSON.stringify(record()));
  const page = await openPage(cloud, wholePage);
  await settle();
  for (const [id, value] of [['heightCm', '171'], ['weightKg', '91']]) {
    const box = document.getElementById(id)!;
    fireEvent.change(box, { target: { value } });
    fireEvent.blur(box);
  }
  await settle(2_000);
  await page.logOff();
  await settle();
  expect(says()).toEqual([]);
  expect(reload).toHaveBeenCalledTimes(1);
  expect([heights(), inCloud()]).toEqual([171, '91']);
});

describe('US-09 AC89a: a box in error counts only on our own screens', () => {
  const ROOT = join(__dirname, '..');
  const sources = ['src', 'standalone'].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true }).map((file) => `${dir}/${file}`))
    .filter((file) => file.endsWith('.tsx') && !/\.test|\/testing\//.test(file)).map((file) => ({ file, code: readCode(join(ROOT, file)) }));
  const files = (pattern: RegExp) => sources.filter(({ code }) => pattern.test(code)).map(({ file }) => file).sort();

  it('every place that can put a box in error is known', () => {
    expect(files(/aria-invalid'?\s*[=:]/)).toEqual([
      // Drawn in place, inside the tool's root. The sheets' native dialogs too.
      ...['AddLabTest', 'BpInputCell', 'HeightField', 'NumericInputCell', 'PlanPdf', 'RecordSheets', 'SupplementsSection'].map((name) => `src/components/${name}.tsx`),
      'src/components/UploadListRow.tsx', // the upload window's portal
      'src/components/ValuePage.tsx', 'src/components/form-kit.tsx',
      'src/widgets/BloodPressure.tsx', 'src/widgets/WaistToHeight.tsx', // their theme blocks write the mask
    ]);
  });

  it('every portal to the body carries the mark, or holds no such box', () => {
    const portals = sources.filter(({ code }) => /createPortal\(/.test(code) && /document\.body/.test(code));
    expect(portals.length).toBeGreaterThan(6);
    expect(portals.filter(({ code }) => !code.includes('data-clarity-mask="true"')).map(({ file }) => file)).toEqual([
      'src/components/FloatingChat.tsx', // its ChatSection carries the mark
    ]);
  });

  it.each([['a computer', true], ['a phone', false]])('every box the whole page puts in error is on our own screen, on %s, with no root id', async (_name, wide) => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width') === wide, media: q, addEventListener() {}, removeEventListener() {} }));
    server.put('health-roadmap.json', JSON.stringify(record()));
    await openPage('dropbox', wholePage);
    await settle();
    const refused = new Set<string>();
    const sweep = () => {
      for (const box of document.querySelectorAll<HTMLInputElement>('input:not([type]), input[type="text"]')) {
        fireEvent.change(box, { target: { value: '99999' } });
        fireEvent.blur(box);
        for (const bad of document.querySelectorAll('[aria-invalid="true"]')) {
          refused.add(bad.id || bad.className);
          expect(bad.closest(OWN_SCREEN), bad.outerHTML).not.toBeNull();
        }
      }
    };
    expect(document.getElementById(HOST_ROOT.tool)).toBeNull();
    sweep();
    openAboutYou();
    showTables();
    sweep();
    expect([...refused]).toEqual(expect.arrayContaining(['heightCm', 'weightKg']));
    expect((await import('../src/lib/unfinished')).hasUnfinished()).toBe(true);
  });

  it.each([
    ['on the page', '<form class="newsletter"><input type="email" aria-invalid="true"></form>'],
    ['in a dialog', '<dialog open><form class="newsletter"><input type="email" aria-invalid="true"></form></dialog>'],
  ])("the shop theme's newsletter box in error %s brings no question", async (_name, html) => {
    const theme = document.createElement('div');
    theme.innerHTML = html;
    document.body.append(theme);
    try {
      const page = await openPage('dropbox', wholePage);
      await settle();
      await page.logOff();
      await settle();
      expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(1);
      expect(says()).toEqual([]);
      expect(reload).toHaveBeenCalledTimes(1);
    } finally { theme.remove(); }
  });
});

describe('US-09 AC89a: the panel of a cloud this page cannot use has its own log off', () => {
  const inPanel = () => [...document.querySelectorAll<HTMLButtonElement>('.hr-sync-more button')].find((b) => b.textContent === 'Log off this device')!;
  const stepShown = () => document.querySelector('dialog h2')?.textContent;

  it.each([['ended while the page was open', 'ok'], ['was refused at load', 'refused'], ['had no answer at load', 'offline']] as const)('the sign-in %s: asked, "Stay", and log off again from the page', async (_name, mode) => {
    server.mode = mode;
    await openPage('dropbox', wholePage);
    if (mode === 'ok') { server.mode = 'refused'; const { signInEnded } = await import('../src/storage/sign-in-state'); act(() => signInEnded('dropbox', null)); }
    openSettings();
    const { runMove } = await import('./switch-flow');
    await act(() => runMove({ type: 'start', to: 'local', step: 'list' }, async () => { throw new Error('an older failure'); }));
    fireEvent.click(inPanel());
    expect([stepShown(), document.activeElement?.textContent]).toEqual(['Log off this device?', 'Log off this device?']);
    expect(document.querySelector('dialog .hr-sync-error')).toBeNull();
    await click('← Back');
    expect([stepShown(), document.activeElement]).toEqual([undefined, inPanel()]);
    await click('Log off this device');
    await click('Log off');
    expect(says()).toEqual([CHANGES('your Dropbox')]);
    await click('Stay');
    expect([stepShown(), document.activeElement]).toEqual([undefined, inPanel()]);
    await click('Log off this device');
    await click('Log off');
    expect(reload).not.toHaveBeenCalled();
    await click('Log off anyway');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(BACKEND_KEY)).toBeNull();
  });

  it('a sign-in found ended by the log-off itself: "Stay" puts the focus on the panel\'s log off, and it works', async () => {
    await openPage('dropbox', wholePage);
    openSettings();
    server.mode = 'refused';
    const real = Date.now;
    vi.spyOn(Date, 'now').mockImplementation(() => real() + 9.1e6); // the access token is over, so the check asks for a new one and is refused
    button('Dropbox')!.focus();
    await click('Dropbox');
    await click('Log off this device');
    await click('Log off');
    expect(says()).toEqual([CHANGES('your Dropbox')]);
    await click('Stay');
    expect([stepShown(), document.activeElement]).toEqual([undefined, inPanel()]);
    await click('Log off this device');
    await click('Log off');
    await click('Log off anyway');
    expect(reload).toHaveBeenCalledTimes(1);
  });
});

it('US-09 AC89a: the panel\'s log off, pressed while an erase is reading the cloud, asks at once and sends no save', async () => {
  const page = await openPage('dropbox');
  await page.type(91);
  const [real, sent] = [fetch, [] as string[]];
  let held = false; // the erase's first request is never answered; every later one is
  vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
    if (held) { sent.push(String(args[0])); return real(...args); }
    held = true;
    return new Promise(() => {});
  });
  void page.data.deleteUserData();
  await settle();
  expect(held).toBe(true);
  const { signInEnded } = await import('../src/storage/sign-in-state');
  act(() => signInEnded('dropbox', null));
  sent.length = 0;
  expect(document.querySelector('.hr-sync-more')!.contains(button('Log off this device')!)).toBe(true);
  await page.logOff();
  expect(says()).toEqual([ERASE('your Dropbox'), CHANGES('your Dropbox')]); // no time has passed
  reload.mockImplementation(() => page.data.flushRoadmapStoreSync()); // closing the page saves
  await click('Log off anyway');
  await settle(60_000);
  expect(reload).toHaveBeenCalledTimes(1);
  expect([sent, inCloud(), localStorage.getItem('health_roadmap_file_v2')]).toEqual([[], '80', null]);
});

describe('US-09 AC89a: the other screens that offer log off', () => {
  const Crash = (): never => { throw new Error('render crash (test)'); };
  const crashed = async () => { const { CrashBoundary } = await import('./crash-screen'); return (backend: Backend) => <CrashBoundary backend={backend}><Crash /></CrashBoundary>; };
  const asked = () => [...document.querySelectorAll('.hr-modal-sub')].map((p) => p.textContent).slice(1);

  it.each([['a signed-in cloud', 'ok'], ['a cloud that did not answer at load', 'offline'], ['a sign-in refused at load', 'refused']] as const)('the crash screen, on %s', async (_name, mode) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.put('health-roadmap.json', JSON.stringify(record(80)));
    server.mode = mode;
    await openPage('dropbox', crashed);
    await click('Log off this device');
    await click('Log off');
    expect(asked()).toEqual([CHANGES('your Dropbox')]);
    await click('Log off anyway');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('health_roadmap_backend')).toBeNull();
  });

  it('a sign-in that ends while the page is open keeps log off', async () => {
    const page = await openPage('dropbox');
    server.mode = 'refused';
    const { signInEnded } = await import('../src/storage/sign-in-state');
    act(() => signInEnded('dropbox', null));
    await page.logOff();
    expect(says()).toEqual([CHANGES('your Dropbox')]);
    await click('Log off anyway');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a record that did not load: log off asks, and a wipe the browser refused can be pressed again', async () => {
    localStorage.setItem('health_roadmap_backend', 'dropbox');
    const { LoadFailureLogOff } = await import('./crash-screen');
    render(<LoadFailureLogOff />);
    expect(document.activeElement).toBe(document.body);
    for (const leave of ['← Back', 'Stay']) {
      await click('Log off this device');
      expect(document.activeElement?.textContent).toBe('Log off this device?');
      if (leave === 'Stay') await click('Log off');
      await click(leave);
      expect(document.activeElement).toBe(button('Log off this device'));
    }
    await click('Log off this device');
    await click('Log off');
    expect(asked()).toEqual([CHANGES('your Dropbox')]);
    const remove = Storage.prototype.removeItem;
    const refuse = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key) { if (key !== 'hr_vid') remove.call(this, key); });
    localStorage.setItem('hr_vid', 'synthetic');
    await click('Log off anyway');
    expect(document.querySelector('.hr-sync-error')!.textContent).toContain('please retry');
    refuse.mockRestore();
    expect(localStorage.getItem('health_roadmap_backend')).toBeNull(); // the choice is gone, the retry is not
    await click('Log off');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a record that did not load: the step opens with no line from an older failure', async () => {
    localStorage.setItem('health_roadmap_backend', 'dropbox');
    const { LoadFailureLogOff } = await import('./crash-screen');
    const { getSwitchFlow, runMove } = await import('./switch-flow');
    render(<LoadFailureLogOff />);
    const fail = () => act(() => runMove({ type: 'start', to: 'local', step: 'list' }, async () => { throw new Error('an older failure, please retry'); }));
    await fail();
    await click('Log off this device');
    expect([button('Log off') !== undefined, document.querySelector('.hr-sync-error')]).toEqual([true, null]);
    await fail(); // a failure with the step open still shows, until the step is opened again
    expect(document.querySelector('.hr-sync-error')?.textContent).toBe('an older failure, please retry');
    await click('← Back');
    await click('Log off this device');
    expect([document.querySelector('.hr-sync-error'), getSwitchFlow()]).toEqual([null, expect.objectContaining({ kind: 'idle', error: null })]);
  });

  it('a record with no cloud gets no log off, on any of them', async () => {
    const { LoadFailureLogOff } = await import('./crash-screen');
    const { SyncControl } = await import('./sync-control');
    const { openBackendPicker } = await import('../src/lib/storage-notice');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<><LoadFailureLogOff /><SyncControl backend="local" hasData />{(await crashed())('local')}</>);
    act(() => openBackendPicker());
    expect(button('This browser only') ?? document.querySelector('dialog .hr-opt-local')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/log off/i);
  });
});
