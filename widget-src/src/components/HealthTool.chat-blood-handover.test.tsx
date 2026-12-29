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
import { addMeasurement, getShownErase, initRoadmapStore } from '../lib/roadmap-data';
import { showTables, seedGuest, openAboutYou, recordOnDisk, trackLiveRefresh, stopLiveRefresh, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { formatShortDate } from '../lib/constants';
import { deleteButton } from '../testing/settings';
import { loadUploadWindow } from '../testing/upload-window';

vi.mock('../lib/build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/chat-api', async original => ({
  ...(await original<typeof import('../lib/chat-api')>()),
  listConversations: () => Promise.resolve(null), getChatGate: () => null,
}));
const chat = vi.hoisted(() => ({ target: null as ChatEditTarget | null, proposeEdit: null as null | ((edits: ProposedEdit[]) => void), context: null as Record<string, unknown> | null }));
vi.mock('./ChatEmbed', () => ({
  ChatEmbed: ({ guestInputs, onProposeEdit }: { guestInputs: () => Record<string, unknown> | null; onProposeEdit: ChatEditTarget }) => {
    chat.target = onProposeEdit;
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

it.each([true, false])('US-16 AC1 keeps two days distinct and offers the second again, before form %s', async before => {
  const view = await open();
  await measurements(view);
  if (!before) await finish(view);
  propose(ldl(3.2, 'mmol/L', '2025-01-01'), ldl(2.8, 'mmol/L', '2025-01-02'));
  if (before) await finish(view);
  expect(draftDay(view).value).toBe('2025-01-01');
  expect(ldlCell(view).value).toBe('3.2');
  const retry = view.getByRole('button', { name: 'Try again' });
  expect(retry.parentElement?.textContent).toContain(formatShortDate('2025-01-02'));
  fireEvent.click(retry);
  expect(draftDay(view).value).toBe('2025-01-01');
  fireEvent.change(ldlCell(view), { target: { value: '' } });
  fireEvent.click(retry);
  expect(draftDay(view).value).toBe('2025-01-02');
  expect(ldlCell(view).value).toBe('2.8');
  expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('US-16 AC1 an undated result ignores an earlier empty date selection', async () => {
  const view = await open();
  await measurements(view);
  await finish(view);
  const today = draftDay(view).value;
  fireEvent.change(draftDay(view), { target: { value: '2025-01-01' } });
  expect(draftDay(view).value).toBe('2025-01-01');
  propose(ldl(3.2));
  expect(draftDay(view).value).toBe(today);
  expect(ldlCell(view).value).toBe('3.2');
});

it('US-16 AC1 an undated offer leaves a typed result on its chosen day', async () => {
  const view = await open();
  await measurements(view);
  await finish(view);
  const today = draftDay(view).value;
  fireEvent.change(draftDay(view), { target: { value: '2025-01-01' } });
  fireEvent.change(ldlCell(view), { target: { value: '3.2' } });
  propose(ldl(2.8));
  expect(draftDay(view).value).toBe('2025-01-01');
  expect(ldlCell(view).value).toBe('3.2');
  expect(view.getByRole('button', { name: 'Try again' }).parentElement?.textContent).toContain(formatShortDate(today));
});

const march = '2025-03-03';
const field = (field: string, value: number, unit: string, date?: string) =>
  parseProposedEdit('propose_field_edit', { field, value, unit, date });
const filled = (view: RenderResult, grid: string) =>
  Array.from(view.container.querySelectorAll<HTMLInputElement>(grid + ' .bt-cell-draft input'), i => i.value).filter(Boolean);
const retryButtons = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.chat-med-undo-btn')).filter(b => b.textContent === 'Try again');

it.each(['leave', 'refusal'])('US-16 AC1 waiting values keep their day after %s', async action => {
  const view = await open();
  await measurements(view);
  propose(field('waistCm', 90, 'cm', march), ldl(3.2, 'mmol/L', march));
  const target = chat.target!;
  act(() => action === 'leave' ? target.leave() : target.take([], target.ask(), true, [{ part: 'review', words: 'Refused' }]));
  await finish(view);
  expect(filled(view, '.bt-vitals-card')).toContain('90');
  expect(q(view, '.bt-vitals-card input[type=date]')).toHaveProperty('value', march);
  expect(ldlCell(view).value).toBe('3.2');
  expect(draftDay(view).value).toBe(march);
});

it.each(['single', 'panel', 'waiting', 'edited'])('US-16 AC1 correcting a date (%s)', async mode => {
  const view = await open();
  await measurements(view);
  if (mode !== 'waiting') await finish(view);
  const panel = (date?: string) => propose(ldl(3.2, 'mmol/L', date),
    mode === 'panel' ? field('hdlC', 1.2, 'mmol/L', date) : null);
  panel();
  if (mode === 'edited') type(ldlCell(view), '2.8');
  panel(march);
  if (mode === 'waiting') await finish(view);
  if (mode === 'edited') {
    expect(ldlCell(view).value).toBe('2.8');
    expect(draftDay(view).value).not.toBe(march);
    expect(retryButtons()[0].parentElement?.textContent).toContain(formatShortDate(march));
    act(() => chat.target!.leave());
  } else {
    expect(draftDay(view).value).toBe(march);
    expect(ldlCell(view).value).toBe('3.2');
    if (mode === 'panel') expect(filled(view, '.bt-timeline')).toContain('1.2');
    expect(retryButtons()).toHaveLength(0);
    propose(field('triglycerides', 1, 'mmol/L'));
    expect(draftDay(view).value).toBe(march);
    expect(retryButtons()).toHaveLength(1);
    act(() => chat.target!.leave());
  }
  expect(retryButtons()).toHaveLength(0);
});

it('US-16 AC1 dated weight uses the early field while the waist keeps its day', async () => {
  const view = await open();
  propose(field('weightKg', 80, 'kg', march), field('waistCm', 90, 'cm', march));
  expect(retryButtons()).toHaveLength(0);
  expect(q(view, '#weightKg')).toHaveProperty('value', '80');
  type(q(view, '#heightCm'), '178');
  leave(q(view, '#heightCm'));
  await wait(2000);
  await finish(view);
  expect(q(view, '.bt-vitals-card input[type=date]')).toHaveProperty('value', march);
});

it('US-16 AC1 retries a blocked day together with pressure shown once', async () => {
  const view = await open();
  await measurements(view);
  await finish(view);
  propose(ldl(3.2), field('waistCm', 90, 'cm'), field('hdlC', 1.2, 'mmol/L', march),
    field('triglycerides', 1, 'mmol/L', march), field('systolicBp', 120, 'mmHg', march), field('diastolicBp', 80, 'mmHg', march));
  expect(retryButtons()).toHaveLength(1);
  const retry = retryButtons()[0];
  expect(retry.parentElement?.textContent).toContain('120/80');
  fireEvent.change(ldlCell(view), { target: { value: '' } });
  fireEvent.click(retry);
  expect(retryButtons()).toHaveLength(1);
  expect(filled(view, '.bt-timeline')).toEqual(['90']);
  expect(retry.parentElement?.textContent).toContain('Save or clear the values you typed in this column first.');
  for (const input of view.container.querySelectorAll<HTMLInputElement>('.bt-cell-draft input')) {
    if (input.value) fireEvent.change(input, { target: { value: '' } });
  }
  fireEvent.click(retry);
  expect(retryButtons()).toHaveLength(0);
  expect(filled(view, '.bt-timeline')).toEqual(expect.arrayContaining(['1.2', '1.0', '120', '80']));
});

async function withHistory() {
  await seedGuest({ heightCm: 178, sex: 'male', birthMonth: 5, birthYear: 1975, unitSystem: 'si' }, [['weight', 80], ['hdl', 1.2]], [], march);
}
const june = '2025-06-01';
it.each(['saved', 'new', 'waiting', 'blocked'])('US-16 AC1 keeps different LDL results across replies (%s)', async mode => {
  if (mode === 'saved') {
    await withHistory();
    await addMeasurement('hdl', 1.2, june, getShownErase());
  }
  const view = await open();
  if (mode !== 'saved') await measurements(view);
  if (mode === 'new' || mode === 'blocked') await finish(view);
  if (mode === 'blocked') type(ldlCell(view), '4');
  propose(ldl(3.2, 'mmol/L', march));
  propose(ldl(2.8, 'mmol/L', june));
  if (mode === 'waiting') await finish(view);
  const cards = retryButtons().map(b => b.parentElement!.textContent);
  if (mode === 'saved') {
    const row = ldlCell(view).closest('.bt-row')!;
    expect(Array.from(row.querySelectorAll<HTMLInputElement>('.bt-cell-backfill input'), i => i.value)).toEqual(['3.2', '2.8']);
    expect(cards).toHaveLength(0);
  } else if (mode === 'blocked') {
    expect(cards).toEqual([expect.stringContaining(formatShortDate(march)), expect.stringContaining(formatShortDate(june))]);
    expect(ldlCell(view).value).toBe('4');
  } else {
    expect(draftDay(view).value).toBe(march);
    expect(ldlCell(view).value).toBe('3.2');
    expect(cards).toEqual([expect.stringContaining(formatShortDate(june))]);
    expect(cards[0]).toContain('2.8');
  }
});

const pressure = (date: string, dia = 80) =>
  propose(field('systolicBp', 120, 'mmHg', date), field('diastolicBp', dia, 'mmHg', date));

it.each(['draft', 'backfill'])('US-16 AC1 offers the whole pressure pair beside typed text (%s)', async column => {
  if (column === 'backfill') await withHistory();
  const view = await open();
  if (column === 'draft') {
    await measurements(view);
    await finish(view);
    fireEvent.change(q(view, '.bt-vitals-card input[type=date]')!, { target: { value: march } });
  } else showTables(view.container);
  const half = (label: string) => q(view, `.bt-vitals-card .bt-cell-${column} input[aria-label^="${label}"]`)!;
  type(half('Systolic'), '145');
  pressure(march);
  expect(half('Systolic')).toHaveProperty('value', '145');
  expect(half('Diastolic')).toHaveProperty('value', '');
  expect(retryButtons()[0].parentElement?.textContent).toContain('120/80');
});

it('US-16 AC1 a date correction requires both pressure halves to match', async () => {
  const view = await open();
  await measurements(view);
  await finish(view);
  pressure(march);
  pressure(june, 81);
  expect(filled(view, '.bt-vitals-card')).toEqual(['120', '80']);
  expect(retryButtons()[0].parentElement?.textContent).toContain('120/81');
  pressure('2025-07-01', 81);
  expect(retryButtons()).toHaveLength(1);
  expect(retryButtons()[0].parentElement?.textContent).toContain(formatShortDate('2025-07-01'));
  pressure('2025-08-01');
  expect(q(view, '.bt-vitals-card input[type=date]')).toHaveProperty('value', '2025-08-01');
  expect(filled(view, '.bt-vitals-card')).toEqual(['120', '80']);
});

it('US-16 AC1 a different stated unit keeps the earlier day even with the same number', async () => {
  const view = await open();
  await measurements(view);
  await finish(view);
  propose(ldl(5, 'mmol/L', march));
  propose(ldl(5, 'mg/dL', june));
  expect(draftDay(view).value).toBe(march);
  expect(retryButtons()[0].parentElement?.textContent).toContain(formatShortDate(june));
});

it('US-16 AC1 today’s chat replaces typed text in New for today', async () => {
  const view = await open();
  await measurements(view);
  await finish(view);
  type(ldlCell(view), '4');
  propose(ldl(3.2));
  expect(ldlCell(view).value).toBe('3.2');
  expect(retryButtons()).toHaveLength(0);
});
