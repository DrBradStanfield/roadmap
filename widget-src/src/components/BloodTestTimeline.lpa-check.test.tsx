// @vitest-environment jsdom
import { wait, REST, NBSP, typedRow, copy, NOTE, RANGE_NOTE, NEITHER, mgL, capped, WAIT, SAVED, KEPT, matrix } from './BloodTestTimeline.lpa-check.test-helpers';
import { describe, it, expect, vi } from 'vitest';
import { cleanup, act, within } from '@testing-library/react';
import { SAVE_ERRORS } from './BloodTestTimeline';
import { getShownErase } from '../lib/roadmap-data';

describe('US-05 AC3 — the Lp(a) check: a number with its unit', () => {
  it('asks once per row, below the matrix, in these words, with four answers in order and a pointer to the table', () => {
    const m = matrix();
    expect(m.notices()).toHaveLength(1);
    expect(m.notices()[0].closest('.bt-timeline')).toBeTruthy();
    expect(m.notices()[0].querySelector('p')?.textContent).toBe(copy(37));
    expect(m.labels()).toEqual(['My report says 156 mg/dL (saves 390 nmol/L)', 'My report says 156 nmol/L', mgL(156, 39), NEITHER]);
    expect(within(m.notices()[0]).queryByText(WAIT)).toBeNull();
    expect(within(m.notices()[0]).getByText(NOTE)).toBeTruthy();
    expect(within(m.notices()[0]).queryByText(RANGE_NOTE)).toBeNull(); // every button shown
    expect(m.notices()[0].textContent).not.toMatch(/US labs usually|by mistake/);
    expect(m.notices()[0].textContent).not.toMatch(/—/);
  });

  // Clinical ruling R2: a report in mg/L, typed into the mg/L box, was read
  // at the old 0.24 nmol/L per mg/L. The answer corrects it at today's 0.25.
  it('"My report says 156 mg/L" writes one correction of 39 nmol/L (156 x 0.25) and sends mg/L', async () => {
    const m = matrix();
    await m.answer(mgL(156, 39));
    expect(m.onCorrectValue).toHaveBeenCalledTimes(1);
    expect(m.onCorrectValue).toHaveBeenCalledWith('row0', 39, getShownErase());
    expect(m.notices()).toHaveLength(0);
    expect(m.answers()).toEqual([{ answer: 'mg/L' }]);
  });

  it('the mg/L answer that saves the stored value to 12 digits writes nothing, is kept on this device, and sends keep', async () => {
    const m = matrix([typedRow({ value: 0.0025 })]); // typed 0.01 mg/L: 0.01 x 0.25 is 0.0025
    await m.answer(mgL(0.01, 0.0025));
    expect(m.onCorrectValue).not.toHaveBeenCalled();
    expect(m.notices()).toHaveLength(0);
    expect(m.answers()).toEqual([{ answer: 'keep' }]);
    cleanup();
    expect(matrix([typedRow({ value: 0.0025 })]).notices()).toHaveLength(0);
  });

  it('Karen\'s case: 37.44 stored, "My report says 156 mg/dL" writes one correction of 390 nmol/L on that row', async () => {
    const m = matrix();
    await m.answer(/^My report says 156 mg\/dL/);
    expect(m.onCorrectValue).toHaveBeenCalledTimes(1);
    expect(m.onCorrectValue).toHaveBeenCalledWith('row0', 390, getShownErase());
    expect(m.answers()).toEqual([{ answer: 'mg/dL' }]);
  });

  it('"My report says 156 nmol/L" writes one correction, the number on the button', async () => {
    const m = matrix();
    await m.answer('My report says 156 nmol/L');
    expect(m.onCorrectValue).toHaveBeenCalledTimes(1);
    expect(m.onCorrectValue).toHaveBeenCalledWith('row0', 156, getShownErase());
    expect(m.answers()).toEqual([{ answer: 'nmol/L' }]);
  });

  it('a correctly stored connector row (Quest 120 nmol/L): the honest answer, Neither, writes nothing', async () => {
    const m = matrix([typedRow({ value: 120 })]);
    expect(m.notices()[0].querySelector('p')?.textContent).toBe(copy(120));
    // 500 mg/dL is 1250 nmol/L, past the record's 750: that answer saves 750, and a note says why.
    expect(m.labels()).toEqual([capped(500), 'My report says 500 nmol/L', mgL(500, 125), NEITHER]);
    expect(within(m.notices()[0]).getByText(RANGE_NOTE)).toBeTruthy();
    expect(m.onCorrectValue).not.toHaveBeenCalled(); // nothing is written by asking
    await m.answer(NEITHER);
    expect(m.onCorrectValue).not.toHaveBeenCalled();
    expect(m.notices()).toHaveLength(0);
    expect(m.answers()).toEqual([{ answer: 'keep' }]);
    cleanup();
    expect(matrix([typedRow({ value: 120 })]).notices()).toHaveLength(0); // remembered on this device
  });

  it('hides a correction the record would refuse: 200 stored (833.33 typed) offers no 833.33 nmol/L, with the range note', () => {
    const m = matrix([typedRow({ value: 200 })]);
    expect(m.labels()).toEqual([capped(833.33), mgL(833.33, 208.3325), NEITHER]);
    expect(within(m.notices()[0]).getByText(RANGE_NOTE)).toBeTruthy();
  });

  it('hides an mg/L answer past 750 nmol/L too: 740 stored (3083.33 typed)', () => {
    const m = matrix([typedRow({ value: 740 })]);
    expect(m.labels()).toEqual([capped(3083.33), NEITHER]);
    expect(within(m.notices()[0]).getByText(RANGE_NOTE)).toBeTruthy();
  });

  it('shows a correction right at the bound: 180 stored (750 typed) offers 750 nmol/L, with the range note', () => {
    const m = matrix([typedRow({ value: 180 })]);
    expect(m.labels()).toEqual([capped(750), 'My report says 750 nmol/L', mgL(750, 187.5), NEITHER]);
    expect(within(m.notices()[0]).getByText(RANGE_NOTE)).toBeTruthy();
  });

  // Clinical ruling R3: a report above 300 mg/dL is a real result past the
  // record's range. The answer saves the ceiling, 750, and the note stays.
  it('a report above 300 mg/dL saves exactly 750 and sends mg/dL: 180 stored (750 mg/dL typed)', async () => {
    const m = matrix([typedRow({ value: 180 })]);
    await m.answer(capped(750));
    expect(m.onCorrectValue).toHaveBeenCalledTimes(1);
    expect(m.onCorrectValue).toHaveBeenCalledWith('row0', 750, getShownErase());
    expect(m.answers()).toEqual([{ answer: 'mg/dL' }]);
  });

  // Any answer that would save the stored value, to 12 significant digits,
  // writes nothing: a stored 750 (3125 typed) offered the capped mg/dL answer.
  it('a correction that would save the stored value writes nothing, is kept on this device, and sends keep: 750 stored, the capped mg/dL answer', async () => {
    const m = matrix([typedRow({ value: 750 })]);
    expect(m.labels()).toEqual([capped(3125), NEITHER]);
    await m.answer(capped(3125));
    expect(m.onCorrectValue).not.toHaveBeenCalled();
    expect(m.notices()).toHaveLength(0);
    expect(m.answers()).toEqual([{ answer: 'keep' }]);
    expect(m.view.container.querySelector('.lpa-check-status')?.textContent).toBe(KEPT());
    cleanup();
    expect(matrix([typedRow({ value: 750 })]).notices()).toHaveLength(0);
  });

  it('exactly 300 mg/dL is no cap: 28.8 stored (120 typed) saves 300', () => {
    expect(matrix([typedRow({ value: 28.8 })]).labels()[0]).toBe('My report says 120 mg/dL (saves 300 nmol/L)');
    cleanup();
    expect(matrix([typedRow({ value: 72 })]).labels()[0]).toBe('My report says 300 mg/dL (saves 750 nmol/L)');
  });

  it('a decimal typed is kept, never rounded: 10.92 stored was 45.5, and saves 113.75 (mg/dL) or 45.5 (nmol/L)', async () => {
    const m = matrix([typedRow({ value: 10.92 })]);
    expect(m.notices()[0].querySelector('p')?.textContent).toBe(copy(11));
    expect(m.labels()).toEqual(['My report says 45.5 mg/dL (saves 113.75 nmol/L)', 'My report says 45.5 nmol/L', mgL(45.5, 11.375), NEITHER]);
    await m.answer(/mg\/dL/);
    expect(m.onCorrectValue).toHaveBeenCalledWith('row0', 113.75, getShownErase());
    cleanup();
    const n = matrix([typedRow({ value: 10.92 })]);
    await n.answer('My report says 45.5 nmol/L');
    expect(n.onCorrectValue).toHaveBeenCalledWith('row0', 45.5, getShownErase());
  });

  it('asks nothing of a user whose field never showed mg/L', () => {
    expect(matrix([typedRow()], 'si').notices()).toHaveLength(0);
  });

  it('a correction ends the question: the row asked about is no longer active', async () => {
    const m = matrix();
    await m.answer(/mg\/dL/);
    expect(m.notices()).toHaveLength(0);
    // What the page re-reads after the correction: the store's active rows,
    // the old one now entered-in-error, the new one written after the fix.
    m.showHistory([typedRow({ id: 'row1', value: 390, source: 'manual_correction', createdAt: '2026-10-13T03:00:00.000Z', correctsId: 'row0' })]);
    expect(m.notices()).toHaveLength(0);
  });

  it('a correction the record refuses keeps the question, says why in a polite live region, and sends no event', async () => {
    const m = matrix();
    m.onCorrectValue.mockResolvedValue('invalid');
    await m.answer(/mg\/dL/);
    expect(m.notices()).toHaveLength(1);
    const reason = within(m.notices()[0]).getByText(SAVE_ERRORS.invalid);
    expect(reason.closest('[aria-live="polite"]')).toBeTruthy();
    await wait(REST);
    expect(m.buttons().every((b) => !b.disabled)).toBe(true); // free to answer again
    expect(document.activeElement).toBe(m.notices()[0]); // not the page
    expect(m.answers()).toEqual([]);
  });

  // The storefront theme hides `div:empty`, which would take an empty div
  // region out of the page (adversary R3).
  it('the live region is on the page before any refusal, so a screen reader hears it, and is not an empty div', () => {
    const m = matrix();
    const region = m.notices()[0].querySelector('[aria-live="polite"]');
    expect(region).toBeTruthy();
    expect(region!.matches('div:empty')).toBe(false);
  });

  // R4: the notice goes once answered, so the result is said in a region
  // that stays: on the page before the answer, a p (never an empty div).
  it('a correction announces "Saved the result from <date>." in a polite live region that was there before the answer and outlives the notice', async () => {
    const m = matrix();
    const region = m.view.container.querySelector('.lpa-check-status')!;
    expect(region.getAttribute('role')).toBe('status');
    expect(region.tagName).toBe('P');
    expect(region.textContent).toBe(NBSP);
    await m.answer(/mg\/dL/);
    expect(m.notices()).toHaveLength(0);
    expect(m.view.container.querySelector('.lpa-check-status')).toBe(region);
    expect(region.textContent).toBe(SAVED());
  });

  it('a kept answer announces "Kept the result from <date> as saved."', async () => {
    const m = matrix();
    await m.answer(NEITHER);
    expect(m.view.container.querySelector('.lpa-check-status')?.textContent).toBe(KEPT());
  });

  // Adversary R2, Codex R2: a live region set to the text it already holds
  // says nothing, so a second "Saved." went unheard.
  it('two corrections in a row each change what the region says', async () => {
    const m = matrix([typedRow(), typedRow({ id: 'row1', value: 12, recordedAt: '2026-09-25T00:00:00.000Z' })]);
    const region = m.view.container.querySelector('.lpa-check-status')!;
    await m.answer(/mg\/dL/, 0);
    expect(region.textContent).toBe(SAVED());
    await wait(REST);
    await m.answer('My report says 50 nmol/L', 0);
    expect(region.textContent).toBe(SAVED('2026-09-25T00:00:00.000Z'));
    expect(SAVED('2026-09-25T00:00:00.000Z')).not.toBe(SAVED());
  });

  it('two keeps in a row each change what the region says', async () => {
    const m = matrix([typedRow(), typedRow({ id: 'row1', value: 12, recordedAt: '2026-09-25T00:00:00.000Z' })]);
    const region = m.view.container.querySelector('.lpa-check-status')!;
    await m.answer(NEITHER, 0);
    expect(region.textContent).toBe(KEPT());
    await wait(REST);
    await m.answer(NEITHER, 0);
    expect(region.textContent).toBe(KEPT('2026-09-25T00:00:00.000Z'));
    expect(KEPT('2026-09-25T00:00:00.000Z')).not.toBe(KEPT());
  });

  it('a refused correction announces nothing as saved', async () => {
    const m = matrix();
    m.onCorrectValue.mockResolvedValue('error');
    await m.answer(/mg\/dL/);
    expect(m.view.container.querySelector('.lpa-check-status')?.textContent).toBe(NBSP);
  });

  // US-05 AC3a (lead H300): a correction that throws ends as an error, never stuck saving.
  it('a correction that rejects frees the buttons, says the error words, and lets no rejection escape', async () => {
    const escaped = vi.fn();
    process.on('unhandledRejection', escaped);
    try {
      const m = matrix();
      m.onCorrectValue.mockRejectedValue(new Error('store threw'));
      await m.answer(/mg\/dL/);
      expect(within(m.notices()[0]).getByText(SAVE_ERRORS.error)).toBeTruthy();
      await wait(REST);
      expect(m.buttons().every((b) => !b.disabled)).toBe(true);
      expect(m.answers()).toEqual([]);
      vi.useRealTimers(); // node reports an unhandled rejection a macrotask later
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
      expect(escaped).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', escaped);
    }
  });

  it('asks nothing, and holds no region, when no row needs checking', () => {
    expect(matrix([typedRow()], 'si').view.container.querySelector('.lpa-check-status')).toBeNull();
  });

  it('two rows asked about are two notices, each answered on its own', async () => {
    const m = matrix([typedRow(), typedRow({ id: 'row1', value: 12, recordedAt: '2026-09-25T00:00:00.000Z' })]);
    expect(m.notices()).toHaveLength(2);
    expect(m.labels(1)).toEqual(['My report says 50 mg/dL (saves 125 nmol/L)', 'My report says 50 nmol/L', mgL(50, 12.5), NEITHER]);
    await m.answer('My report says 50 nmol/L', 1);
    expect(m.onCorrectValue).toHaveBeenCalledWith('row1', 50, getShownErase());
  });
});
