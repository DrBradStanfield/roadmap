// @vitest-environment jsdom
import { wait, noop, history } from './BloodTestTimeline.test-helpers';
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, fireEvent, act, within } from '@testing-library/react';
import { localDay } from '@roadmap/health-core/merge';
import { toCanonicalValue } from '@roadmap/health-core/units';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { BloodTestTimeline } from './BloodTestTimeline';
import { hidePage, pickDraftDate, press, showPage, turnFrom, typeInto, typeWithoutTap } from '../testing/matrix-gestures';
import { slotOf, type Refused, type SaveTask } from '../lib/matrix-save';

/** The matrix on a page, with a control and some text outside it.
 *  `showHistory` renders the page again over another history. */
function matrix(rows: ApiMeasurement[] = [], onSaveBatch: Mock = vi.fn().mockResolvedValue(new Map())) {
  const onCorrectValue = vi.fn();
  const page = (recorded: ApiMeasurement[]) => (
    <>
      <BloodTestTimeline bloodTestHistory={recorded} unitSystem="si" unitOverrides={{}} onToggleFieldUnit={turnFrom('si')}
        onSaveBatch={onSaveBatch} onCorrectValue={onCorrectValue}
        isSaving={false} hasApiResponse/>
      <button type="button">Elsewhere</button>
      <p>Page text</p>
    </>
  );
  const view = render(page(rows));
  const showHistory = (recorded: ApiMeasurement[]) => view.rerender(page(recorded));
  const root = view.container.querySelector('.bt-timeline') as HTMLElement;
  const header = view.container.querySelector('.bt-header-row') as HTMLElement;
  const row = (label: string) => Array.from(view.container.querySelectorAll('.bt-row'))
    .find((r) => r.querySelector('.bt-name-label')?.textContent === label) as HTMLElement;
  const cell = (label: string) => row(label).querySelector('.bt-cell-draft input') as HTMLInputElement;
  /** A saved column's empty cell for that test. */
  const backfill = (label: string) => row(label).querySelector('.bt-cell-backfill input') as HTMLInputElement;
  const dateCell = header.querySelector('.bt-cell-draft-date') as HTMLButtonElement;
  const dateInput = dateCell.querySelector('input[type="date"]') as HTMLInputElement;
  const elsewhere = view.getByRole('button', { name: 'Elsewhere' });
  const text = view.getByText('Page text');
  /** A tap on text outside the matrix: nothing there takes the focus. */
  const tapText = (pointerId = 1) => {
    fireEvent.pointerDown(text, { pointerId });
    fireEvent.pointerUp(text, { pointerId });
  };
  return { view, root, header, row, cell, backfill, dateCell, dateInput, elsewhere, text, tapText, onSaveBatch, showHistory };
}
/** What one save sent: these tasks, in any order, each as far as it is given. */
function expectSent(onSaveBatch: Mock, call: number, tasks: Array<Partial<SaveTask>>) {
  expect(onSaveBatch.mock.calls[call][0]).toHaveLength(tasks.length);
  expect(onSaveBatch.mock.calls[call][0]).toEqual(expect.arrayContaining(tasks.map((t) => expect.objectContaining(t))));
}
// Read at assertion time, not module load: a run that crosses local midnight stamps rows with the new day.
const localToday = () => localDay(new Date());
const SAME_SLOT = 'This test already has a value on that day in another column.';

describe('US-03 — the draft', () => {
  beforeEach(() => { localStorage.clear(); });

  it('US-03 AC3 AC5 keeps a later backfill hidden while its slot is filled', async () => {
    const day = '2025-01-01';
    let finish!: (answer: Refused) => void;
    const save = vi.fn().mockReturnValueOnce(new Promise<Refused>(r => { finish = r; })).mockResolvedValue(new Map());
    const m = matrix(history([['hdl', 1.4, day]]), save);
    const input = m.backfill('LDL cholesterol');
    typeInto(input, '3.1');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: '3.2' } });
    m.showHistory(history([['hdl', 1.4, day], ['ldl', 3.1, day]]));
    await act(async () => finish(new Map()));
    expect(m.backfill('LDL cholesterol')).toBeNull();
    m.showHistory(history([['hdl', 1.4, day]]));
    expect(m.backfill('LDL cholesterol').value === '3.2').toBe(true);
  });

  it('US-03 AC4 refuses only unchanged cells', async () => {
    let finish!: (answer: Refused) => void;
    const m = matrix([], vi.fn(() => new Promise<Refused>(r => { finish = r; })));
    const input = m.cell('LDL cholesterol');
    typeInto(input, '3.1');
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: '3.2' } });
    await act(async () => finish(new Map([[slotOf(localToday(), 'ldl'), 'error']])));
    expect(input.getAttribute('aria-invalid')).not.toBe('true');
  });

  it.each(['date', 'unit'])('US-03 AC5 keeps the same text after a %s change during save', async what => {
    let finish!: (answer: Refused) => void;
    const m = matrix([], vi.fn(() => new Promise<Refused>(r => { finish = r; })));
    const input = m.cell('LDL cholesterol');
    typeInto(input, '3.1');
    fireEvent.keyDown(input, { key: 'Enter' });
    if (what === 'date') pickDraftDate(m.root, '2025-01-01');
    else fireEvent.click(m.row('LDL cholesterol').querySelector('.bt-unit-chip')!);
    await act(async () => finish(new Map()));
    expect(input.value).not.toBe('');
  });

  // US-02 AC4: unsupported syntax must not turn into another measurement.
  it.each([
    ['HbA1c', '-5'],
    ['HbA1c', '1e1'],
    ['Creatinine', '1\t2'],
  ])('refuses malformed %s text %j without committing a different number', async (label, text) => {
    const m = matrix();
    const input = m.cell(label);
    typeInto(input, text);
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(m.onSaveBatch).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.value).toBe(text);
  });

  it('is labelled as new, so it never repeats a saved column’s header', () => {
    const { header } = matrix(history([['ldl', 3.2, localToday()]]));
    const [saved, draft] = [header.querySelector('.bt-cell-date')!, header.querySelector('.bt-cell-draft-date')!];
    expect(within(draft as HTMLElement).getByText('New')).toBeTruthy();
    expect(draft.textContent).not.toBe(saved.textContent);
  });

  it('keeps typed values when the save does not land, says so, and a retry clears both (US-03 AC4)', async () => {
    const m = matrix([], vi.fn().mockResolvedValueOnce(new Map([[slotOf(localToday(), 'ldl'), 'error']])).mockResolvedValueOnce(new Map()));
    const draft = m.cell('LDL cholesterol');
    typeInto(draft, '3.2');
    fireEvent.keyDown(draft, { key: 'Enter' });
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalled();
    expect(draft.value).toBe('3.2');
    expect(m.view.getByText('Some values did not save. Try again.')).toBeTruthy();

    fireEvent.keyDown(draft, { key: 'Enter' });
    await wait(0);
    expect(m.cell('LDL cholesterol').value).toBe('');
    expect(m.view.queryByText('Some values did not save. Try again.')).toBeNull();
  });

  // US-03 AC3 (review of 2026-09-24): the draft dated onto a saved column, and
  // that column's empty cell, can name one test on one day. Neither is sent
  // while both hold a value; the rest of the draft is.
  it('two cells for one test on one day are an error on both, and neither is sent until one is cleared', async () => {
    const m = matrix(history([['hdl', 1.4, '2026-08-15']]));
    typeInto(m.backfill('LDL cholesterol'), '3.1');
    pickDraftDate(m.root, '2026-08-15');
    typeInto(m.cell('LDL cholesterol'), '3.4');
    typeInto(m.cell('Triglycerides'), '1.1');
    press(m.elsewhere);
    await wait(0);
    expectSent(m.onSaveBatch, 0, [{ date: '2026-08-15', values: { triglycerides: 1.1 } }]);
    expect(within(m.row('LDL cholesterol')).getAllByText(SAME_SLOT)).toHaveLength(2);
    expect(m.cell('LDL cholesterol').value).toBe('3.4');
    expect(m.backfill('LDL cholesterol').value).toBe('3.1');

    typeInto(m.backfill('LDL cholesterol'), '');
    expect(within(m.row('LDL cholesterol')).queryByText(SAME_SLOT)).toBeNull();
    press(m.elsewhere);
    await wait(0);
    expectSent(m.onSaveBatch, 1, [{ date: '2026-08-15', values: { ldl: 3.4 } }]);
  });

  it('a cell the test cannot take stays, with its error; the others are sent', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.2');
    typeInto(m.cell('HDL cholesterol'), '99');
    press(m.elsewhere);
    await wait(0);
    expectSent(m.onSaveBatch, 0, [{ date: localToday(), values: { ldl: 3.2 } }]);
    expect(m.cell('LDL cholesterol').value).toBe('');
    expect(m.cell('HDL cholesterol').value).toBe('99');
    expect(m.cell('HDL cholesterol').getAttribute('aria-invalid')).toBe('true');
    expect(m.view.getByText('Fix invalid values')).toBeTruthy();
  });

  // A draft now outlives the page, so a saved column's empty cell can be
  // filled elsewhere (another device, a connector) while what was typed into
  // it waits. The cell is gone from the screen; what was typed never commits.
  it('never commits a cell that has since been filled elsewhere, and is no longer on screen', async () => {
    const m = matrix(history([['hdl', 1.4, '2026-08-15']]));
    typeInto(m.backfill('LDL cholesterol'), '3.1');
    typeInto(m.cell('Triglycerides'), '1.1');
    m.showHistory(history([['hdl', 1.4, '2026-08-15'], ['ldl', 2.9, '2026-08-15']]));
    expect(m.backfill('LDL cholesterol')).toBeNull();
    press(m.elsewhere);
    await wait(0);
    expectSent(m.onSaveBatch, 0, [{ date: localToday(), values: { triglycerides: 1.1 } }]);
  });

  // US-03 AC2 (review of 2026-09-24, round 3; round 5): the same fill
  // reaches the draft's own slot. The cell shows the clash, and every commit
  // sends it naming the empty slot it was typed against, however often it is
  // typed again, so the record refuses it (Codex R1). Emptied and typed
  // again, it names the row now on screen.
  it('a draft value whose slot was filled elsewhere since it was typed shows the clash, and names the empty slot it was typed against until it is emptied', async () => {
    const filled = history([['hdl', 1.4, '2026-08-15'], ['ldl', 2.9, '2026-08-15']]); // the LDL is row1
    const refusedAsChanged = new Map([[slotOf('2026-08-15', 'ldl'), 'changed']]); // as the store answers
    const m = matrix(history([['hdl', 1.4, '2026-08-15']]), vi.fn().mockResolvedValueOnce(refusedAsChanged).mockResolvedValue(new Map()));
    pickDraftDate(m.root, '2026-08-15');
    typeInto(m.cell('LDL cholesterol'), '3.4');
    m.showHistory(filled);
    expect(within(m.row('LDL cholesterol')).getByText(SAME_SLOT)).toBeTruthy();

    typeInto(m.cell('LDL cholesterol'), '3.5'); // typed again
    press(m.elsewhere);
    await wait(0);
    expectSent(m.onSaveBatch, 0, [{ date: '2026-08-15', values: { ldl: 3.5 }, expected: { ldl: null } }]);
    expect(within(m.row('LDL cholesterol')).getByText(SAME_SLOT)).toBeTruthy();

    typeInto(m.cell('LDL cholesterol'), '');
    typeInto(m.cell('LDL cholesterol'), '3.6'); // with 2.9 on screen
    expect(within(m.row('LDL cholesterol')).queryByText(SAME_SLOT)).toBeNull();
    press(m.elsewhere);
    await wait(0);
    expectSent(m.onSaveBatch, 1, [{ date: '2026-08-15', values: { ldl: 3.6 }, expected: { ldl: 'row1' } }]);
  });

  // Round 5: a saved column's cell refused because another writer filled its
  // slot leaves the screen once the page shows that value. Nothing is left
  // for the user to fix, so the matrix no longer says a save failed.
  it('a refused cell that has left the screen no longer holds up the "did not save" line', async () => {
    const refusedAsChanged = new Map([[slotOf('2026-08-15', 'ldl'), 'changed']]);
    const m = matrix(history([['hdl', 1.4, '2026-08-15']]), vi.fn().mockResolvedValue(refusedAsChanged));
    typeInto(m.backfill('LDL cholesterol'), '3.1');
    press(m.elsewhere);
    await wait(0);
    expect(m.view.getByText('Some values did not save. Try again.')).toBeTruthy();
    m.showHistory(history([['hdl', 1.4, '2026-08-15'], ['ldl', 2.9, '2026-08-15']]));
    expect(m.backfill('LDL cholesterol')).toBeNull();
    expect(m.view.queryByText('Some values did not save. Try again.')).toBeNull();
  });

  it('keeps a typed draft across a reload, unsaved', () => {
    const first = matrix();
    typeInto(first.cell('LDL cholesterol'), '3.2');
    first.view.unmount();
    const again = matrix();
    expect(again.cell('LDL cholesterol').value).toBe('3.2');
    expect(again.dateInput.value).toBe(localToday());
    expect(first.onSaveBatch).not.toHaveBeenCalled();
  });

  it('leaves the device only once the save is accepted, not when it starts', async () => {
    let accept: (refused: Refused) => void = noop;
    const first = matrix([], vi.fn(() => new Promise<Refused>((resolve) => { accept = resolve; })));
    typeInto(first.cell('LDL cholesterol'), '3.2');
    press(first.elsewhere);
    await wait(0);
    expect(first.onSaveBatch).toHaveBeenCalledTimes(1);
    // The same device, read while the save is still running: the draft is there.
    const whileSaving = render(<BloodTestTimeline bloodTestHistory={[]} unitSystem="si" unitOverrides={{}}
      onToggleFieldUnit={turnFrom('si')} onSaveBatch={vi.fn()} isSaving={false} hasApiResponse/>);
    const ldl = within(whileSaving.container).getByText('LDL cholesterol').closest('.bt-row')!;
    expect((ldl.querySelector('.bt-cell-draft input') as HTMLInputElement).value).toBe('3.2');
    whileSaving.unmount();

    await act(async () => { accept(new Map()); });
    first.view.unmount();
    expect(matrix().cell('LDL cholesterol').value).toBe('');
  });
});

// US-03 AC5: what is typed commits when the user leaves the matrix, presses
// Enter or the tick; never while the user is still in it, and never because
// the page was put away.
describe('US-03 AC5 — the matrix commits when you leave it', () => {
  beforeEach(() => { localStorage.clear(); });

  it('moving from cell to cell never commits, however long it takes; leaving then commits once', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.2');
    typeInto(m.cell('HDL cholesterol'), '1'); // on its way to 1.4
    await wait(5000);
    expect(m.onSaveBatch).not.toHaveBeenCalled();
    expect(m.cell('HDL cholesterol').value).toBe('1');

    fireEvent.change(m.cell('HDL cholesterol'), { target: { value: '1.4' } });
    press(m.elsewhere);
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
    expectSent(m.onSaveBatch, 0, [{ date: localToday(), values: { ldl: 3.2 } }, { date: localToday(), values: { hdl: 1.4 } }]);
  });

  // US-02 AC7: in µmol/L, "1,234" creatinine can only be 1234 (1.234 is below
  // the range); in mmol/L, "1,234" triglycerides fits only as 1.234, a decimal
  // reading, which is never chosen: it stays in the draft, asking.
  it('US-02 AC7: a draft "1,234" saves thousands below which the decimal reading falls, and asks otherwise', async () => {
    const m = matrix();
    typeInto(m.cell('Creatinine'), '1,234');
    typeInto(m.cell('Triglycerides'), '1,234');
    press(m.elsewhere);
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
    expectSent(m.onSaveBatch, 0, [{ date: localToday(), values: { creatinine: 1234 } }]);
    expect(m.cell('Triglycerides').value).toBe('1,234');
    expect(m.view.getByText('Did you mean 1234 or 1.234?')).toBeTruthy();
  });

  it('a press outside the matrix commits, once', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.2');
    typeInto(m.cell('HDL cholesterol'), '1.4');
    press(m.elsewhere);
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
    expectSent(m.onSaveBatch, 0, [{ date: localToday(), values: { ldl: 3.2 } }, { date: localToday(), values: { hdl: 1.4 } }]);
    await wait(5000);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
  });

  // 2026-09-24: a finger that lands outside the matrix to scroll the page is
  // not leaving it. The browser cancels a pointer that becomes a scroll, and
  // "3." saved on the way to 3.2 would have been a row, then a correction.
  it('a touch outside that turns into a scroll does not commit; a tap then commits the finished number', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.'); // on its way to 3.2
    fireEvent.pointerDown(m.text, { pointerId: 7 });
    fireEvent.pointerCancel(m.text, { pointerId: 7 }); // the page scrolls
    fireEvent.pointerUp(m.text, { pointerId: 7 });
    await wait(5000);
    expect(m.onSaveBatch).not.toHaveBeenCalled();
    expect(m.cell('LDL cholesterol').value).toBe('3.');

    typeWithoutTap(m.cell('LDL cholesterol'), '3.2');
    m.tapText(8);
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
    expectSent(m.onSaveBatch, 0, [{ date: localToday(), values: { ldl: 3.2 } }]);
  });

  it('a tap outside on nothing focusable commits, once', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.2');
    m.tapText(8);
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
    expectSent(m.onSaveBatch, 0, [{ date: localToday(), values: { ldl: 3.2 } }]);
    m.tapText(9);
    await wait(5000);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
  });

  // Review of 2026-09-24: iOS keeps the focus in a cell after a tap on blank
  // space, so a second value is typed with no new tap.
  it('after a commit, a value typed into the cell that kept the focus commits on the next leave', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.2');
    m.tapText(8);
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(m.cell('LDL cholesterol'));

    typeWithoutTap(m.cell('LDL cholesterol'), '3.5');
    m.tapText(9);
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(2);
    expectSent(m.onSaveBatch, 1, [{ date: localToday(), values: { ldl: 3.5 } }]);
  });

  it('a focus outside the matrix commits, once', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.2');
    act(() => m.elsewhere.focus()); // Tab
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);
    expectSent(m.onSaveBatch, 0, [{ date: localToday(), values: { ldl: 3.2 } }]);
  });

  it('Enter commits at once, and so does the tick', async () => {
    const m = matrix();
    const ldl = m.cell('LDL cholesterol');
    typeInto(ldl, '3.2');
    fireEvent.keyDown(ldl, { key: 'Enter' });
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(1);

    typeInto(m.cell('HDL cholesterol'), '1.4');
    fireEvent.click(m.view.getByRole('button', { name: 'Save typed values' }));
    await wait(0);
    expect(m.onSaveBatch).toHaveBeenCalledTimes(2);
  });

  // Review of 2026-09-24 (D3): the page hiding used to save, and cleared the
  // draft as its save began; a phone that never came back lost the values.
  it('the page hiding commits nothing; the draft is there when it comes back, and after a reload, to commit then', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.2');
    hidePage();
    await wait(5000);
    expect(m.onSaveBatch).not.toHaveBeenCalled();
    showPage();
    expect(m.cell('LDL cholesterol').value).toBe('3.2');
    m.view.unmount();

    const again = matrix();
    expect(again.cell('LDL cholesterol').value).toBe('3.2');
    press(again.cell('LDL cholesterol'));
    press(again.elsewhere);
    await wait(0);
    expectSent(again.onSaveBatch, 0, [{ date: localToday(), values: { ldl: 3.2 } }]);
  });

  it('the date picker, opened by a press, never commits; leaving commits under the picked date', async () => {
    const m = matrix();
    typeInto(m.cell('LDL cholesterol'), '3.2');
    fireEvent.pointerDown(m.dateCell); // Safari never gives the button focus
    fireEvent.pointerUp(m.dateCell);
    fireEvent.click(m.dateCell);
    act(() => m.dateInput.focus());
    await wait(3000); // a person choosing a date
    fireEvent.change(m.dateInput, { target: { value: '2026-08-15' } });
    act(() => m.dateInput.blur()); // iOS "Done"
    await wait(5000);
    expect(m.onSaveBatch).not.toHaveBeenCalled();

    press(m.elsewhere);
    await wait(0);
    expectSent(m.onSaveBatch, 0, [{ date: '2026-08-15', values: { ldl: 3.2 } }]);
  });

  it('the date picker, opened from the keyboard, never commits; tabbing out commits under the picked date', async () => {
    const m = matrix();
    const ldl = m.cell('LDL cholesterol');
    act(() => ldl.focus());
    fireEvent.keyUp(ldl, { key: 'Tab' }); // Tab lands here: the user is in (US-16 AC1a)
    fireEvent.change(ldl, { target: { value: '3.2' } });
    act(() => m.dateCell.focus()); // Tab
    fireEvent.click(m.dateCell); // Enter or Space
    act(() => m.dateInput.focus());
    fireEvent.change(m.dateInput, { target: { value: '2026-08-15' } });
    await wait(5000);
    expect(m.onSaveBatch).not.toHaveBeenCalled();

    act(() => m.elsewhere.focus()); // Tab, out of the matrix
    await wait(0);
    expectSent(m.onSaveBatch, 0, [{ date: '2026-08-15', values: { ldl: 3.2 } }]);
  });
});

// US-07 AC5: an editable cell shows the plain value, the number the draft
describe('US-07 AC5: a lipid cell shows its plain value without a grade', () => {
  const cellOf = (metric: string, value: number, unitOverrides: Record<string, 'si' | 'conventional'> = {}) => {
    const view = render(
      <BloodTestTimeline bloodTestHistory={history([[metric, value, '2026-09-01']])} unitSystem="si" unitOverrides={unitOverrides}
        onToggleFieldUnit={turnFrom('si')} onSaveBatch={vi.fn()} onCorrectValue={vi.fn()} isSaving={false} hasApiResponse/>,
    );
    const r = Array.from(view.container.querySelectorAll('.bt-row')).find((row) => row.querySelector('.bt-cell-value .bt-value-num'))!;
    return [r.querySelector('.bt-ref-label')?.textContent, r.querySelector('.bt-value-num')?.textContent, r.querySelector('.bt-cell-value .bt-status-tick')?.className];
  };

  it('LDL 54 mg/dL shown in mmol/L reads 1.4 beside "<1.4"', () => {
    expect(cellOf('ldl', toCanonicalValue('ldl', 54, 'conventional')))
      .toEqual([undefined, '1.4', undefined]);
  });

  it('LDL 1.40 mmol/L shown in mg/dL reads 54 beside "<55"', () => {
    expect(cellOf('ldl', 1.4, { ldlC: 'conventional' }))
      .toEqual([undefined, '54', undefined]);
  });

  it('a value typed in the shown unit reads as typed', () => {
    expect(cellOf('ldl', 1.4)[1]).toBe('1.4');
    expect(cellOf('apob', 0.49)[1]).toBe('0.49');
  });
});

// US-12: the header's way into the upload. My data's table (MyDataTable.tsx),
// the one page that draws this matrix, always passes onUploadClick; the
// tests' own matrices pass none.
describe('US-12: the Blood Test Results header\'s upload button', () => {
  const actions = (onUploadClick?: () => void) => render(
    <BloodTestTimeline bloodTestHistory={[]} unitSystem="si" unitOverrides={{}} onToggleFieldUnit={turnFrom('si')}
      onSaveBatch={vi.fn()} isSaving={false} hasApiResponse onUploadClick={onUploadClick}/>,
  ).container.querySelector('.bt-timeline-actions') as HTMLElement;
  const NAME = 'Upload labs';

  it('with onUploadClick, as My data\'s table passes it: one enabled button, and a click opens the upload', () => {
    const onUploadClick = vi.fn();
    const [button, ...more] = within(actions(onUploadClick)).getAllByRole('button') as HTMLButtonElement[];
    expect(more).toEqual([]);
    expect(button.textContent).toBe(NAME);
    expect(button.className).toBe('btn-primary upload-lab-btn');
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onUploadClick).toHaveBeenCalledTimes(1);
  });

  it('with no onUploadClick: no upload button', () => {
    expect(within(actions()).queryByRole('button', { name: NAME })).toBeNull();
  });
});
