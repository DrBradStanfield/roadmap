// @vitest-environment jsdom
/** US-06 AC1e: the dose box reads its own unit, singular or plural. Synthetic supplements. */
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';
import type { ApiSupplement } from '../lib/api-types';

afterEach(cleanup);

let held: ApiSupplement;
function Section({ start }: { start: ApiSupplement }) {
  const [s, setS] = useState(start);
  held = s;
  return <SupplementsSection supplements={[s]} onSupplementDelete={() => {}}
    onSupplementChange={(_key, _name, doseValue, doseUnit) => setS(prev => ({ ...prev, doseValue, doseUnit }))}/>;
}
/** Types `text` key by key, or pastes it, over a saved 7 of `unit`, then ends the entry. */
function entered(text: string, unit: string | null, paste = false) {
  cleanup();
  render(<Section start={{ id: 's-test', supplementKey: 'custom_test', supplementName: 'Test', doseValue: 7, doseUnit: unit, status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' }}/>);
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' });
  act(() => box.focus());
  for (let i = paste ? text.length : 1; i <= text.length; i++) fireEvent.input(box, { target: { value: text.slice(0, i) } });
  act(() => box.blur());
  return [held.doseValue, held.doseUnit, screen.queryByRole('alert') ? 'refused' : box.value];
}

it.each([
  ['capsules', ['1 capsule', '1 capsules', '1 cap', '1 caps', '1 CAPSULE', '1capsule', '1 cap.']], ['scoop', ['1 scoop', '1 scoops', '1 Scoops']], ['mg', ['1 mg', '1 mgs', '1 MG', '1mg.']],
  ['mcg', ['1 mcg', '1 mcgs', '1 \u00b5g', '1 \u03bcg', '1 ug', '1\u00b5g', '1 UG.']], ['\u00b5g', ['1 \u00b5g', '1 mcg', '1 ug']], ['g', ['1 g', '1 G']], ['IU', ['1 iu', '1 IUs', '1IU']], ['serving', ['1 serving', '1 servings']],
])('with %s picked, its singular and plural are read, typed or pasted', (unit, texts) => {
  for (const text of texts) for (const paste of [false, true]) expect(entered(text, unit, paste), text).toEqual([1, unit, text]);
});

it.each<[string, string[]]>([
  ['mg', ['400mcg', '400 \u00b5g', '400 \u03bcg', '400 ug', '400 \u039cg', '400 g', '1,000 mg', '1.000 mg', '1 000 mg', '400 mg/day', '400 mg a day', '2 x 400 mg', '2x400mg', '400-500 mg', '1 capsule', '1 s', '400 mg 2', '<400 mg', '0 mg', '100000 mg']],
  ['capsules', ['1 tablet', '2 capsules a day', '1 c', '1 capsul', '400 mg', '1-2 capsules', '1/2 capsule', '1 scoop']], ['g', ['5 gummies', '5 mg', '5 kg', '5 ss']], ['mcg', ['5 mg', '5 cg', '5 \u039cg', '5 u', '5 \u00b5g/day']], // \u039c, the Greek capital, looks like the M of mg
])('with %s picked, any other text keeps the old dose and unit', (unit, texts) => {
  for (const text of texts) for (const paste of [false, true]) {
    const [dose, held, shows] = entered(text, unit, paste);
    // A number over the limit keeps the last dose typed, as AC1b says.
    expect([dose, held, shows], text).toEqual([text === '100000 mg' && !paste ? 10000 : 7, unit, 'refused']);
  }
});

it('a unit picked after the dose was typed with another is the one saved, and the box no longer names the old one', () => {
  expect(entered('400 mg', 'mg')).toEqual([400, 'mg', '400 mg']);
  fireEvent.change(screen.getByRole('combobox', { name: 'Test dose unit' }), { target: { value: 'mcg' } });
  expect([held.doseValue, held.doseUnit, screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' }).value]).toEqual([400, 'mcg', '400']);
});

it('60 random entries with a known meaning: that dose is saved, or the old one stays with the message', () => {
  let seed = 7;
  const pick = <X,>(list: readonly X[]): X => list[(seed = (seed * 48271) % 2147483647) % list.length];
  const UNITS = { mg: ['mg', 'mgs'], mcg: ['mcg', 'mcgs'], g: ['g'], IU: ['iu', 'IUs'], capsules: ['capsule', 'capsules', 'cap', 'caps'], scoop: ['scoop', 'scoops'] };
  const names = Object.keys(UNITS) as Array<keyof typeof UNITS>;
  for (let i = 0; i < 60; i++) {
    const picked = pick(names), meant = pick([picked, picked, ...names]), [number, dose] = pick([['1', 1], ['2', 2], ['2,5', 2.5], ['0.5', 0.5], ['400', 400], ['1,000', NaN], ['2 x 400', NaN], ['1-2', NaN]] as const);
    const after = pick(['', '', '', '.', '/day', ' daily']), written = pick(UNITS[meant]), text = number + pick([' ', ' ', '']) + pick([written, written.toUpperCase()]) + after;
    const reads = meant === picked && !Number.isNaN(dose) && (after === '' || after === '.');
    expect(entered(text, picked, pick([true, false])), `${text} with ${picked}`).toEqual(reads ? [dose, picked, text] : [7, picked, 'refused']);
  }
});

it.each([
  [2, 'tablets', 'drops'], [5, 'drops', 'mL'], [10, 'mL', 'billion CFU'], [10, 'billion CFU', 'tablets'],
] as const)('US-06 AC1b/AC1e reads %i %s only with the matching unit', (dose, unit, other) => {
  const text = `${dose} ${unit}`;
  for (const paste of [false, true]) {
    expect(entered(text, unit, paste)).toEqual([dose, unit, text]);
    expect(entered(text, other, paste)).toEqual([7, other, 'refused']);
  }
});

it('US-06 AC1b/AC1e switches between asking for a unit and refusing text', () => {
  vi.useFakeTimers();
  const leave = () => { fireEvent.blur(box); act(() => { vi.advanceTimersByTime(100); }); };
  entered('2', null);
  const box = screen.getByRole('textbox', { name: 'Test dose' });
  leave();
  const picker = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Test dose unit' });
  expect(screen.getByRole('alert').textContent).toBe('Choose a unit.');
  fireEvent.input(box, { target: { value: '2 pills' } });
  expect(screen.getByRole('alert').textContent).toContain('This dose was not saved.');
  expect(screen.queryByText('Choose a unit.')).toBeNull();
  expect(picker.disabled).toBe(true);
  fireEvent.input(box, { target: { value: '2' } });
  leave();
  expect(screen.getByRole('alert').textContent).toBe('Choose a unit.');
  expect(picker.disabled).toBe(false);
  expect(held.doseValue).toBe(7);
  vi.useRealTimers();
});
