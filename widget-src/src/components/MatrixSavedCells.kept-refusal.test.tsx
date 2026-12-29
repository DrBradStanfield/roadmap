// @vitest-environment jsdom
/** US-02 AC4b: the message of a refused correction goes when it no longer fits, in its cell and in the page's status line. Synthetic values. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { NUMERIC_SYNTAX_GUIDANCE } from '@roadmap/health-core/cell-input';
import { UNIT_CHANGED } from '../lib/value-cell-state';
import { SAVE_ERRORS, useLiveRegion, ValueCell } from './MatrixSavedCells';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const MAX = 'Max 300 kg';
let say: (message: string) => void;
const onCorrect = vi.fn();
function Page({ values, historyRow, display = 'si' }: { values: number[]; historyRow: boolean; display?: 'si' | 'conventional' }) {
  const [speak, region] = useLiveRegion('page-status', '');
  say = speak;
  return <>{values.map((value, i) => <ValueCell key={i} metric="weight" display={display} value={value} rowId={`r${i}`} pinned={false} historyRow={historyRow} onCorrect={onCorrect} say={speak}/>)}{region}</>;
}
const wait = (ms = 1500) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const status = () => document.querySelector('.page-status')!.textContent;
const inCells = () => [...document.querySelectorAll('.bt-input-error-text')].map(e => e.textContent);
const open = (i: number) => fireEvent.click(document.querySelectorAll('.bt-cell-clickable')[i]);
const editor = () => document.querySelector<HTMLInputElement>('.bt-cell-correcting input')!;
const refuse = async (i: number, text: string) => { open(i); fireEvent.change(editor(), { target: { value: text } }); fireEvent.blur(editor()); await wait(); await wait(0); };

for (const historyRow of [false, true]) {
  const page = (values: number[], display?: 'conventional') => <Page values={values} historyRow={historyRow} display={display}/>;
  const where = historyRow ? 'value page' : 'table';

  it(`${where}: opening the cell again takes the message out of the status line; saved, escaped or left unchanged, it stays out`, async () => {
    onCorrect.mockResolvedValue('ok');
    for (const end of [() => { fireEvent.change(editor(), { target: { value: '81' } }); fireEvent.keyDown(editor(), { key: 'Enter' }); }, () => fireEvent.keyDown(editor(), { key: 'Escape' }), () => fireEvent.blur(editor())]) {
      render(page([80]));
      await refuse(0, '8 H');
      expect([status(), inCells()]).toEqual([NUMERIC_SYNTAX_GUIDANCE, [NUMERIC_SYNTAX_GUIDANCE]]);
      open(0);
      end();
      await wait();
      expect([editor(), status(), inCells()]).toEqual([null, '', []]);
      cleanup();
    }
  });

  it.each([['8 H', NUMERIC_SYNTAX_GUIDANCE], ['8000', MAX]])(`${where}: two cells refused in turn: the first opened again leaves the second's message, "%s"`, async (second, says) => {
    render(page([80, 90]));
    await refuse(0, '8 H');
    await refuse(1, second);
    open(0);
    fireEvent.keyDown(editor(), { key: 'Escape' });
    await wait();
    expect([status(), inCells()]).toEqual([says, [says]]);
  });

  it(`${where}: a message of another kind said since stays`, async () => {
    render(page([80]));
    await refuse(0, '8 H');
    act(() => say('Added.'));
    await wait();
    open(0);
    await wait();
    expect(status()).toBe('Added.');
  });

  it(`${where}: a unit switch, or a value that arrives by sync, takes a kept refusal away; the same value again does not`, async () => {
    for (const next of [page([80], 'conventional'), page([79])]) {
      const view = render(page([80]));
      await refuse(0, '8000');
      view.rerender(page([80]));
      await wait();
      expect([status(), inCells()]).toEqual([MAX, [MAX]]);
      view.rerender(next);
      await wait();
      expect([status(), inCells()]).toEqual(['', []]);
      cleanup();
    }
  });

  it(`${where}: the message of a unit switched, or of a value changed on another device, outlives the new value`, async () => {
    const view = render(page([80]));
    open(0);
    view.rerender(page([80], 'conventional'));
    view.rerender(page([79], 'conventional'));
    await wait();
    expect([status(), inCells()]).toEqual([UNIT_CHANGED, [UNIT_CHANGED]]);
    open(0);
    fireEvent.keyDown(editor(), { key: 'Escape' });
    await wait();
    expect([status(), inCells()]).toEqual([UNIT_CHANGED, []]); // said once, as before
    cleanup();
    onCorrect.mockResolvedValue('changed');
    const other = render(page([80]));
    open(0);
    fireEvent.change(editor(), { target: { value: '81' } });
    fireEvent.keyDown(editor(), { key: 'Enter' });
    await wait();
    other.rerender(page([79]));
    await wait();
    expect([status(), inCells()]).toEqual([SAVE_ERRORS.changed, [SAVE_ERRORS.changed]]);
  });
}
