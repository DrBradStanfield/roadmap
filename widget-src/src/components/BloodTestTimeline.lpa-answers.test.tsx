// @vitest-environment jsdom
import { trackProductEvent, wait, REST, NBSP, typedRow, NEITHER, mgL, WAIT, KEPT, matrix } from './BloodTestTimeline.lpa-check.test-helpers';
import { describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, act, within } from '@testing-library/react';
import type { MetricType } from '@roadmap/health-core/units';
import { SAVE_ERRORS } from './BloodTestTimeline';
import { getShownErase } from '../lib/roadmap-data';
import { slotOf } from '../lib/matrix-save';
import { press } from '../testing/matrix-gestures';
import { chosenRecord } from '../lib/storage';

describe('US-05 AC3 / US-04 AC1 — one answer, one correction', () => {
  it('all four buttons are disabled while a correction saves: a double click writes once and never says "changed"', async () => {
    const m = matrix();
    let land!: (status: string) => void;
    m.onCorrectValue.mockImplementationOnce(() => new Promise((resolve) => { land = resolve; }));
    m.onCorrectValue.mockResolvedValue('changed'); // what a second correction of the same row would get
    const button = within(m.notices()[0]).getByRole('button', { name: /mg\/dL/ });
    fireEvent.click(button);
    fireEvent.click(button);
    await act(async () => {});
    expect(m.buttons().map((b) => b.disabled)).toEqual([true, true, true, true]);
    fireEvent.click(within(m.notices()[0]).getByRole('button', { name: NEITHER }));
    expect(m.onCorrectValue).toHaveBeenCalledTimes(1);
    expect(m.answers()).toEqual([]); // no outcome yet
    await act(async () => { land('ok'); });
    expect(m.onCorrectValue).toHaveBeenCalledTimes(1);
    expect(m.view.container.textContent).not.toContain(SAVE_ERRORS.changed);
    expect(m.notices()).toHaveLength(0);
    expect(m.answers()).toEqual([{ answer: 'mg/dL' }]);
  });

  it('the event follows the outcome and carries only the label, never a number', async () => {
    for (const [label, answer] of [[/mg\/dL/, 'mg/dL'], ['My report says 156 nmol/L', 'nmol/L'], [mgL(156, 39), 'mg/L'], [NEITHER, 'keep']] as const) {
      cleanup();
      localStorage.clear();
      trackProductEvent.mockClear();
      const m = matrix();
      await m.answer(label);
      const [meta] = m.answers();
      expect(meta).toEqual({ answer });
      expect(JSON.stringify(meta)).not.toMatch(/\d/);
    }
  });
});

// Adversary R9: the check and the cell's own editor correct the same row, and
// the second to land would be refused as "changed". While an Lp(a) value's
// editor is open, the check waits.
describe('US-05 AC3 — the check waits while an Lp(a) value is being corrected in the table', () => {
  it('its buttons are disabled while the editor is open, and free again once it closes', () => {
    const m = matrix();
    expect(m.buttons().every((b) => !b.disabled)).toBe(true);
    fireEvent.click(m.lpaCells()[0]);
    const input = m.view.container.querySelector('[data-metric="lpa"] .bt-cell-correcting input') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(m.buttons().every((b) => b.disabled)).toBe(true);
    expect(within(m.notices()[0]).getByText(WAIT)).toBeTruthy(); // R4: says why
    fireEvent.click(within(m.notices()[0]).getByRole('button', { name: /mg\/dL/ }));
    expect(m.onCorrectValue).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(m.buttons().every((b) => !b.disabled)).toBe(true);
    expect(within(m.notices()[0]).queryByText(WAIT)).toBeNull();
  });

  // Codex R2: an editor's delayed close (its click-away timer) cleared the
  // marker of whichever cell was open by then, freeing the buttons while an
  // Lp(a) editor was still open.
  it('another cell closing late does not free them: an LDL editor, then an Lp(a) one before the LDL click-away timer fires', async () => {
    vi.useFakeTimers();
    try {
      const m = matrix([typedRow({ id: 'ldl0', metricType: 'ldl', value: 3.2 }), typedRow()]);
      const cell = (metric: string) => m.view.container.querySelector<HTMLElement>(`[data-metric="${metric}"] .bt-cell-clickable`)!;
      fireEvent.click(cell('ldl'));
      expect(m.buttons().every((b) => b.disabled)).toBe(false);
      const lpaCell = cell('lpa');
      press(lpaCell); // the LDL editor loses the focus: its click-away timer starts
      fireEvent.click(lpaCell);
      expect(m.view.container.querySelector('[data-metric="lpa"] .bt-cell-correcting input')).toBeTruthy();
      expect(m.buttons().every((b) => b.disabled)).toBe(true);
      await act(async () => { await vi.advanceTimersByTimeAsync(300); });
      expect(m.view.container.querySelector('[data-metric="ldl"] .bt-cell-correcting')).toBeNull();
      expect(m.view.container.querySelector('[data-metric="lpa"] .bt-cell-correcting input')).toBeTruthy();
      expect(m.buttons().every((b) => b.disabled)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

// Adversary R7: a draft or backfill cell losing the focus cleared whichever
// cell was marked active, so an Lp(a) editor opened from it lost its mark and
// freed the check's buttons. A cell clears only its own mark.
describe('US-05 AC3 / US-04 AC1 — a typed cell losing the focus to an Lp(a) editor', () => {
  for (const kind of ['draft', 'backfill'] as const) {
    it(`leaves the check waiting: the ${kind} cell focused, then the Lp(a) value clicked open`, () => {
      const m = matrix([typedRow({ id: 'ldl0', metricType: 'ldl', value: 3.2 }), typedRow()]);
      const cell = m.view.container.querySelector<HTMLInputElement>(`.bt-cell-${kind} input`)!; // another test's empty cell
      fireEvent.pointerDown(cell);
      act(() => cell.focus());
      fireEvent.pointerUp(cell);
      expect(m.buttons().every((b) => !b.disabled)).toBe(true);
      // Safari: the press on the value takes no focus; the editor's own input takes it.
      fireEvent.pointerDown(m.lpaCells()[0]);
      fireEvent.pointerUp(m.lpaCells()[0]);
      fireEvent.click(m.lpaCells()[0]);
      const input = m.view.container.querySelector('[data-metric="lpa"] .bt-cell-correcting input');
      expect(document.activeElement).toBe(input);
      expect(m.buttons().every((b) => b.disabled)).toBe(true);
    });
  }
});

describe('US-05 AC3 — where the focus goes after an answer', () => {
  it('to the next notice, then to the Lp(a) row\'s value, never to the page', async () => {
    const m = matrix([typedRow(), typedRow({ id: 'row1', value: 12, recordedAt: '2026-09-25T00:00:00.000Z' })]);
    await m.answer(NEITHER, 0);
    expect(m.notices()).toHaveLength(1);
    expect(document.activeElement).toBe(m.notices()[0]);
    await wait(REST);
    await m.answer('My report says 50 nmol/L', 0);
    expect(m.notices()).toHaveLength(0);
    const cells = m.lpaCells();
    expect(cells.length).toBeGreaterThan(0);
    expect(document.activeElement).toBe(cells[cells.length - 1]);
    expect(document.activeElement).not.toBe(document.body);
  });
});

// Adversary R1: the first click of a double click unmounts its notice, and
// the next notice moves into place, so the second click answered it too.
describe('US-05 AC3 — a double click answers one question', () => {
  const twoRows = () => matrix([typedRow(), typedRow({ id: 'row1', value: 120, recordedAt: '2026-09-10T00:00:00.000Z' })]);
  const firstButton = (m: ReturnType<typeof matrix>) => m.buttons(0)[0];
  const neither = (m: ReturnType<typeof matrix>) => within(m.notices()[0]).getByRole('button', { name: NEITHER });

  it('a double click on a correction corrects only the first row', async () => {
    const m = twoRows();
    fireEvent.click(firstButton(m), { detail: 1 });
    await wait(0); // the correction lands; the second row's notice moves into place
    expect(m.notices()).toHaveLength(1);
    fireEvent.click(firstButton(m), { detail: 2 });
    await wait(0);
    expect(m.onCorrectValue).toHaveBeenCalledTimes(1);
    expect(m.onCorrectValue).toHaveBeenCalledWith('row0', 390, getShownErase());
    expect(m.notices()).toHaveLength(1);
  });

  it('a double click on Neither keeps only the first row', async () => {
    const m = twoRows();
    fireEvent.click(neither(m), { detail: 1 });
    fireEvent.click(neither(m), { detail: 2 });
    await wait(0);
    expect(JSON.parse(localStorage.getItem('health_roadmap_lpa_check_kept')!)).toEqual([{ id: 'row0', erase: getShownErase(), record: chosenRecord() }]);
    expect(m.notices()).toHaveLength(1);
    expect(m.answers()).toEqual([{ answer: 'keep' }]);
  });

  it('a click that is the second of a double click is never an answer, however late', async () => {
    const m = twoRows();
    await wait(REST);
    fireEvent.click(neither(m), { detail: 2 });
    await wait(0);
    expect(localStorage.getItem('health_roadmap_lpa_check_kept')).toBeNull();
    expect(m.notices()).toHaveLength(2);
  });

  it('every answer button rests for 600 ms after an answer, then answers again', async () => {
    const m = twoRows();
    await m.answer(NEITHER);
    expect(m.buttons(0).every((b) => b.disabled)).toBe(true);
    fireEvent.click(neither(m), { detail: 1 });
    await wait(REST - 50);
    expect(m.notices()).toHaveLength(1);
    expect(m.buttons(0).every((b) => b.disabled)).toBe(true);
    await wait(50);
    expect(m.buttons(0).every((b) => !b.disabled)).toBe(true);
    await m.answer(NEITHER);
    expect(m.notices()).toHaveLength(0);
  });
});

// Codex R1 / adversary R7: the check knew an Lp(a) editor was open only
// from the highlighted cell, which another cell can take while the editor is
// still open, and which a refused save can leave behind. It counts the open
// Lp(a) editors instead.
describe('US-05 AC3 — the check waits for every open Lp(a) editor, not the highlight', () => {
  it('moving from an open Lp(a) editor to a draft cell before its 150 ms click-away timer keeps the answers disabled until the editor closes', async () => {
    const m = matrix();
    fireEvent.click(m.lpaCells()[0]);
    expect(m.buttons().every((b) => b.disabled)).toBe(true);
    press(m.view.container.querySelector<HTMLInputElement>('[data-metric="ldl"] .bt-cell-draft input')!);
    expect(m.view.container.querySelector('[data-metric="lpa"] .bt-cell-correcting input')).toBeTruthy();
    expect(m.buttons().every((b) => b.disabled)).toBe(true);
    expect(within(m.notices()[0]).getByText(WAIT)).toBeTruthy();
    await wait(200); // the editor, untouched, closes
    expect(m.view.container.querySelector('[data-metric="lpa"] .bt-cell-correcting')).toBeNull();
    expect(m.buttons().every((b) => !b.disabled)).toBe(true);
    expect(m.onCorrectValue).not.toHaveBeenCalled();
  });

  it('a chat value refused for a slot another device filled leaves no stale wait: no Lp(a) editor is open', async () => {
    const onSaveBatch = vi.fn().mockResolvedValue(new Map([[slotOf('2026-09-10', 'lpa'), 'changed']]));
    const ldl = typedRow({ id: 'ldl0', metricType: 'ldl', value: 3.2, recordedAt: '2026-09-10T00:00:00.000Z' });
    const m = matrix([typedRow(), ldl], 'conventional', onSaveBatch);
    act(() => { m.prefillRef.current!('lpa' as MetricType, 50, 'conventional', '2026-09-10'); });
    fireEvent.click(m.view.getByRole('button', { name: 'Save typed values' }));
    await wait(0);
    expect(onSaveBatch).toHaveBeenCalledTimes(1);
    // Another device's Lp(a) for that day, written after the fix: the page re-reads the record.
    m.showHistory([typedRow(), ldl, typedRow({ id: 'other', value: 125, recordedAt: '2026-09-10T00:00:00.000Z', createdAt: '2026-10-13T05:00:00.000Z' })]);
    expect(m.view.container.querySelector('.bt-cell-correcting')).toBeNull();
    expect(m.buttons().every((b) => !b.disabled)).toBe(true);
    expect(within(m.notices()[0]).queryByText(WAIT)).toBeNull();
  });
});

// Codex R2 / adversary R3: a live region set to the text it already holds
// changes nothing in the page, so a screen reader says nothing.
describe('US-05 AC3 — the check status region says a repeat too', () => {
  it('two keeps of results from the same day each clear the region, then say it', async () => {
    const m = matrix([typedRow(), typedRow({ id: 'row1', value: 12 })]); // both from 18 September
    await m.answer(NEITHER);
    expect(m.status().textContent).toBe(KEPT());
    await wait(REST);
    fireEvent.click(within(m.notices()[0]).getByRole('button', { name: NEITHER }));
    expect(m.status().textContent).toBe(NBSP); // cleared first: a fresh change
    await wait(0);
    expect(m.status().textContent).toBe(KEPT());
  });
});

// Adversary R8: a correction refused because another device replaced the
// row; the page re-reads the record and the notice goes, so the reason is
// said where it outlives the notice.
describe('US-05 AC3 — an answer refused because the result changed elsewhere', () => {
  it('says "This result changed on another device. Nothing was saved." in the status region, which outlives the notice', async () => {
    const m = matrix();
    m.onCorrectValue.mockResolvedValue('changed');
    await m.answer(/mg\/dL/);
    expect(m.status().textContent).toBe('This result changed on another device. Nothing was saved.');
    m.showHistory([typedRow({ id: 'other', value: 100, createdAt: '2026-10-13T05:00:00.000Z' })]);
    expect(m.notices()).toHaveLength(0);
    expect(m.status().textContent).toBe('This result changed on another device. Nothing was saved.');
    expect(m.answers()).toEqual([]);
  });

  // Adversary R5: the re-read took the notice, and the focus with it, to the page.
  it('moves the focus to the status region, which keeps it once the notice goes', async () => {
    const m = matrix();
    m.onCorrectValue.mockResolvedValue('changed');
    await m.answer(/mg\/dL/);
    expect(document.activeElement).toBe(m.status());
    m.showHistory([typedRow({ id: 'other', value: 100, createdAt: '2026-10-13T05:00:00.000Z' })]);
    expect(m.notices()).toHaveLength(0);
    expect(document.activeElement).toBe(m.status());
  });

  it('moves the focus to the next notice when there is one', async () => {
    const m = matrix([typedRow(), typedRow({ id: 'row1', value: 12, recordedAt: '2026-09-25T00:00:00.000Z' })]);
    const next = m.notices()[1];
    m.onCorrectValue.mockResolvedValue('changed');
    await m.answer(/mg\/dL/, 0);
    expect(document.activeElement).toBe(next);
    m.showHistory([typedRow({ id: 'other', value: 100, createdAt: '2026-10-13T05:00:00.000Z' }), typedRow({ id: 'row1', value: 12, recordedAt: '2026-09-25T00:00:00.000Z' })]);
    expect(document.activeElement).toBe(next);
  });
});

// W1-6 pins: how long the answer buttons rest, and what a retry shows, around
// a save that takes longer than the rest (US-05 AC3).
describe('US-05 AC3 — the answer buttons around a slow save', () => {
  const twoRows = () => matrix([typedRow(), typedRow({ id: 'row1', value: 12, recordedAt: '2026-09-25T00:00:00.000Z' })]);
  /** The next correction waits until the returned function lands it with an outcome. */
  const hold = (m: ReturnType<typeof matrix>) => {
    let land!: (status: string) => void;
    m.onCorrectValue.mockImplementationOnce(() => new Promise((resolve) => { land = resolve; }));
    return (status: string) => act(async () => { land(status); });
  };
  const allDisabled = (m: ReturnType<typeof matrix>, i = 0) => m.buttons(i).every((b) => b.disabled);
  const allFree = (m: ReturnType<typeof matrix>) => m.buttons(0).every((b) => !b.disabled);

  it('P1: a save held past 600 ms keeps every button disabled until it lands, then 600 ms more after ok', async () => {
    const m = twoRows();
    const land = hold(m);
    await m.answer(/mg\/dL/, 0);
    await wait(REST + 400);
    expect(allDisabled(m, 0)).toBe(true);
    expect(allDisabled(m, 1)).toBe(true);
    await land('ok');
    expect(m.notices()).toHaveLength(1);
    expect(allDisabled(m)).toBe(true);
    await wait(REST - 50);
    expect(allDisabled(m)).toBe(true);
    await wait(50);
    expect(allFree(m)).toBe(true);
  });

  it('P2: a save held past 600 ms, then refused: the buttons rest 600 ms more (D1)', async () => {
    const m = matrix();
    const land = hold(m);
    await m.answer(/mg\/dL/);
    await wait(REST + 400);
    expect(allDisabled(m)).toBe(true);
    await land('invalid');
    expect(within(m.notices()[0]).getByText(SAVE_ERRORS.invalid)).toBeTruthy();
    expect(allDisabled(m)).toBe(true);
    await wait(REST - 50);
    expect(allDisabled(m)).toBe(true);
    await wait(50);
    expect(allFree(m)).toBe(true);
  });

  it('P3: a refusal, then a held retry: the old reason clears when the retry starts (D2)', async () => {
    const m = matrix();
    m.onCorrectValue.mockResolvedValueOnce('invalid');
    await m.answer(/mg\/dL/);
    await wait(REST);
    const reason = m.notices()[0].querySelector('[aria-live="polite"]')!;
    expect(reason.textContent).toBe(SAVE_ERRORS.invalid);
    const land = hold(m);
    await m.answer('My report says 156 nmol/L');
    expect(allDisabled(m)).toBe(true);
    expect(reason.textContent).toBe(NBSP);
    await land('ok');
    expect(m.notices()).toHaveLength(0);
  });

  it('P4: changed after a 400 ms save: the buttons rest 600 ms from the outcome, not the click (D1)', async () => {
    const m = matrix();
    const land = hold(m);
    await m.answer(/mg\/dL/);
    await wait(400);
    await land('changed');
    await wait(0); // the region says it a task later
    expect(m.status().textContent).toBe('This result changed on another device. Nothing was saved.');
    await wait(REST - 400 + 50);
    expect(allDisabled(m)).toBe(true);
    await wait(400 - 50);
    expect(allFree(m)).toBe(true);
  });

  // Codex R1 on PR 1772: the re-read that takes notice A can land in the same
  // render as the outcome, so B is then first. The focus follows the row, not the place.
  it('P6: changed, with the re-read that takes A in the same render: the focus goes to B, never C', async () => {
    const b = typedRow({ id: 'row1', value: 12, recordedAt: '2026-09-25T00:00:00.000Z' });
    const c = typedRow({ id: 'row2', value: 24, recordedAt: '2026-09-28T00:00:00.000Z' });
    const m = matrix([typedRow(), b, c]);
    const [, noticeB, noticeC] = m.notices();
    let land!: (status: string) => void;
    m.onCorrectValue.mockImplementationOnce(() => new Promise((resolve) => { land = resolve; }));
    await m.answer(/mg\/dL/, 0);
    await act(async () => {
      land('changed');
      await Promise.resolve();
      await Promise.resolve();
      m.showHistory([typedRow({ id: 'other', value: 100, createdAt: '2026-10-13T05:00:00.000Z' }), b, c]);
    });
    expect(m.notices()).toEqual([noticeB, noticeC]);
    expect(document.activeElement).toBe(noticeB);
  });

  it('P5: unmounted while the buttons rest: no timer is left and nothing runs after', async () => {
    const m = matrix();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await m.answer(NEITHER);
      expect(m.notices()).toHaveLength(0);
      expect(vi.getTimerCount()).toBeGreaterThan(0); // the rest
      m.view.unmount();
      expect(vi.getTimerCount()).toBe(0);
      await wait(REST);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });
});
