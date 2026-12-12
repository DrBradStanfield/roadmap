// @vitest-environment jsdom
/**
 * Pins for My data's view state (lib/useValuePage, US-62 AC10, AC11, US-16 AC2):
 * the paths the value-page and table tests elsewhere leave open, written
 * against main before the view became one union. A phone: rows, a value page
 * over them, the table under them, a chat edit that reveals a cell.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatEditTarget } from '../hooks/useChatState';
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import type { ProposedEdit } from '@roadmap/health-core/chat-edits';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { addMeasurement, flushRoadmapStore, initRoadmapStore, saveChangedMeasurements, getShownErase } from '../lib/roadmap-data';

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

// US-20 AC10: Back from a value page leaves the browser no scroll of its own to restore. WebKit's, landing late
// (a second after the Back in our runs), threw a phone's page to the store's footer after a tap on Chat. `manual` holds
// until the page unloads; the store's own value comes back then, for its reload and back/forward.
describe('US-20 AC10: the browser restores no scroll on a value page\'s Back', () => {
  let atPush: string[];
  beforeEach(() => {
    // jsdom has no scrollRestoration; the store's own value is 'auto'.
    Object.defineProperty(history, 'scrollRestoration', { value: 'auto', writable: true, configurable: true });
    atPush = [];
    const push = history.pushState.bind(history);
    vi.spyOn(history, 'pushState').mockImplementation((...args) => { atPush.push(history.scrollRestoration); push(...args); });
  });
  afterEach(() => { delete (history as { scrollRestoration?: string }).scrollRestoration; });
  const later = () => act(() => new Promise(r => setTimeout(r, 50)));

  it('set before the push, so the entry Back lands on is held too, and still held after the close', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    expect(atPush).toEqual(['manual']);
    fireEvent.click(within(page(view)!).getByRole('button', { name: '‹ Back' }));
    await waitFor(() => expect(page(view)).toBeNull());
    await later();
    expect(history.scrollRestoration).toBe('manual');
  });

  it('a page opened again after the browser back is held from its push; the store\'s value is the one kept', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    act(() => { history.back(); });
    await waitFor(() => expect(page(view)).toBeNull());
    await later();
    fireEvent.click(row(view, 'Weight'));
    expect(atPush).toEqual(['manual', 'manual']);
    window.dispatchEvent(new Event('pagehide'));
    expect(history.scrollRestoration).toBe('auto');
  });

  it('a Back declined keeps the page; the entry it pushes again is held', async () => {
    const view = await renderTool();
    vi.stubGlobal('confirm', vi.fn(() => false));
    fireEvent.click(row(view, 'LDL cholesterol'));
    fireEvent.change(within(page(view)!).getByLabelText(/Value/), { target: { value: '2.2' } });
    act(() => { history.back(); });
    await waitFor(() => expect(atPush).toEqual(['manual', 'manual']));
    expect(page(view)).not.toBeNull();
  });

  it('a chat edit that closes the page goes back with the entry still held', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    chatLdl();
    await waitFor(() => expect(history.state?.hrValuePage).toBeFalsy());
    await later();
    expect(history.scrollRestoration).toBe('manual');
  });

  it('a reload or a link away, and an unmount, give the store its value back', async () => {
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    expect(history.scrollRestoration).toBe('manual');
    window.dispatchEvent(new Event('pagehide'));
    expect(history.scrollRestoration).toBe('auto');
    history.scrollRestoration = 'manual'; // the page shown again from the back/forward cache, the entry below still held
    view.unmount();
    expect(history.scrollRestoration).toBe('auto');
  });

  it('a store that chose manual itself keeps it', async () => {
    history.scrollRestoration = 'manual';
    const view = await renderTool();
    fireEvent.click(row(view, 'LDL cholesterol'));
    window.dispatchEvent(new Event('pagehide'));
    expect(history.scrollRestoration).toBe('manual');
  });
});
