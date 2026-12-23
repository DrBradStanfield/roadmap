// @vitest-environment jsdom
/**
 * US-16 AC1 (blood tests): a chat blood-test value proposed before the whole form opens has no grid to land
 * in. It waits, as a chat waist or pressure does, and the blood-test grid receives it when the form opens:
 * an unsaved prefill in the New column, flashed, written to the record only by the person's own Save.
 *
 * The whole widget over a real RoadmapStore on localStorage; the chat column is stubbed to hand back its
 * edit target (as HealthTool.onboarding-pins.test.tsx does).
 */
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatEditTarget } from '../hooks/useChatState';
import { act, fireEvent, render, waitFor, type RenderResult } from '@testing-library/react';
import { parseProposedEdit, type ProposedEdit } from '@roadmap/health-core/chat-edits';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { initRoadmapStore } from '../lib/roadmap-data';
import { openAboutYou, recordOnDisk, trackLiveRefresh, stopLiveRefresh, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { deleteButton } from '../testing/settings';
import { loadUploadWindow } from '../testing/upload-window';

vi.mock('../lib/build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/chat-api', async original => ({
  ...(await original<typeof import('../lib/chat-api')>()),
  listConversations: () => Promise.resolve(null), getChatGate: () => null,
}));
const chat = vi.hoisted(() => ({ proposeEdit: null as null | ((edits: ProposedEdit[]) => void), context: null as Record<string, unknown> | null }));
vi.mock('./ChatEmbed', () => ({
  ChatEmbed: ({ guestInputs, onProposeEdit }: { guestInputs: () => Record<string, unknown> | null; onProposeEdit: ChatEditTarget }) => {
    chat.context = guestInputs(); // what a message sent now would carry
    chat.proposeEdit = (edits) => onProposeEdit.take(edits, onProposeEdit.ask(), true); // asked and answered at once
    return null;
  },
}));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });
beforeEach(async () => {
  chat.proposeEdit = null;
  chat.context = null;
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {},
  }));
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).endsWith('/api/events')) return new Response('{"success":true}');
    throw new Error('Synthetic test: no network');
  }));
  trackLiveRefresh();
  await initRoadmapStore(new LocalStorageAdapter());
  await loadUploadWindow();
});
afterEach(() => { stopLiveRefresh(); });

const q = (view: RenderResult, sel: string) => view.container.querySelector(sel);
const fullForm = (view: RenderResult) => !!q(view, '.bt-timeline-title');
function type(input: Element | null, value: string) {
  if (!input) throw new Error('no input');
  act(() => { (input as HTMLElement).focus(); });
  fireEvent.change(input, { target: { value } });
}
const leave = (input: Element | null) => act(() => { (input as HTMLElement).blur(); });
async function open(): Promise<RenderResult> {
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('#heightCm') ?? (openAboutYou(view.container), view.container.querySelector('.about-row'))).toBeTruthy());
  await wait(0);
  openAboutYou(view.container);
  return view;
}
/** Height and weight given: stage 2, the sex question; no grid on the page yet. */
async function measurements(view: RenderResult) {
  type(q(view, '#heightCm'), '178');
  leave(q(view, '#heightCm'));
  type(q(view, '#weightKg'), '80');
  leave(q(view, '#weightKg'));
  await wait(2000);
  expect(fullForm(view)).toBe(false);
}
/** The last two answers: the whole form opens. */
async function finish(view: RenderResult) {
  fireEvent.click(view.getByRole('radio', { name: 'Male' }));
  fireEvent.change(q(view, '#birthMonth')!, { target: { value: '5' } });
  type(q(view, '#birthYear'), '1975');
  await waitFor(() => expect(fullForm(view)).toBe(true));
}
const ldlCell = (view: RenderResult) => {
  const grid = q(view, '.bt-timeline-title')!.closest('.bt-timeline')!;
  const row = Array.from(grid.querySelectorAll('.bt-row')).find((r) => r.querySelector('.bt-name-label')?.textContent === 'LDL cholesterol')!;
  return row.querySelector<HTMLInputElement>('.bt-cell-draft input')!;
};
/** The chat's LDL, as the parser hands it on (null when the unit is not one it knows). */
const ldl = (value: number, unit = 'mmol/L', date?: string) => parseProposedEdit('propose_field_edit', { field: 'ldlC', value, unit, ...(date ? { date } : {}) });
const draftDay = (view: RenderResult) => q(view, '.bt-timeline-title')!.closest('.bt-timeline')!.querySelector<HTMLInputElement>('.bt-cell-draft-date input[type="date"]')!;
const propose = (...edits: Array<ProposedEdit | null>) => act(() => chat.proposeEdit!(edits.filter((e): e is ProposedEdit => e !== null)));
const ldlRows = async () => (await recordOnDisk()).measurements.filter((m) => m.metricType === 'ldl');

describe('US-16 AC1 (blood tests): a chat blood-test value sent before the whole form waits for the grid', () => {
  it('US-16 AC1: an LDL proposed at stage 2 is waiting in the blood-test grid, unsaved, once the first questions are done', async () => {
    const view = await open();
    await measurements(view);
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose(ldl(3.2));
    fireEvent.click(view.getByRole('radio', { name: 'Male' }));
    await wait(200);
    expect(fullForm(view)).toBe(false);
    expect(chat.context?.ldlC).toBeUndefined(); // waiting: never in the chat's context, which the page's inputs build
    await finish(view);
    await waitFor(() => expect(ldlCell(view).value).toBe('3.2'));
    expect(ldlCell(view).classList.contains('bt-input-active')).toBe(true); // flashed, as a chat edit is
    await wait(2000);
    expect(await ldlRows()).toEqual([]); // a prefill only: nothing saved without the person's Save
    expect(ldlCell(view).value).toBe('3.2');
  });

  it('US-16 AC1: two LDL proposals before the grid exists: the last one waits', async () => {
    const view = await open();
    await measurements(view);
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose(ldl(3.2));
    propose(ldl(2.8));
    await finish(view);
    await waitFor(() => expect(ldlCell(view).value).toBe('2.8'));
    await wait(500);
    expect(await ldlRows()).toEqual([]);
  });

  it('US-16 AC1: a dated LDL in mg/dL on a mmol/L page waits with its unit and day: the grid shows it converted, on that day', async () => {
    const view = await open();
    await measurements(view);
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose(ldl(120, 'mg/dL', '2026-08-15'));
    await finish(view);
    await waitFor(() => expect(ldlCell(view).value).toBe('3.1')); // 120 mg/dL in mmol/L, the page's unit
    expect(draftDay(view).value).toBe('2026-08-15');
    await wait(500);
    expect(await ldlRows()).toEqual([]);
  });

  it('US-16 AC1: an LDL in a unit the parser does not know is dropped before it reaches the page, as before', async () => {
    expect(ldl(3.2, 'furlongs')).toBeNull();
    const view = await open();
    await measurements(view);
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose(ldl(3.2, 'furlongs'));
    await finish(view);
    await wait(500);
    expect(ldlCell(view).value).toBe('');
    expect(await ldlRows()).toEqual([]);
  });

  it('US-16 AC1: an erase before the grid exists drops the waiting LDL', async () => {
    const view = await open();
    await measurements(view);
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose(ldl(3.2));
    vi.stubGlobal('confirm', () => true);
    vi.stubGlobal('alert', () => {});
    fireEvent.click(deleteButton());
    await waitFor(() => expect(q(view, '#heightCm')).toBeTruthy());
    await waitFor(() => expect(document.activeElement?.matches('.mh-person-btn, .mh-title')).toBe(true));
    openAboutYou(view.container);
    await measurements(view);
    await finish(view);
    await wait(500);
    expect(ldlCell(view).value).toBe('');
    expect(await ldlRows()).toEqual([]);
  });

  it('US-16 AC1: the waiting LDL lives only in the page: a reload (log-off reloads it) before the grid exists drops it', async () => {
    const first = await open();
    await measurements(first);
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose(ldl(3.2));
    first.unmount();
    const view = await open();
    await finish(view);
    await wait(500);
    expect(ldlCell(view).value).toBe('');
    expect(await ldlRows()).toEqual([]);
  });
});
