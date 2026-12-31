// @vitest-environment jsdom
/** US-06 AC1f: a unit picked on another device is not replaced by the one typed here, even when the entry is finished
 *  at the first moment after that unit is drawn, before any effect has run. Synthetic supplements. */
import { useLayoutEffect, useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';

const acting = (on: boolean) => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = on; };
afterEach(() => { acting(true); cleanup(); });

const menu = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'A dose unit' });
const FINISH: Array<[string, (box: HTMLInputElement) => void]> = [
  ['the box left', box => box.blur()],
  ['Enter', box => { box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }],
  ['a click on the unit menu', () => { menu().dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); menu().focus(); }],
];
it.each(FINISH)('%s right after another device\'s unit is drawn: that unit is not replaced', async (_how, finish) => {
  const sent: unknown[] = [];
  let over = () => {};
  let arrives = (_unit: string) => {};
  function Host() {
    const [unit, setUnit] = useState<string | null>(null);
    arrives = setUnit;
    useLayoutEffect(() => { if (unit) { finish(screen.getByRole('textbox', { name: 'A dose' })); over(); } }, [unit]);
    return <><i data-testid="unit">{unit ?? 'none'}</i><SupplementsSection onSupplementDelete={() => {}} onSupplementChange={(_key, _name, dose, u) => sent.push([dose, u])}
      supplements={[{ id: 'a', supplementKey: 'a', supplementName: 'A', doseValue: 7, doseUnit: unit, status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' }]}/></>;
  }
  render(<Host/>);
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'A dose' });
  act(() => box.focus());
  fireEvent.input(box, { target: { value: '400 mg' } });
  acting(false);
  const finished = new Promise<void>(done => { over = done; });
  arrives('mcg');
  await finished;
  await new Promise(done => setTimeout(done, 100));
  expect([menu().value, sent, box.value, screen.queryAllByRole('alert').length]).toEqual(['mcg', [], '400 mg', 1]);
});
