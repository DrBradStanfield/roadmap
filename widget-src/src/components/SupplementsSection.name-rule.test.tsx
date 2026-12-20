// @vitest-environment jsdom
/** US-06 AC31: the web's add search compares a typed name with the ones taken by health-core supplementNameKey (case,
 *  sharp s and the two ways to type an accent fold) and cuts it at 100 code points, the iPhone's rule. Driven through
 *  SupplementsSection's own search box and Add button. Synthetic names. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';
import type { ApiSupplement } from '../lib/api-types';

afterEach(cleanup);

const row = (supplementKey: string, supplementName: string): ApiSupplement =>
  ({ id: `s-${supplementKey}`, supplementKey, supplementName, doseValue: null, doseUnit: null, status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' });

/** Types `text` in the add search; returns the Add button's text, or null when no Add shows, and the change spy. */
function typeName(supplements: ApiSupplement[], text: string) {
  const onSupplementChange = vi.fn();
  const { container, getByRole } = render(<SupplementsSection supplements={supplements} onSupplementChange={onSupplementChange} onSupplementDelete={vi.fn()}/>);
  fireEvent.click(getByRole('button', { name: /^\+ Add (a|another) supplement$/ }));
  const box = container.querySelector<HTMLInputElement>('.supplement-add input')!;
  fireEvent.change(box, { target: { value: text } });
  const add = container.querySelector<HTMLButtonElement>('.supplement-custom');
  return { box, add, onSupplementChange };
}

it('US-06 AC31: no Add for a taken name typed with SS for its sharp s', () => {
  expect(typeName([row('custom_stra_e_tonic', 'Straße Tonic')], 'STRASSE TONIC').add).toBeNull();
});

it('US-06 AC31: no Add for a taken name whose accent is typed as a letter and a combining mark', () => {
  expect(typeName([row('custom_cr_me', 'Crème')], 'cre\u0300me').add).toBeNull();
});

it('US-06 AC31: accents still count, so a name without the accent can be added', () => {
  expect(typeName([row('custom_cr_me', 'Crème')], 'Creme').add?.textContent).toBe('+ Add "Creme"');
});

it('US-06 AC31: two emoji at the cap are kept whole; one past it is left out, never cut in half', () => {
  const whole = typeName([], `${'a'.repeat(98)}\u{1F44D}\u{1F44D}`);
  expect(whole.box.maxLength, 'the box itself sets no limit, as on the iPhone').toBe(-1);
  fireEvent.click(whole.add!);
  expect(whole.onSupplementChange.mock.calls[0][1]).toBe(`${'a'.repeat(98)}\u{1F44D}\u{1F44D}`);
  cleanup();

  const cut = typeName([], `${'a'.repeat(99)}\u{1F44D}\u{1F44D}`);
  fireEvent.click(cut.add!);
  expect(cut.onSupplementChange.mock.calls[0][1]).toBe(`${'a'.repeat(99)}\u{1F44D}`);
});

it('US-06 AC31: the list and Return read the search trimmed and folded, as Add does', () => {
  const { box, add, onSupplementChange } = typeName([], 'cREATINE ');
  const options = [...document.querySelectorAll('.supplement-dropdown-item:not(.supplement-custom)')].map((b) => b.textContent);
  expect(options).toEqual(['Creatine']);
  expect(add, 'a listed name is not offered as a new one').toBeNull();
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(onSupplementChange.mock.calls).toEqual([['creatine', 'Creatine', 5, 'g']]);
});
