// @vitest-environment jsdom
// US-03 AC5b: two pages of one browser on one record each keep what was typed in them. Here two grids mounted over
// one localStorage stand for the two tabs: each has its own state and they share the device's storage, as tabs do.
// A page from before this keeps a grid's whole draft under the grid's plain key. Synthetic values, on a held clock.
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, type RenderResult } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { BloodTestTimeline } from '../components/BloodTestTimeline';
import { StartingInfoVitals } from '../components/StartingInfoVitals';
import { keptDraft } from '../testing/kept-drafts';
import { BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY } from './browser-keys';
import { chosenRecord, draftKeys, noteDevicePage } from './storage';
import { hasUnfinished } from './unfinished';
import { useMatrixDraft } from './useMatrixDraft';
import * as roadmapData from './roadmap-data';

noteDevicePage();

beforeEach(() => { vi.useFakeTimers({ now: new Date(2026, 10, 26, 12) }); localStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); localStorage.clear(); });

const cellOf = (root: HTMLElement, label: string, within = '.bt-cell-draft') => [...root.querySelectorAll('.bt-row')]
  .find((r) => r.querySelector('.bt-name-label')?.textContent === label)!.querySelector<HTMLInputElement>(`${within} input`)!;
const SAVED_DAY = '2026-09-01';
const row = (metricType: string, value: number): ApiMeasurement => ({
  id: metricType, metricType, value, recordedAt: `${SAVED_DAY}T00:00:00.000Z`, createdAt: `${SAVED_DAY}T00:00:00.000Z`, status: 'active',
});

interface Tab { view: RenderResult; saved: Mock; cell: (label: string) => HTMLInputElement }
function tabOf(view: RenderResult, saved: Mock): Tab {
  return { view, saved, cell: label => cellOf(view.container, label) };
}
function bloodTab(): Tab {
  const saved: Mock = vi.fn().mockResolvedValue(new Map());
  return tabOf(render(<BloodTestTimeline bloodTestHistory={[row('hba1c', 36)]} unitSystem="si" unitOverrides={{}}
    onToggleFieldUnit={() => ({ from: 'si', to: 'conventional' })} onSaveBatch={saved} onCorrectValue={vi.fn()} isSaving={false} hasApiResponse/>), saved);
}
function vitalsTab(): Tab {
  const saved: Mock = vi.fn().mockResolvedValue(new Map());
  return tabOf(render(<StartingInfoVitals vitalsHistory={[row('systolic_bp', 120), row('diastolic_bp', 80)]} unitSystem="si" onSave={saved}
    formStage={3} unitOverrides={{}} onToggleFieldUnit={() => {}}/>), saved);
}
const type = ({ cell }: Tab, label: string, value: string) => {
  vi.advanceTimersByTime(1000);
  fireEvent.change(cell(label), { target: { value } });
};
const save = async ({ cell }: Tab, label: string) => {
  fireEvent.keyDown(cell(label), { key: 'Enter' });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
};
const close = (...tabs: Tab[]) => tabs.forEach(({ view }) => view.unmount());
const pickDay = ({ view }: Tab, day: string) => {
  vi.advanceTimersByTime(1000);
  fireEvent.change(view.container.querySelector('input[type="date"]')!, { target: { value: day } });
};
const inOldForm = (values: object) => JSON.stringify({ erase: '', record: chosenRecord(), value: { draft: { values }, backfills: {}, meta: {} } });

const grids = [
  ['blood tests', bloodTab, 'LDL cholesterol', '3.4', '3.6', 'HDL cholesterol', '1.4', BT_TIMELINE_DRAFT_KEY, { ldl: '3.1' }],
  ['vitals', vitalsTab, 'Waist', '86', '88', 'Weight', '80', VITALS_DRAFT_KEY, { waist: '84' }],
] as const;

describe.each(grids)('US-03 AC5b, %s', (_, tab, mine, typed, later, theirs, other, grid, old) => {
  it('control: one tab closed comes back as typed, and nothing is left once it is saved', async () => {
    const a = tab();
    type(a, mine, typed);
    close(a);
    const again = tab();
    expect(again.cell(mine).value).toBe(typed);
    await save(again, mine);
    expect(again.saved).toHaveBeenCalledTimes(1);
    expect(keptDraft(grid)).toBeNull();
  });

  it('both tabs type different cells: both values come back', () => {
    const [a, b] = [tab(), tab()];
    type(a, mine, typed);
    type(b, theirs, other);
    close(a, b);
    const again = tab();
    expect([again.cell(mine).value, again.cell(theirs).value]).toEqual([typed, other]);
  });

  it('a tab that saves its cell leaves the other tab\'s value kept', async () => {
    const [a, b] = [tab(), tab()];
    type(a, mine, typed);
    type(b, theirs, other);
    await save(b, theirs);
    close(a, b);
    const again = tab();
    expect([again.cell(mine).value, again.cell(theirs).value]).toEqual([typed, '']);
  });

  it('both tabs type the same cell: the later text is offered, and the earlier is kept until that cell is saved', async () => {
    const [a, b] = [tab(), tab()];
    type(b, mine, typed);
    type(a, mine, later);
    close(a, b);
    const again = tab();
    expect(again.cell(mine).value).toBe(later);
    expect(draftKeys(grid)).toHaveLength(2);
    await save(again, mine);
    close(again);
    expect(keptDraft(grid)).toBeNull();
    expect(tab().cell(mine).value).toBe('');
  });

  it('a tab that saves a cell keeps what another open tab typed in that cell', async () => {
    const [a, b] = [tab(), tab()];
    type(a, mine, typed);
    type(b, mine, later);
    await save(b, mine);
    close(a, b);
    expect(tab().cell(mine).value).toBe(typed);
  });

  it('a kept value that is emptied does not come back, and one typed over comes back as the new text only', () => {
    const a = tab();
    type(a, mine, typed);
    type(a, theirs, other);
    close(a);
    const b = tab();
    type(b, mine, '');
    type(b, theirs, '1.5');
    close(b);
    const again = tab();
    expect([again.cell(mine).value, again.cell(theirs).value]).toEqual(['', '1.5']);
    type(again, theirs, '');
    expect(keptDraft(grid)).toBeNull();
  });

  it('a value typed again in its own tab after another tab opened it is kept', () => {
    const a = tab();
    type(a, mine, typed);
    const b = tab();
    type(a, mine, later);
    type(b, mine, ''); // empties the text that tab opened with, not the one typed since
    close(a, b);
    expect(tab().cell(mine).value).toBe(later);
  });

  it('tabs on different days: the newest column is offered, and the other comes back under its own day after it is saved', async () => {
    const [a, b] = [tab(), tab()];
    pickDay(a, '2026-11-01');
    type(a, mine, typed);
    type(b, theirs, other);
    close(a, b);
    const first = tab();
    expect([first.cell(mine).value, first.cell(theirs).value]).toEqual(['', other]);
    await save(first, theirs);
    close(first);
    const second = tab();
    expect(second.cell(mine).value).toBe(typed);
    await save(second, mine);
    expect(second.saved.mock.calls[0][0]).toEqual([expect.objectContaining({ date: '2026-11-01' })]);
  });

  it.each(['2026-11-01', '2026-11-26'])('the day %s picked over a kept value moves it, and the next day it is still under that day, once', async (day) => {
    const a = tab();
    type(a, mine, typed);
    close(a);
    const b = tab();
    pickDay(b, '2026-11-01');
    if (day !== '2026-11-01') pickDay(b, day);
    close(b);
    vi.setSystemTime(new Date(2026, 10, 27, 12));
    const c = tab();
    await save(c, mine);
    expect(c.saved.mock.calls[0][0]).toEqual([expect.objectContaining({ date: day })]);
    close(c);
    expect(keptDraft(grid)).toBeNull();
  });

  it('a value typed and closed before the 800 ms wait ends is kept', () => {
    const a = tab();
    fireEvent.change(a.cell(mine), { target: { value: typed } });
    vi.advanceTimersByTime(100);
    close(a);
    expect(tab().cell(mine).value).toBe(typed);
  });

  it('a page from before this one: its draft is offered, and neither page removes what the other typed', async () => {
    localStorage.setItem(grid, inOldForm(old));
    const a = tab();
    expect(a.cell(mine).value).toBe(Object.values(old)[0]);
    type(a, theirs, other);
    localStorage.setItem(grid, inOldForm(old)); // the older page stores its whole draft again
    close(a);
    const b = tab();
    expect([b.cell(mine).value, b.cell(theirs).value]).toEqual([Object.values(old)[0], other]);
    localStorage.removeItem(grid); // the older page saved its own
    close(b);
    const c = tab();
    expect([c.cell(mine).value, c.cell(theirs).value]).toEqual(['', other]);
    localStorage.setItem(grid, inOldForm(old));
    close(c);
    const d = tab();
    await save(d, mine); // this page saves the older page's value with its own
    expect(keptDraft(grid)).toBeNull();
  });

  it('storage full: the value stays on screen, and the text kept before it is still offered', () => {
    const a = tab();
    type(a, mine, typed);
    close(a);
    const b = tab();
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    type(b, mine, later);
    expect(b.cell(mine).value).toBe(later);
    close(b);
    full.mockRestore();
    expect(tab().cell(mine).value).toBe(typed);
  });

  it('storage that has room again keeps the value at the next keystroke and lets the older text go', () => {
    const a = tab();
    type(a, mine, typed);
    close(a);
    const b = tab();
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    type(b, mine, '9');
    full.mockRestore();
    type(b, mine, later);
    expect(keptDraft(grid)).toContain(later);
  });

  it('a draft of another record in this browser is not offered, and is not removed by typing here', () => {
    const a = tab();
    type(a, mine, typed);
    close(a);
    const key = draftKeys(grid)[0];
    const foreign = localStorage.getItem(key)!.replace(JSON.stringify(chosenRecord()), JSON.stringify(chosenRecord('dropbox')));
    expect(foreign).not.toBe(localStorage.getItem(key));
    localStorage.setItem(key, foreign);
    const b = tab();
    expect(b.cell(mine).value).toBe('');
    type(b, mine, later);
    type(b, mine, '');
    expect(localStorage.getItem(key)).toBe(foreign);
  });

  it('a draft typed under an earlier erase is not offered', () => {
    const a = tab();
    type(a, mine, typed);
    close(a);
    const shown = vi.spyOn(roadmapData, 'getShownErase').mockReturnValue('later');
    expect(tab().cell(mine).value).toBe('');
    shown.mockRestore();
  });

  it('log-off asks first while any tab holds a draft', () => {
    expect(hasUnfinished()).toBe(false);
    type(tab(), mine, typed);
    expect(hasUnfinished()).toBe(true);
  });
});

describe('US-03 AC5b: what a later load reads of a value this page only showed', () => {
  const grid = (legacy: 'si' | 'conventional' = 'si') => renderHook(() => useMatrixDraft<'ldl'>(BT_TIMELINE_DRAFT_KEY, {
    onScreen: () => true, rowsUnder: () => ({ ldl: null }), legacyUnit: () => legacy,
  }));
  const LDL = [null, 'ldl'] as [null, 'ldl'];

  it('a save refused here keeps its reason', () => {
    const a = grid();
    act(() => a.result.current.type(LDL, '3.4', 'si'));
    a.unmount();
    const b = grid();
    act(() => b.result.current.settle([[null, ['ldl'], 'synthetic reason']]));
    b.unmount();
    const c = grid();
    expect([c.result.current.draft.values.ldl, c.result.current.refusal(LDL)]).toEqual(['3.4', 'synthetic reason']);
  });

  it('a value typed on this page reads in the unit it was switched to after the grid was drawn again', () => {
    const a = grid();
    act(() => a.result.current.type(LDL, '130', 'si'));
    a.unmount();
    const b = grid();
    act(() => b.result.current.restamp('ldl', 'si', 'conventional'));
    b.unmount();
    expect(grid().result.current.unitOf(LDL)).toBe('conventional');
  });

  it('a value kept with no unit keeps the unit of the first load that read it', () => {
    localStorage.setItem(BT_TIMELINE_DRAFT_KEY, inOldForm({ ldl: '3.5' }));
    grid('si').unmount();
    expect(grid('conventional').result.current.unitOf(LDL)).toBe('si');
  });
});
