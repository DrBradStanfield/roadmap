// @vitest-environment jsdom
/**
 * US-62 AC57: the hidden grids under My health draw their saved days only once the
 * table first shows. Until then each grid holds its New column; the drafts, the
 * chat's prefill, the save before an upload and the unit toggles work as they did
 * when every saved day was drawn hidden (US-62 AC11). Once shown, the saved days
 * stay drawn, hidden or not, so an editor left open in them still saves.
 *
 * Whole widget over a REAL RoadmapStore on jsdom's localStorage. Synthetic data only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, waitFor, within, type RenderResult } from '@testing-library/react';
import type { ChatEditTarget } from '../hooks/useChatState';
import type { ProposedEdit } from '@roadmap/health-core/chat-edits';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import { addMeasurement, flushRoadmapStore, getShownErase } from '../lib/roadmap-data';
import { VITALS_DRAFT_KEY } from '../lib/storage';
import { recordOnDisk, seedGuest, showTables, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { hidePage, showPage } from '../testing/matrix-gestures';

const hooks = vi.hoisted(() => ({
  onStart: null as null | (() => Promise<void>),
  proposeEdit: null as null | ((edits: ProposedEdit[]) => void),
}));
vi.mock('../lib/build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({
  ChatEmbed: ({ onProposeEdit }: { onProposeEdit: ChatEditTarget }) => {
    hooks.proposeEdit = (edits) => onProposeEdit.take(edits, onProposeEdit.ask(), true); // asked and answered at once
    return null;
  },
}));
vi.mock('./UploadModal', () => ({
  UploadModal: ({ onStart }: { onStart: () => Promise<void> }) => { hooks.onStart = onStart; return null; },
}));

import { HealthTool } from './HealthTool';
import { loadUploadWindow } from '../testing/upload-window';
import { keptDraft } from '../testing/kept-drafts';

useHealthToolLifecycle();
beforeEach(async () => { hooks.onStart = null; hooks.proposeEdit = null; await loadUploadWindow(); });

const SAVED_DAY = '2026-09-01';
const PROFILE = { sex: 'male' as const, heightCm: 178, birthYear: 1980, birthMonth: 1, unitSystem: 'si' as const };

/** Every row of a metric on disk: value, day, status. */
const rowsOf = async (metric: string) => toOldShape(await recordOnDisk()).measurements
  .filter((m) => m.metricType === metric)
  .map((m) => [m.value, m.recordedAt.slice(0, 10), m.status])
  .sort((a, b) => String(a[1]).localeCompare(String(b[1])) || String(a[2]).localeCompare(String(b[2])));

const table = (view: RenderResult) => view.container.querySelector<HTMLElement>('.md-table')!;
const vitals = (view: RenderResult) => view.container.querySelector<HTMLElement>('.md-table .bt-vitals-card')!;
const blood = (view: RenderResult) => view.container.querySelector<HTMLElement>('.md-table .bt-timeline:not(.bt-vitals-card):not(.alr-matrix)')!;
const metricRow = (grid: HTMLElement, metric: string) => grid.querySelector<HTMLElement>(`.bt-row[data-metric="${metric}"]`)!;
/** A saved day's cell inputs in a row: every input but the New column's. */
const savedDayInputs = (grid: HTMLElement, metric: string) =>
  [...metricRow(grid, metric).querySelectorAll<HTMLInputElement>('input')].filter((i) => !i.closest('.bt-cell-draft'));
const showAsRows = (view: RenderResult) => fireEvent.click(within(table(view)).getByRole('button', { name: '‹ Show as rows' }));
const settled = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });

/** A returning guest: weights on three days, an LDL on the first; the page open, the table never shown. */
async function returning(draft?: object): Promise<RenderResult> {
  await seedGuest(PROFILE, [['weight', 82], ['ldl', 3.1]], [], SAVED_DAY);
  await addMeasurement('weight', 81, '2026-09-02', getShownErase());
  await addMeasurement('weight', 80, '2026-09-03', getShownErase());
  await flushRoadmapStore();
  if (draft) localStorage.setItem(VITALS_DRAFT_KEY, JSON.stringify(draft));
  const view = render(<HealthTool />);
  await waitFor(() => expect(vitals(view)?.querySelector('.bt-cell-draft input')).toBeTruthy());
  await waitFor(() => expect(hooks.proposeEdit).toBeTruthy());
  return view;
}
/** A waist typed on SAVED_DAY's empty cell in an earlier visit, kept on the device. */
const WAIST_KEPT = { draft: { values: {} }, backfills: { [SAVED_DAY]: { waist: '90' } }, meta: {} };

describe('US-62 AC57: the hidden grids draw their saved days once the table first shows', () => {
  it('never shown: each grid holds only its New column; shown once, every saved day stays drawn, hidden or not', async () => {
    const view = await returning();
    expect(table(view).hidden).toBe(true);
    expect(view.container.querySelectorAll('.md-table .bt-cell-date')).toHaveLength(0);
    expect(view.container.querySelectorAll('.md-table .bt-cell-clickable')).toHaveLength(0);
    // The New columns are there: their cells take the chat's values and the hand-over (US-16 AC1, AC2).
    expect(metricRow(vitals(view), 'weight').querySelector('.bt-cell-draft input')).toBeTruthy();
    expect(metricRow(blood(view), 'ldl').querySelector('.bt-cell-draft input')).toBeTruthy();

    showTables(view.container);
    expect(table(view).hidden).toBe(false);
    expect(vitals(view).querySelectorAll('.bt-cell-date')).toHaveLength(3);
    expect(blood(view).querySelectorAll('.bt-cell-date')).toHaveLength(1);
    expect(metricRow(vitals(view), 'weight').querySelectorAll('.bt-cell-clickable')).toHaveLength(3);
    expect(savedDayInputs(vitals(view), 'waist')).toHaveLength(3); // empty saved-day cells take a value

    showAsRows(view);
    expect(table(view).hidden).toBe(true);
    expect(vitals(view).querySelectorAll('.bt-cell-date')).toHaveLength(3);
    expect(metricRow(vitals(view), 'weight').querySelectorAll('.bt-cell-clickable')).toHaveLength(3);
  });

  it('hidden drafts: a saved day\'s value kept on the device shows the cue, and the table opens on it', async () => {
    const view = await returning(WAIST_KEPT);
    const cue = await waitFor(() => view.getByRole('button', { name: 'Unsaved values: review' }));
    fireEvent.click(cue);
    expect(table(view).hidden).toBe(false);
    expect(savedDayInputs(vitals(view), 'waist').map((i) => i.value)).toEqual(['90', '', '']);
  });

  it('upload-triggered save: an upload starting with the table never shown saves a kept saved-day value on its day', async () => {
    const view = await returning(WAIST_KEPT);
    expect(table(view).hidden).toBe(true);
    await act(async () => { await hooks.onStart!(); }); // commits both grids' drafts (flushRef), then the fields
    await settled();
    expect(await rowsOf('waist')).toEqual([[90, SAVED_DAY, 'active']]);
  });

  it('unit changes: the waist unit switched with the table never shown shows the kept value in the new unit, and saves it as typed', async () => {
    const view = await returning(WAIST_KEPT);
    const chip = [...metricRow(vitals(view), 'waist').querySelectorAll('button')].find((b) => b.textContent === 'cm')!;
    fireEvent.click(chip);
    showTables(view.container);
    expect(within(metricRow(vitals(view), 'waist')).getAllByRole('button').some((b) => b.textContent === 'in')).toBe(true);
    expect(savedDayInputs(vitals(view), 'waist')[0].value).toBe('35.4');
    await act(async () => { await hooks.onStart!(); });
    await settled();
    expect(await rowsOf('waist')).toEqual([[90, SAVED_DAY, 'active']]);
  });

  it('chat prefill: a chat waist for a saved day, the table never shown, opens the table on that day\'s cell, holding it', async () => {
    const view = await returning();
    act(() => hooks.proposeEdit!([{ kind: 'field', field: 'waistCm', displayValue: 90, unitSystem: 'si', date: SAVED_DAY }]));
    await waitFor(() => expect(table(view).hidden).toBe(false));
    const [cell] = savedDayInputs(vitals(view), 'waist');
    expect(cell.value).toBe('90');
    expect(cell.classList.contains('bt-input-active')).toBe(true);
    expect(await rowsOf('waist')).toEqual([]); // waits for the person to save it (US-16 AC1a)
  });

  it('correction: a saved value corrected, then "Show as rows" pressed before the click-away save, still saves', async () => {
    const view = await returning();
    showTables(view.container);
    fireEvent.click(metricRow(vitals(view), 'weight').querySelectorAll<HTMLButtonElement>('.bt-cell-clickable')[0]);
    const input = vitals(view).querySelector<HTMLInputElement>('.bt-cell-correcting input')!;
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: '83' } });
    const back = within(table(view)).getByRole('button', { name: '‹ Show as rows' });
    fireEvent.pointerDown(back);
    act(() => input.blur());
    fireEvent.pointerUp(back);
    fireEvent.click(back);
    expect(table(view).hidden).toBe(true);
    await waitFor(async () => expect((await rowsOf('weight')).filter((r) => r[2] === 'active')).toEqual(
      [[83, SAVED_DAY, 'active'], [81, '2026-09-02', 'active'], [80, '2026-09-03', 'active']]));
  });

  it('chat prefill: a chat HDL for a saved day, the table never shown, opens the table on that day\'s blood-test cell, and Enter saves it there', async () => {
    const view = await returning();
    act(() => hooks.proposeEdit!([{ kind: 'field', field: 'hdlC', displayValue: 1.4, unitSystem: 'si', date: SAVED_DAY }]));
    await waitFor(() => expect(table(view).hidden).toBe(false));
    const [cell] = savedDayInputs(blood(view), 'hdl');
    expect(cell.value).toBe('1.4');
    expect(cell.classList.contains('bt-input-active')).toBe(true);
    expect(await rowsOf('hdl')).toEqual([]);
    fireEvent.keyDown(cell, { key: 'Enter' });
    await waitFor(async () => expect(await rowsOf('hdl')).toEqual([[1.4, SAVED_DAY, 'active']]));
  });

  it('chat prefill: a blood pressure pair for a saved day, the table never shown, fills that day\'s pair cell, and Enter saves both halves there', async () => {
    const view = await returning();
    act(() => hooks.proposeEdit!([
      { kind: 'field', field: 'systolicBp', displayValue: 124, unitSystem: 'si', date: SAVED_DAY },
      { kind: 'field', field: 'diastolicBp', displayValue: 78, unitSystem: 'si', date: SAVED_DAY },
    ]));
    await waitFor(() => expect(table(view).hidden).toBe(false));
    const bp = vitals(view).querySelector<HTMLElement>('.bt-row:not([data-metric]):not(.bt-header-row)')!;
    const sys = bp.querySelector<HTMLInputElement>('.bt-cell-backfill input[aria-label^="Systolic blood pressure"]')!;
    const dia = bp.querySelector<HTMLInputElement>('.bt-cell-backfill input[aria-label^="Diastolic blood pressure"]')!;
    expect([sys.value, dia.value]).toEqual(['124', '78']);
    expect(await rowsOf('systolic_bp')).toEqual([]);
    fireEvent.keyDown(dia, { key: 'Enter' });
    await waitFor(async () => expect(await rowsOf('systolic_bp')).toEqual([[124, SAVED_DAY, 'active']]));
    expect(await rowsOf('diastolic_bp')).toEqual([[78, SAVED_DAY, 'active']]);
  });

  // US-03 AC5: a hide never commits a grid's draft; it waits on the device. The same with the table never shown.
  it.each([['never shown', false], ['shown', true]] as const)(
    'the page hides with a saved day\'s value kept, the table %s: nothing is written and the draft stays on the device', async (_, shown) => {
      const view = await returning(WAIST_KEPT);
      if (shown) showTables(view.container);
      try {
        hidePage();
        await settled();
        expect(await rowsOf('waist')).toEqual([]);
        expect(JSON.parse(keptDraft(VITALS_DRAFT_KEY)!).value).toMatchObject({ backfills: { [SAVED_DAY]: { waist: '90' } } });
      } finally {
        showPage();
      }
    });
});
