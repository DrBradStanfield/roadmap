// @vitest-environment jsdom
import { BatchDateCell, SAVE_ERRORS, MOVE_CHANGED, MOVE_LPA, MOVE_TYPED, getShownErase, FROM, TO, NOW, file, day, wait, matrix } from './MoveTestPanel.test-helpers';
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, act, within } from '@testing-library/react';
import { createCoreRow } from '@roadmap/health-core/blood-tests';
import { pickDraftDate } from '../testing/matrix-gestures';

describe('US-04 AC5: the saved column header', () => {
  it('is a button titled "Change this test\'s date" on the blood test matrix', () => {
    const { header } = matrix();
    expect(header(FROM).title).toBe("Change this test's date");
  });

  it('stays a plain header without a move (the vitals matrix)', () => {
    const view = render(<BatchDateCell date={FROM} pinned={false}/>);
    expect(view.container.querySelector('button')).toBeNull();
  });

  it('picking a day writes nothing and opens a panel naming every value that moves', async () => {
    const { pick, panel, onMove } = matrix();
    pick(FROM, TO);
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()!.textContent).toContain("Move the blood test from 12 Mar '24 to 21 Feb '24? 3 values move.");
    const listed = Array.from(panel()!.querySelectorAll('li')).map(li => li.textContent);
    expect(listed).toEqual(['LDL cholesterol 3.2 mmol/L', 'PSA 1.1 ng/mL', 'Ferritin 210 µg/L']);
  });

  it('brings the panel into view, since on a phone it opens below the whole table', async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    try {
      const { pick, panel } = matrix();
      pick(FROM, TO);
      await wait(0);
      expect(scrolled.mock.contexts[0]).toBe(panel());
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it('is disabled while its column holds typed text', async () => {
    const { view, header } = matrix();
    const fromCell = view.container.querySelectorAll<HTMLInputElement>('[data-metric="apob"] .bt-cell-backfill input')[1];
    fireEvent.change(fromCell, { target: { value: '0.9' } });
    expect(header(FROM).disabled).toBe(true);
  });

  it('Cancel closes the panel and writes nothing', async () => {
    const { pick, panel, onMove } = matrix();
    pick(FROM, TO);
    fireEvent.click(within(panel()!).getByRole('button', { name: 'Cancel' }));
    expect(panel()).toBeNull();
    expect(onMove).not.toHaveBeenCalled();
  });
});

describe('US-04 AC5: the panel', () => {
  it('Move moves the shown rows and says where they went', async () => {
    const { pick, moveButton, panel, status, onMove } = matrix();
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1'], {}, getShownErase());
    expect(panel()).toBeNull();
    expect(status()).toBe("Moved to 21 Feb '24.");
  });

  it('asks about each clash with no default, and Move waits for the answer', async () => {
    file.labValues.push(createCoreRow({ id: 'ldlT', metric: 'ldl', value: 2.9, recordedAt: day(TO), createdAt: day(TO) }));
    const { pick, moveButton, panel, onMove } = matrix();
    pick(FROM, TO);
    const radios = within(panel()!).getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map(r => r.parentElement!.textContent)).toEqual([' keep 2.9 mmol/L (already there)', ' use 3.2 mmol/L (moving)']);
    expect(panel()!.querySelector('legend')!.textContent).toBe("LDL cholesterol on 21 Feb '24:");
    expect(radios.some(r => r.checked)).toBe(false);
    expect(moveButton().disabled).toBe(true);
    fireEvent.click(radios[0]);
    expect(moveButton().disabled).toBe(false);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1'], { ldlT: 'held' }, getShownErase());
  });

  it('marks a value already on the new day as the same, and asks nothing about it', () => {
    file.labValues.push(createCoreRow({ id: 'ldlT', metric: 'ldl', value: 3.2, recordedAt: day(TO), createdAt: day(TO) }));
    const { pick, panel, moveButton } = matrix();
    pick(FROM, TO);
    expect(within(panel()!).queryAllByRole('radio')).toEqual([]);
    expect(panel()!.querySelector('li')!.textContent).toBe('LDL cholesterol 3.2 mmol/L (already there, same value)');
    expect(moveButton().disabled).toBe(false);
  });

  it('says an uploaded report keeps its own date', () => {
    file.documents.push({ id: 'd1', title: 'Labs', type: 'pathology_report', date: FROM, fileRef: '', contentHash: '', mimeType: '', extractedText: '', addedAt: NOW });
    const { pick, panel } = matrix();
    pick(FROM, TO);
    expect(panel()!.textContent).toContain('The uploaded report keeps its own date.');
  });

  it('a changed test closes the panel and says nothing moved', async () => {
    const { pick, moveButton, panel, status } = matrix(vi.fn().mockResolvedValue({ status: 'changed' }));
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(panel()).toBeNull();
    expect(status()).toBe(MOVE_CHANGED);
  });

  it('a refused move keeps the panel open with the reason', async () => {
    const refusal = { ok: false, reason: 'future-date', message: 'x' };
    const { pick, moveButton, panel } = matrix(vi.fn().mockResolvedValue({ status: 'invalid', refusal }));
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(panel()!.textContent).toContain('That day has not happened yet.');
  });

  // US-04 AC5c (lead H400): a move whose save throws ends as a failed save, never stuck saving.
  it('a move that throws gives Move and Cancel back, says the error words, and lets no rejection escape', async () => {
    const escaped = vi.fn();
    process.on('unhandledRejection', escaped);
    try {
      const { pick, moveButton, panel, onMove } = matrix(vi.fn().mockRejectedValue(new Error('store threw')));
      pick(FROM, TO);
      fireEvent.click(moveButton());
      await wait(0);
      expect(onMove).toHaveBeenCalledTimes(1);
      expect(moveButton().disabled).toBe(false);
      expect(within(panel()!).getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(false);
      expect(panel()!.querySelector('.alr-add-notice')?.textContent).toBe(SAVE_ERRORS.error);
      vi.useRealTimers(); // node reports an unhandled rejection a macrotask later
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
      expect(escaped).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', escaped);
    }
  });

  it('a day holding two values for one test is refused before Move is offered', () => {
    file.labValues.push(createCoreRow({ id: 'ldl1b', metric: 'ldl', value: 3.3, recordedAt: FROM, createdAt: day(FROM) }));
    const { pick, panel } = matrix();
    pick(FROM, TO);
    expect(panel()!.textContent).toContain("This test has two values for LDL cholesterol on 12 Mar '24. Correct one first.");
    expect(within(panel()!).queryByRole('button', { name: 'Move' })).toBeNull();
  });

  it('typing into the column after the panel opened writes nothing at the press (Codex R2)', async () => {
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    pick(FROM, TO);
    const fromCell = view.container.querySelectorAll<HTMLInputElement>('[data-metric="apob"] .bt-cell-backfill input')[1];
    fireEvent.change(fromCell, { target: { value: '0.9' } });
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe(MOVE_TYPED);
  });

  it('an open editor on the column at the press writes nothing (adversary R5)', async () => {
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    pick(FROM, TO);
    const ldlCells = view.container.querySelectorAll<HTMLElement>('[data-metric="ldl"] .bt-cell-clickable');
    fireEvent.click(ldlCells[ldlCells.length - 1]); // FROM's LDL, the later column
    expect(view.container.querySelector('[data-metric="ldl"] input')).not.toBeNull();
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe(MOVE_TYPED);
  });

  // US-04 AC5b: the new day's column too. The moved row would fill the slot a
  // typed value waits in, and that value would leave the page unsaved.
  it('typed text in the new day\'s column writes nothing at the press, and says which day (AC5b)', async () => {
    file.labValues.push(createCoreRow({ id: 'hdlT', metric: 'hdl', value: 1.4, recordedAt: day(TO), createdAt: day(TO) }));
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    const toLdl = view.container.querySelectorAll<HTMLInputElement>('[data-metric="ldl"] .bt-cell-backfill input');
    expect(toLdl).toHaveLength(1); // TO's empty LDL cell: the slot the moving LDL takes
    fireEvent.change(toLdl[0], { target: { value: '3.0' } });
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe("Save or clear the values you typed on 21 Feb '24 first.");
    expect((view.container.querySelector('[data-metric="ldl"] .bt-cell-backfill input') as HTMLInputElement).value).toBe('3.0');
  });

  it('an open editor in the new day\'s column at the press writes nothing (AC5b)', async () => {
    file.labValues.push(createCoreRow({ id: 'hdlT', metric: 'hdl', value: 1.4, recordedAt: day(TO), createdAt: day(TO) }));
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    pick(FROM, TO);
    fireEvent.click(view.container.querySelector<HTMLElement>('[data-metric="hdl"] .bt-cell-clickable')!); // TO's HDL, the only one
    expect(view.container.querySelector('[data-metric="hdl"] input')).not.toBeNull();
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe("Save or clear the values you typed on 21 Feb '24 first.");
  });

  it('a New column dated the new day, with a value typed, writes nothing at the press (AC5b)', async () => {
    const { view, pick, moveButton, panel, status, onMove } = matrix();
    const table = view.container.querySelector('.bt-timeline') as HTMLElement;
    pickDraftDate(table, TO);
    fireEvent.change(table.querySelector<HTMLInputElement>('[data-metric="ldl"] .bt-cell-draft input')!, { target: { value: '3.0' } });
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
    expect(status()).toBe("Save or clear the values you typed on 21 Feb '24 first.");
  });

  it('typed text on a third day does not hold the move (AC5b)', async () => {
    file.labValues.push(createCoreRow({ id: 'hdlT', metric: 'hdl', value: 1.4, recordedAt: day(TO), createdAt: day(TO) }));
    const { view, pick, moveButton, onMove } = matrix();
    const oldest = view.container.querySelectorAll<HTMLInputElement>('[data-metric="apob"] .bt-cell-backfill input')[0]; // 5 Jan '23
    fireEvent.change(oldest, { target: { value: '0.9' } });
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1'], {}, getShownErase());
  });

  it('waits while an Lp(a) value on the day has an unanswered check (adversary R1)', () => {
    file.labValues.push(createCoreRow({
      id: 'lpa1', metric: 'lpa', value: 37.44, recordedAt: day(FROM), createdAt: '2026-09-20T04:00:00.000Z', source: 'manual',
    }));
    const { pick, panel, moveButton } = matrix(undefined, 'conventional');
    pick(FROM, TO);
    expect(panel()!.textContent).toContain(MOVE_LPA);
    expect(moveButton().disabled).toBe(true);
  });

  it('enables Move once the Lp(a) check is answered "keep as saved", and moves (Codex R1)', async () => {
    file.labValues.push(createCoreRow({
      id: 'lpa1', metric: 'lpa', value: 37.44, recordedAt: day(FROM), createdAt: '2026-09-20T04:00:00.000Z', source: 'manual',
    }));
    const { view, pick, panel, moveButton, onMove } = matrix(undefined, 'conventional');
    pick(FROM, TO);
    expect(moveButton().disabled).toBe(true);
    fireEvent.click(within(view.container.querySelector<HTMLElement>('.lpa-check')!).getByRole('button', { name: 'Neither of these (keep as saved)' }));
    await wait(0);
    expect(panel()!.textContent).not.toContain(MOVE_LPA);
    expect(moveButton().disabled).toBe(false);
    fireEvent.click(moveButton());
    await wait(0);
    expect(onMove).toHaveBeenCalledWith(FROM, TO, ['ldl1', 'psa1', 'fer1', 'lpa1'], {}, getShownErase());
  });
});

// US-04 AC5d: a Move that fails or is refused says why in an alert; one that lands or finds the test changed does not.
describe('US-04 AC5d: a failed or refused Move is announced', () => {
  it.each([
    ['the write throws', () => vi.fn().mockRejectedValue(new Error('store threw')), () => SAVE_ERRORS.error],
    ['the write answers an error', () => vi.fn().mockResolvedValue({ status: 'error' }), () => SAVE_ERRORS.error],
    ['the record refuses the move', () => vi.fn().mockResolvedValue({ status: 'invalid', refusal: { ok: false, reason: 'future-date', message: 'x' } }), () => 'That day has not happened yet.'],
  ])('%s: the panel\'s line is an alert', async (_case, onMove, words) => {
    const { pick, moveButton, panel } = matrix(onMove());
    pick(FROM, TO);
    expect(within(panel()!).queryByRole('alert')).toBeNull(); // nothing to say before the press
    fireEvent.click(moveButton());
    await wait(0);
    const alert = within(panel()!).getByRole('alert');
    expect([alert.textContent, alert.className]).toEqual([words(), 'alr-add-notice']);
  });

  it.each([['lands', { status: 'ok' }], ['finds the test changed', { status: 'changed' }]])('a move that %s raises no alert', async (_case, outcome) => {
    const { pick, moveButton, view } = matrix(vi.fn().mockResolvedValue(outcome));
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
  });

  it('a second failure is a new alert', async () => {
    const { pick, moveButton, panel } = matrix(vi.fn().mockRejectedValue(new Error('store threw')));
    pick(FROM, TO);
    fireEvent.click(moveButton());
    await wait(0);
    const first = within(panel()!).getByRole('alert');
    fireEvent.click(moveButton());
    expect(within(panel()!).queryByRole('alert')).toBeNull(); // gone while the write runs
    await wait(0);
    expect(within(panel()!).getByRole('alert')).not.toBe(first);
    expect(within(panel()!).getByRole('alert').textContent).toBe(SAVE_ERRORS.error);
  });
});
