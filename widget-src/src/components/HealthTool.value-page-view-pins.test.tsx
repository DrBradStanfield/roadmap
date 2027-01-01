// @vitest-environment jsdom
/**
 * Pins for My data's view state (lib/useValuePage, US-62 AC10, AC11, US-16 AC2):
 * the paths the value-page and table tests elsewhere leave open, written
 * against main before the view became one union. A phone: rows, a value page
 * over them, the table under them, a chat edit that reveals a cell.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEditTarget } from '../hooks/useChatState';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { ProposedEdit } from '@roadmap/health-core/chat-edits';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { openRecordSheet } from '../testing/record-sheet';
import { saveScreening, addMeasurement, flushRoadmapStore, initRoadmapStore, saveChangedMeasurements, getShownErase } from '../lib/roadmap-data';

import { aboutPage } from '@roadmap/health-core/library/catalogue';
import { trackProductEvent } from '../lib/server-api';
import { openSettings, settingsShown } from '../testing/settings';
import { DRAFTS_CLEARED_EVENT } from '../lib/storage';

const chat = vi.hoisted(() => ({ proposeEdit: null as null | ((edits: ProposedEdit[]) => void) }));
vi.mock('../lib/build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({
  ...(await original<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({
  ChatEmbed: ({ onProposeEdit }: { onProposeEdit: ChatEditTarget }) => {
    chat.proposeEdit = (edits) => onProposeEdit.take(edits, onProposeEdit.ask(), true); // asked and answered at once
    return null;
  },
}));
import { HealthTool } from './HealthTool';

beforeEach(async () => {
  localStorage.clear(); sessionStorage.clear();
  chat.proposeEdit = null;
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
  vi.stubGlobal('scrollTo', vi.fn());
  Element.prototype.scrollIntoView = () => {};
  await initRoadmapStore(new LocalStorageAdapter());
});
afterEach(async () => {
  cleanup();
  // jsdom keeps one history for the file: let a pending back land, then start the next test on a plain entry.
  await new Promise(r => setTimeout(r, 20));
  history.replaceState(null, '');
  await flushRoadmapStore();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

type View = ReturnType<typeof render>;
async function renderTool(): Promise<View> {
  await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1975, birthMonth: 5, unitSystem: 'si' }, {}, getShownErase());
  await addMeasurement('weight', 82, '2026-09-01', getShownErase());
  await addMeasurement('ldl', 3.0, '2026-09-01', getShownErase());
  await flushRoadmapStore();
  const view = render(<HealthTool />);
  await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
  await waitFor(() => expect(row(view, 'LDL cholesterol')).toBeTruthy());
  return view;
}
const row = (view: View, name: string) =>
  [...view.container.querySelectorAll<HTMLButtonElement>('.md-row')].find(b => b.querySelector('.md-row-label')?.textContent === name)!;
const page = (view: View) => view.container.querySelector<HTMLElement>('.mh-page-host .md-page');
const table = (view: View) => view.container.querySelector<HTMLElement>('.md-table')!;
const messages = (view: View) => view.container.querySelector('.md-panel-messages')!.textContent;
const chatLdl = () => act(() => chat.proposeEdit!([{ kind: 'field', field: 'ldlC', displayValue: 3.2, unitSystem: 'si', date: null }]));

it.each([[12, false], [50, true]])('US-07 AC6: at %i the page asks for an email: %s', async (age, asked) => {
  await saveChangedMeasurements({ sex: 'female', heightCm: 150, birthYear: new Date().getFullYear() - age, birthMonth: 1, unitSystem: 'si' }, {}, getShownErase());
  await addMeasurement('weight', 45, '2026-09-01', getShownErase());
  const view = render(<HealthTool remindersSection={<p>Reminders</p>}/>);
  await waitFor(() => expect(row(view, 'Weight')).toBeTruthy());
  openSettings(view.container);
  expect([!!view.container.querySelector('input[type=email]'), !!view.queryByText('Reminders')]).toEqual([asked, asked]);
});

it.each(['chat reveal', 'tab switch', 'erase or log-off'])('US-77 AC48 PSA draft and Prostate sheet on %s', async reason => {
  await saveScreening('prostate_discussion', 'will_screen', getShownErase());
  await addMeasurement('psa', 6.5, '2026-09-01', getShownErase());
  const view = await renderTool();
  const sheet = openRecordSheet(view, /prostate/i);
  fireEvent.click(sheet.getByText(/6\.5 ng\/mL/));
  expect(page(view)).toBeTruthy();
  const input = within(page(view)!).getByLabelText(/Value/) as HTMLInputElement;
  fireEvent.change(input, { target: { value: '3.7' } });
  if (reason === 'tab switch') {
    fireEvent.click(view.getByRole('tab', { name: 'Chat' }));
    fireEvent.click(view.getByRole('tab', { name: 'My health' }));
    expect(input.isConnected && input.value).toBe('3.7');
    expect(history.state?.hrValuePage).toBe('s2');
    fireEvent.change(input, { target: { value: '' } });
    act(() => history.back());
    await waitFor(() => expect(sheet.getByText(/6\.5 ng\/mL/)).toBe(document.activeElement));
    act(() => history.back());
    await waitFor(() => expect(view.container.querySelector('dialog.mh-sheet') === null).toBe(true));
    expect(history.state?.hrValuePage).toBeFalsy();
    return;
  }
  if (reason === 'chat reveal') chatLdl();
  else act(() => { window.dispatchEvent(new Event(DRAFTS_CLEARED_EVENT)); });
  await waitFor(() => expect(page(view)).toBeNull());
  expect(view.container.querySelector('dialog.mh-sheet')).toBeNull();
  await waitFor(() => expect(history.state?.hrValuePage).toBeFalsy());
  if (reason === 'chat reveal') expect(table(view).hidden).toBe(false);
});

describe('US-16 AC2: a chat edit over an open value page', () => {
  it('with nothing typed, the page closes without a word, its history entry goes, and the grid cell shows', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    expect(page(view)).not.toBeNull();
    expect(history.state?.hrValuePage).toBe(true);
    chatLdl();
    await waitFor(() => expect(page(view)).toBeNull());
    await waitFor(() => expect(history.state?.hrValuePage).toBeFalsy());
    expect(table(view).hidden).toBe(false);
    await new Promise(r => setTimeout(r, 50));
    expect(messages(view)!.trim()).toBe(''); // the live region holds a space, never the not-saved line
  });

  it('after the reveal a row press opens its page again; Back returns to the rows with the table shut', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    chatLdl();
    await waitFor(() => expect(page(view)).toBeNull());
    expect(table(view).hidden).toBe(false);
    await new Promise(r => setTimeout(r, 20));
    fireEvent.click(row(view, 'Weight'));
    expect(page(view)).not.toBeNull();
    expect(history.state?.hrValuePage).toBe(true);
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(page(view)).toBeNull());
    expect(table(view).hidden).toBe(true); // the reveal showed it; the press moved on from the reveal
  });

  it('after the reveal "Show as rows" shuts the table, and it stays shut', async () => {
    const view = await renderTool();
    chatLdl();
    await waitFor(() => expect(table(view).hidden).toBe(false));
    fireEvent.click(within(table(view)).getByRole('button', { name: '‹ Show as rows' }));
    expect(table(view).hidden).toBe(true);
    await new Promise(r => setTimeout(r, 20));
    expect(table(view).hidden).toBe(true);
    expect(row(view, 'LDL cholesterol')).toBeTruthy();
  });
});

describe('US-62 AC11: the table is a toggle beside the page', () => {
  it('opened, then a page opened from a row and closed: the table is still shown', async () => {
    const view = await renderTool();
    fireEvent.click(view.getByRole('button', { name: 'All results as a table' }));
    expect(table(view).hidden).toBe(false);
    fireEvent.click(row(view, 'Weight'));
    expect(page(view)).not.toBeNull();
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(page(view)).toBeNull());
    expect(table(view).hidden).toBe(false);
    fireEvent.click(within(table(view)).getByRole('button', { name: '‹ Show as rows' }));
    expect(table(view).hidden).toBe(true);
  });
});

describe('US-62 AC10: typed input and Back', () => {
  it('the browser back with typed input, accepted: the page closes and its entry is gone', async () => {
    const view = await renderTool();
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(within(page(view)!).getByLabelText(/Value/), { target: { value: '2.2' } });
    act(() => { history.back(); });
    await waitFor(() => expect(page(view)).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(history.state?.hrValuePage).toBeFalsy();
  });

  it('"‹ Back" with typed input, declined: the page, its typing and its entry stay; nothing typed asks nothing', async () => {
    const view = await renderTool();
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(within(page(view)!).getByLabelText(/Value/), { target: { value: '2.2' } });
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    expect(confirm).toHaveBeenCalledWith('Leave without saving the value you typed?');
    await new Promise(r => setTimeout(r, 20));
    expect((within(page(view)!).getByLabelText(/Value/) as HTMLInputElement).value).toBe('2.2');
    expect(history.state?.hrValuePage).toBe(true);
    fireEvent.change(within(page(view)!).getByLabelText(/Value/), { target: { value: '' } });
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(page(view)).toBeNull());
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe('US-79 AC20–22: My health reading paths', () => {
  beforeAll(async () => {
    // Keep the cold chunk load outside findBy's timeout. LibraryRoute still renders through Suspense.
    await import('./library/LibraryReader');
  });

  function doubleClick(el: HTMLElement) {
    const push = vi.spyOn(history, 'pushState');
    act(() => { el.click(); el.click(); });
    expect(push).toHaveBeenCalledOnce();
    push.mockRestore();
  }

  it('reload while reading, Back, then a value page reuses the entry below', async () => {
    history.replaceState({ host: 42 }, '');
    const first = await renderTool();
    fireEvent.click(row(first, 'LDL cholesterol'));
    fireEvent.click(first.getByText(aboutPage('ldl')!.label));
    first.unmount();
    const again = await renderTool();
    expect(history.state).toEqual({ host: 42 });
    act(() => history.back());
    await waitFor(() => expect(history.state.hrValuePage).toBe(true));
    fireEvent.click(row(again, 'LDL cholesterol'));
    const title = page(again)!;
    act(() => history.back());
    await waitFor(() => expect(title.isConnected).toBe(false));
    expect(history.state).toEqual({ host: 42 });
  });

  it('Forward to a deeper marker leaves the value page open', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    const title = page(view)!;
    fireEvent.click(view.getByText(aboutPage('ldl')!.label));
    act(() => history.back());
    await waitFor(() => expect(title.closest('[hidden]')).toBeNull());
    act(() => history.forward());
    await waitFor(() => expect(history.state.hrValuePage).toBe('b'));
    expect(title.isConnected).toBe(true);
    expect(title.closest('[hidden]')).toBeNull();
  });

  it('About keeps history private and restores both openers', async () => {
    history.replaceState({ host: 42 }, '');
    const url = location.href;
    const view = await renderTool();
    const host = within(view.container.querySelector<HTMLElement>('.mh-page-host')!);
    const opener = row(view, 'LDL cholesterol').closest('button')!;
    vi.mocked(trackProductEvent).mockClear();
    vi.mocked(fetch).mockClear();
    doubleClick(opener);
    const link = aboutPage('ldl')!;
    const button = host.getByText(link.label);
    vi.stubGlobal('scrollY', 321);
    doubleClick(button);
    expect(await host.findByRole('heading', { name: link.title })).toBe(document.activeElement);
    expect(location.href).toBe(url);
    expect(history.state).toEqual({ host: 42, hrValuePage: 'b' });
    fireEvent.click(host.getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(scrollTo).toHaveBeenCalledWith({ top: 321, behavior: 'instant' });
    act(() => history.back());
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(history.state).toEqual({ host: 42 });
    expect(trackProductEvent).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('browser Back from About retains the draft and its guard until leaving the value page', async () => {
    const view = await renderTool();
    vi.stubGlobal('confirm', vi.fn(() => true));
    const opener = row(view, 'LDL cholesterol');
    fireEvent.click(opener);
    const input = within(page(view)!).getByLabelText(/Value/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '2.2' } });
    const link = aboutPage('ldl')!;
    const about = within(page(view)!).getByText(link.label);
    doubleClick(about);
    await waitFor(() => expect(document.activeElement?.textContent).toBe(link.title));
    expect(input.closest('[hidden]')).toBeTruthy();
    act(() => history.back());
    await waitFor(() => expect(document.activeElement).toBe(about));
    expect(input.isConnected && input.value).toBe('2.2');
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(confirm).toHaveBeenCalledOnce();
  });

  it('a reload forgets the marker, Settings takes one Back and a chat reveal clears both levels', async () => {
    vi.stubGlobal('matchMedia', (media: string) => ({ matches: media.includes('min-width'), media, addEventListener() {}, removeEventListener() {} }));
    history.replaceState({ host: 42, hrValuePage: 'b' }, '');
    const view = await renderTool();
    expect(history.state).toEqual({ host: 42 });
    fireEvent.click(row(view, 'LDL cholesterol'));
    const first = aboutPage('ldl')!;
    fireEvent.click(view.getByText(first.label));
    await waitFor(() => expect(document.activeElement?.textContent).toBe(first.title));
    openSettings(view.container);
    expect(settingsShown(view.container)).toBe(true);
    act(() => history.back());
    await waitFor(() => expect(settingsShown(view.container)).toBe(false));
    expect(view.container.querySelector('.hr-library article h3')?.textContent).toBe(first.title);
    chatLdl();
    await waitFor(() => expect(history.state).toEqual({ host: 42 }));
    expect(table(view).hidden).toBe(false);
    expect(view.container.querySelector('.md-page-open')).toBeNull();
  });

  it('erase from a reading drops both levels', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    const first = aboutPage('ldl')!;
    fireEvent.click(view.getByText(first.label));
    await waitFor(() => expect(document.activeElement?.textContent).toBe(first.title));
    act(() => { window.dispatchEvent(new Event(DRAFTS_CLEARED_EVENT)); });
    await waitFor(() => expect(history.state?.hrValuePage).toBeFalsy());
    expect(view.container.querySelector('.md-page-open')).toBeNull();
    expect(view.container.querySelector('.mh-page-host')?.textContent).toBe('');
  });
});

describe('US-62 AC61: after Back from a value page the widget alone places the page', () => {
  // jsdom has no history.scrollRestoration: a plain writable stands in, so the assignment is observed.
  beforeEach(() => { Object.defineProperty(history, 'scrollRestoration', { value: 'auto', writable: true, configurable: true }); });
  afterEach(() => { Reflect.deleteProperty(history, 'scrollRestoration'); });

  it('opening a page turns off the browser\'s scroll restoration for the entries, and Back keeps it off', async () => {
    const view = await renderTool();
    expect(history.scrollRestoration).toBe('auto'); // mounting alone leaves the store page as it was
    fireEvent.click(row(view, 'Weight'));
    expect(history.state?.hrValuePage).toBe(true);
    expect(history.scrollRestoration).toBe('manual');
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(page(view)).toBeNull());
    expect(history.scrollRestoration).toBe('manual');
  });

  it('leaving the page hands restoring back to the browser; a page opened after the return sets it again', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'Weight'));
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(page(view)).toBeNull());
    expect(history.scrollRestoration).toBe('manual');
    window.dispatchEvent(new Event('pagehide')); // a reload, or a link to another page
    expect(history.scrollRestoration).toBe('auto');
    window.dispatchEvent(new Event('pageshow')); // back from the back-forward cache, the widget still mounted
    fireEvent.click(row(view, 'Weight'));
    expect(history.scrollRestoration).toBe('manual');
  });

  it('after the widget closes a page, the host page\'s saved scroll for the entry is dropped and every other key kept', async () => {
    history.replaceState({ scrollTop: 980, hostKey: 'kept', nested: { a: 1 } }, '');
    const view = await renderTool();
    fireEvent.click(row(view, 'Weight'));
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(page(view)).toBeNull());
    await waitFor(() => expect(history.state).toEqual({ hostKey: 'kept', nested: { a: 1 } }));
  });

  it('an entry with no saved host scroll is left alone: no replaceState on close', async () => {
    history.replaceState({ hostKey: 'kept' }, '');
    const view = await renderTool();
    fireEvent.click(row(view, 'Weight'));
    const replace = vi.spyOn(history, 'replaceState');
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(page(view)).toBeNull());
    await new Promise(r => setTimeout(r, 50)); // past the close's frame
    expect(replace).not.toHaveBeenCalled();
    expect(history.state).toEqual({ hostKey: 'kept' });
  });
});
