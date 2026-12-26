// @vitest-environment jsdom
/** US-09 AC89a: log off is offered wherever a cloud is chosen, and asks about input the record does not hold. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { AddLabTest } from '../src/components/AddLabTest';
import { ValueCell } from '../src/components/MatrixSavedCells';
import { useChatState } from '../src/hooks/useChatState';
import { useListSaves } from '../src/hooks/useListSaves';
import { useUploadFlow } from '../src/hooks/useUploadFlow';
import { BACKEND_KEY, BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY } from '../src/lib/browser-keys';
import { noteCloudPage } from '../src/lib/storage';
import { hasUnfinished } from '../src/lib/unfinished';
import { useMatrixDraft } from '../src/lib/useMatrixDraft';
import { useValuePage } from '../src/lib/useValuePage';
import type { Backend } from './connect';
import { openAboutYou } from '../src/testing/health-tool-harness';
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

describe('US-09 AC89a: each place that holds input before the record does', () => {
  const noop = () => {};
  const type = (box: Element, value: string) => { fireEvent.change(box, { target: { value } }); };
  it.each<[string, () => void]>([
    ['a new blood test', () => { render(<AddLabTest onAdded={noop} />); fireEvent.click(screen.getByText('+ Add a blood test')); type(document.querySelector('input:not([type="date"])')!, '4'); }],
    ['a correction', () => { render(<ValueCell value={4} rowId="r1" pinned={false} onCorrect={async () => 'ok'} />); fireEvent.click(screen.getByRole('button')); type(screen.getByRole('textbox'), '5'); }],
    ['a table draft', () => { localStorage.setItem(BACKEND_KEY, 'dropbox'); noteCloudPage('dropbox'); const { result } = renderHook(() => useMatrixDraft(VITALS_DRAFT_KEY, { onScreen: () => true, rowsUnder: () => ({}) })); act(() => result.current.type([null, 'ldl'], '3')); }],
    ['a table draft another tab stored', () => localStorage.setItem(BT_TIMELINE_DRAFT_KEY, '{}')],
    ['a value page', () => { const { result } = renderHook(() => useValuePage(null as never, { current: null }, noop)); result.current.pageDirty.current = true; }],
    ['a list change on its timer', () => { const { result } = renderHook(() => useListSaves({ screenings: [], patchMedication: noop, patchScreening: noop, patchSupplement: noop, stopSupplement: noop }, noop)); act(() => result.current.handleSupplementChange('zinc', 'Zinc', 5, 'mg')); }],
    ['an upload', () => { server.mode = 'silent'; const { result } = renderHook(() => useUploadFlow({ unitSystem: 'si', onComplete: noop, onClose: noop })); act(() => result.current.pick([new File(['x'], 'a.png')] as never)); }],
    ['a question in the chat box', () => { const { result } = renderHook(() => useChatState({ isLoggedIn: true })); act(() => result.current.actions.handleInputChange('why?')); }],
    ['text a box refused', () => { render(<input aria-invalid />); }],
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
    const page = await openPage('dropbox', async () => {
      const { HealthTool } = await import('../src/components/HealthTool');
      return (_backend, control) => <HealthTool syncControl={() => control} />;
    });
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
