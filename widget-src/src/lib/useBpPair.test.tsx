// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PRESSURE_ORDER } from '@roadmap/health-core/validation';
import { useBpPair } from './useBpPair';
import { bpPairForSave, bpPairOf, vitalsCellsOf } from './vitals-cells';

afterEach(cleanup);

// US-03 AC13, AC16: a correction keeps its partner. Enter belongs to the form.
it.each([
  ['ValuePage', '120', '80', 0],
  ['grid', '', '', 1],
] as const)('%s hands a decimal mark on as given and leaves Enter to its owner', (source, sys, dia, calls) => {
  const change = vi.fn(), commit = vi.fn();
  function Boxes() {
    const pair = useBpPair({
      sys, dia, onSysChange: change, onDiaChange: change, onEnter: source === 'ValuePage' ? 'submit' : commit,
    });
    return <>
      <input value={sys} onKeyDown={pair.onKey} onChange={e => pair.handleSysChange(e.target.value)}/>
      <input value={dia} onChange={e => pair.handleDiaChange(e.target.value)}/>
    </>;
  }
  const [top, bottom] = render(<Boxes/>).getAllByRole('textbox');
  fireEvent.change(top, { target: { value: '130.5' } });
  fireEvent.change(bottom, { target: { value: '85,5' } });
  expect(change.mock.calls).toEqual([['130.5'], ['85,5']]); // Brad 2026-12-29
  expect(fireEvent.keyDown(top, { key: 'Enter' })).toBe(calls === 0);
  expect(commit).toHaveBeenCalledTimes(calls);
});

// US-02 AC8, AC17: the grid flags a valid lone half. Add asks for both even if one is invalid.
it.each([
  ['', '', 'A blood pressure needs both numbers.', false],
  ['120', '', 'A blood pressure needs both numbers.', true],
  ['', '80', 'A blood pressure needs both numbers.', true],
  ['1', '', 'A blood pressure needs both numbers.', false],
  ['1', '180', 'Min 60 mmHg', false],
  ['120', '180', 'Max 150 mmHg', false],
  ['90', '90', PRESSURE_ORDER, false],
  ['120.5', '80', 'Enter a number', false],
  ['120', '80', { systolic_bp: 120, diastolic_bp: 80 }, false],
] as const)('Add and grid commit %s/%s', (sys, dia, answer, lone) => {
  expect(bpPairForSave(sys, dia)).toEqual(answer);
  expect(bpPairOf(sys, dia)).toEqual(typeof answer === 'string' ? null : answer);
  expect(!!vitalsCellsOf({ sys, dia }, () => 'si')[0]?.lone).toBe(lone);
});
