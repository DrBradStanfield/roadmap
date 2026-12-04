// @vitest-environment jsdom
/**
 * US-03 AC12: Tab out of a matrix commits it in Safari too. WebKit sends no
 * focusin when Tab lands on an <input type="date"> (probed 2026-12-04: Tab
 * from the vitals draft's diastolic to the blood table's date inputs), so
 * the leave was never seen and the draft stayed unsaved. The Tab's keyup
 * lands on the newly focused element: one outside the matrix is leaving it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { useSaveOnLeave } from './useSaveOnLeave';

afterEach(cleanup);

function Matrix({ save }: { save: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  useSaveOnLeave(root, save);
  return (
    <>
      <div ref={root}><input aria-label="Cell"/><input aria-label="Other cell"/></div>
      <input type="date" aria-label="Choose draft batch date"/>
    </>
  );
}

describe('US-03 AC12: a Tab that lands outside the matrix is leaving it', () => {
  it('a Tab keyup on an outside date input, with no focusin (WebKit), commits once', () => {
    const save = vi.fn();
    const view = render(<Matrix save={save}/>);
    fireEvent.input(view.getByLabelText('Cell'), { target: { value: '1' } });
    fireEvent.keyUp(view.getByLabelText('Choose draft batch date'), { key: 'Tab' });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a Tab between cells inside commits nothing', () => {
    const save = vi.fn();
    const view = render(<Matrix save={save}/>);
    fireEvent.input(view.getByLabelText('Cell'), { target: { value: '1' } });
    fireEvent.keyUp(view.getByLabelText('Other cell'), { key: 'Tab' });
    expect(save).not.toHaveBeenCalled();
  });

  it('a Tab outside before the person ever entered the matrix commits nothing', () => {
    const save = vi.fn();
    const view = render(<Matrix save={save}/>);
    fireEvent.keyUp(view.getByLabelText('Choose draft batch date'), { key: 'Tab' });
    expect(save).not.toHaveBeenCalled();
  });

  it('a focusin outside, then that Tab\'s keyup outside (Chromium), commits once', () => {
    const save = vi.fn();
    const view = render(<Matrix save={save}/>);
    fireEvent.input(view.getByLabelText('Cell'), { target: { value: '1' } });
    const outside = view.getByLabelText('Choose draft batch date');
    fireEvent.focusIn(outside);
    fireEvent.keyUp(outside, { key: 'Tab' });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
