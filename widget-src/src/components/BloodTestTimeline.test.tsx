// @vitest-environment jsdom
import { wait } from './BloodTestTimeline.test-helpers';
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render, cleanup, fireEvent, act } from '@testing-library/react';
import { toCanonicalValue } from '@roadmap/health-core/units';
import { ValueCell } from './BloodTestTimeline';
import { pressWithoutFocus, releaseMouse } from '../testing/matrix-gestures';
import { getShownErase } from '../lib/roadmap-data';

function editor(props: Partial<Parameters<typeof ValueCell>[0]> = {}) {
  const onCorrect = vi.fn().mockResolvedValue('ok');
  const view = render(
    <ValueCell metric="ldl" display="si" value={3.2} rowId="r1" pinned={false} onCorrect={onCorrect} {...props}/>,
  );
  fireEvent.click(view.getByRole('button'));
  const input = view.container.querySelector('.bt-cell-correcting input') as HTMLInputElement;
  return { view, input, onCorrect };
}

describe('US-04 — the saved-value editor', () => {
  it('US-02 AC4: an untouched stored negative is valid and closes without a correction', async () => {
    const { view, input, onCorrect } = editor({ metric: undefined, display: undefined, value: -2 });
    expect(input.value).toBe('-2');
    expect(input.getAttribute('aria-invalid')).toBe('false');
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).not.toHaveBeenCalled();
    expect(view.container.querySelector('.bt-cell-correcting')).toBeNull();
  });

  it('an emptied editor cancels on Enter and writes nothing', async () => {
    const { view, input, onCorrect } = editor();
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(view.container.querySelector('.bt-cell-correcting')).toBeNull();
    expect(onCorrect).not.toHaveBeenCalled();
  });

  it('an emptied editor cancels on click-away too', async () => {
    const { view, input, onCorrect } = editor();
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    await wait(200);
    expect(view.container.querySelector('.bt-cell-correcting')).toBeNull();
    expect(onCorrect).not.toHaveBeenCalled();
  });

  it('an emptied lab editor cancels as well', async () => {
    const { view, input, onCorrect } = editor({ metric: undefined, display: undefined, value: 45 });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    await wait(200);
    expect(view.container.querySelector('.bt-cell-correcting')).toBeNull();
    expect(onCorrect).not.toHaveBeenCalled();
  });

  it('US-03 AC3: the number already saved, typed again, writes nothing', async () => {
    const { view, input, onCorrect } = editor();
    fireEvent.change(input, { target: { value: '3.20' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).not.toHaveBeenCalled();
    expect(view.container.querySelector('.bt-cell-correcting')).toBeNull();
  });

  it('US-03 AC3: 3.24 typed over a displayed 3.2 is a correction, not rounded away', async () => {
    const { input, onCorrect } = editor();
    fireEvent.change(input, { target: { value: '3.24' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).toHaveBeenCalledWith('r1', 3.24, getShownErase());
  });

  it('US-03 AC3: a lab value re-entered as displayed (1.17 over a stored 1.1655) writes nothing', async () => {
    const { view, input, onCorrect } = editor({ metric: undefined, display: undefined, value: 1.1655 });
    expect(input.value).toBe('1.17');
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).not.toHaveBeenCalled();
    expect(view.container.querySelector('.bt-cell-correcting')).toBeNull();
  });

  it('a changed number is a correction, in the unit it is stored in', async () => {
    const { input, onCorrect } = editor({ display: 'conventional', value: 3.2 });
    fireEvent.change(input, { target: { value: '100' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).toHaveBeenCalledWith('r1', toCanonicalValue('ldl', 100, 'conventional'), getShownErase());
  });

  // US-02 AC7: "1,234" is read in the editor's unit, or asked about.
  it('US-02 AC7: "1,234" in mg/dL triglycerides (both in range) asks and writes nothing', async () => {
    const { view, input, onCorrect } = editor({ metric: 'triglycerides', display: 'conventional', value: 1.5 });
    fireEvent.change(input, { target: { value: '1,234' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).not.toHaveBeenCalled();
    expect(view.getByText('Did you mean 1234 or 1.234?')).toBeTruthy();
  });

  it('US-02 AC7: "1,234" in mmol/L triglycerides asks (the decimal reading is never chosen), and in µmol/L creatinine is 1234', async () => {
    const tg = editor({ metric: 'triglycerides', display: 'si', value: 1.5 });
    fireEvent.change(tg.input, { target: { value: '1,234' } });
    fireEvent.keyDown(tg.input, { key: 'Enter' });
    await wait(0);
    expect(tg.onCorrect).not.toHaveBeenCalled();
    expect(tg.view.getByText('Did you mean 1234 or 1.234?')).toBeTruthy();
    cleanup();
    const cr = editor({ metric: 'creatinine', display: 'si', value: 80 });
    fireEvent.change(cr.input, { target: { value: '1,234' } });
    fireEvent.keyDown(cr.input, { key: 'Enter' });
    await wait(0);
    expect(cr.onCorrect).toHaveBeenCalledWith('r1', 1234, getShownErase());
  });

  it('US-02 AC7: a lab value has no range, so "1,050" asks and writes nothing', async () => {
    const { view, input, onCorrect } = editor({ metric: undefined, display: undefined, value: 45 });
    fireEvent.change(input, { target: { value: '1,050' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).not.toHaveBeenCalled();
    expect(view.getByText('Did you mean 1050 or 1.05?')).toBeTruthy();
  });

  // US-02 AC4: the free-form editor has no clinical range to catch a lost sign.
  it.each(['+54', '-54', '1e1', '1\t2'])('does not correct a lab row from malformed text %j', async text => {
    const { input, onCorrect } = editor({ metric: undefined, display: undefined, value: 45 });
    fireEvent.change(input, { target: { value: text } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).not.toHaveBeenCalled();
    expect(input.getAttribute('aria-invalid')).toBe('true');
  });

  it('a lab value is corrected in the unit it is stored in, as typed', async () => {
    const { input, onCorrect } = editor({ metric: undefined, display: undefined, value: 45 });
    expect(input.value).toBe('45');
    fireEvent.change(input, { target: { value: '54' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).toHaveBeenCalledWith('r1', 54, getShownErase());
  });

  // US-05 AC2: the page's unit switch never changes a lab value's unit, so a
  // press on it is leaving, as anywhere else: the edit saves.
  it('a lab value\'s editor is not closed by a press on the page\'s unit switch: held 1200 ms, it saves as typed', async () => {
    const onCorrect: Mock = vi.fn().mockResolvedValue('ok');
    const view = render(<>
      <ValueCell value={45} rowId="r1" pinned={false} onCorrect={onCorrect}/>
      <button type="button" data-unit-control="all">Units</button>
    </>);
    fireEvent.click(view.getAllByRole('button')[0]);
    const input = view.container.querySelector('.bt-cell-correcting input') as HTMLInputElement;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '54' } });
    const pill = view.getByRole('button', { name: 'Units' });
    pressWithoutFocus(pill);
    await wait(1200);
    releaseMouse(pill);
    await wait(0);
    expect(onCorrect).toHaveBeenCalledWith('r1', 54, getShownErase());
    expect(view.queryByText('Not saved: choose the unit first, then type the value.')).toBeNull();
  });

  it('a value the record refuses keeps the editor open with the reason', async () => {
    const { view, input, onCorrect } = editor();
    onCorrect.mockResolvedValue('invalid');
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(view.getByText('That value is outside the range this record takes.')).toBeTruthy();
  });

  // US-04: a click away and back within the 150 ms window armed the
  // click-away save; an Enter that failed left it armed, and it asked the
  // correction a second time.
  it('an Enter that fails asks the correction once, after a click away and back', async () => {
    const { view, input, onCorrect } = editor();
    onCorrect.mockResolvedValue('error');
    fireEvent.change(input, { target: { value: '3.3' } });
    fireEvent.blur(input);
    fireEvent.focus(input);
    await wait(50);
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    await wait(1200);
    expect(onCorrect).toHaveBeenCalledTimes(1);
    expect(view.getByText('Could not save. Check your connection and try again.')).toBeTruthy();
  });

  // US-04 AC1 (round 5): the correction names the row the editor opened
  // on, and the store refuses it if another writer has replaced that row.
  it('corrects the row it opened on, though the cell has since been given another', async () => {
    const { view, input, onCorrect } = editor();
    view.rerender(<ValueCell metric="ldl" display="si" value={2.5} rowId="r2" pinned={false} onCorrect={onCorrect}/>);
    fireEvent.change(input, { target: { value: '3.3' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(onCorrect).toHaveBeenCalledWith('r1', 3.3, getShownErase());
  });

  it('a value replaced elsewhere closes the editor, and the cell says the edit was not saved', async () => {
    const { view, input, onCorrect } = editor();
    onCorrect.mockResolvedValue('changed');
    fireEvent.change(input, { target: { value: '3.3' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await wait(0);
    expect(view.container.querySelector('.bt-cell-correcting')).toBeNull();
    expect(view.getByText('This value changed on another device, so your edit was not saved.')).toBeTruthy();
  });

  it('offers no editor to a caller with no correction handler (read-only)', () => {
    const view = render(<ValueCell value={45} rowId="r1" pinned={false}/>);
    expect(view.queryByRole('button')).toBeNull();
  });
});
