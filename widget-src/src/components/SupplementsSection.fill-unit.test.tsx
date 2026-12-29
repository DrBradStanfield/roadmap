// @vitest-environment jsdom
/** US-06 AC1f: a dose typed with its unit while no unit is picked fills the unit, once the box is left. Synthetic supplements. */
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';
import type { ApiSupplement } from '../lib/api-types';

afterEach(cleanup);

let held: ApiSupplement, elsewhere: (change: Partial<ApiSupplement>) => void, sent: Array<[number | null, string | null]>;
function Section({ start }: { start: ApiSupplement }) {
  const [s, setS] = useState(start);
  held = s;
  elsewhere = change => act(() => setS(prev => ({ ...prev, ...change })));
  return <SupplementsSection supplements={[s]} onSupplementDelete={() => {}}
    onSupplementChange={(_key, _name, doseValue, doseUnit) => { sent.push([doseValue, doseUnit]); setS(prev => ({ ...prev, doseValue, doseUnit })); }}/>;
}
const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' });
const menu = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Test dose unit' });
const now = () => [held.doseValue, held.doseUnit, screen.queryByRole('alert') ? 'refused' : box().value];
/** Types `text` key by key, or pastes it, over a saved 7 with no unit, and stays in the box. */
function type(text: string, paste = false) {
  cleanup();
  sent = [];
  render(<Section start={{ id: 's-test', supplementKey: 'custom_test', supplementName: 'Test', doseValue: 7, doseUnit: null, status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' }}/>);
  act(() => box().focus());
  for (let i = paste ? text.length : 1; i <= text.length; i++) fireEvent.input(box(), { target: { value: text.slice(0, i) } });
}
// Tab, a click elsewhere and a phone's Done key all blur the box; Enter does not.
const ENDS = { leave: () => act(() => box().blur()), Enter: () => { fireEvent.keyDown(box(), { key: 'Enter' }); } };

it.each<[string, number, string]>([
  ['400 mg', 400, 'mg'], ['400mg', 400, 'mg'], ['400 MG.', 400, 'mg'], ['2,5 mcg', 2.5, 'mcg'], ['5 g', 5, 'g'], ['1000 iu', 1000, 'IU'], ['1 capsule', 1, 'capsules'], ['2 caps', 2, 'capsules'], ['2 scoops', 2, 'scoop'], ['7 mg', 7, 'mg'],
])('"%s" saves %s and picks %s on leaving the box or Enter, not before', (text, dose, unit) => {
  for (const end of Object.values(ENDS)) for (const paste of [false, true]) {
    type(text, paste);
    expect([held.doseValue, held.doseUnit]).toEqual([7, null]);
    end();
    expect([now(), menu().value, menu().disabled]).toEqual([[dose, unit, String(dose)], unit, false]);
  }
});

it.each(['5 gummies', '1 tablet', '5 s', '5 kg', '300 milligrams', '1,000 mg', '1.000 mg', '1 000 mg', '400 mg/day', '400 mg a day', '2 x 400 mg', '400-500 mg', '400 mg 2 capsules', '<400 mg', '0 mg', '100000 mg', '1.234 mg', 'mg'])(
  '"%s" is refused and picks no unit', (text) => {
    for (const end of Object.values(ENDS)) for (const paste of [false, true]) {
      type(text, paste);
      end();
      expect(now().slice(1)).toEqual([null, 'refused']);
      // A number over the limit keeps the last dose typed, as AC1b says.
      expect(held.doseValue).toBe(text === '100000 mg' && !paste ? 10000 : 7);
      expect(sent.every(([, unit]) => unit === null)).toBe(true);
    }
  });

it('a tab switched in the middle of "5 gummies" leaves the cursor in the box, so 5 grams are not saved', () => {
  type('5 g');
  fireEvent.blur(box()); // the window's blur: the box is still the active element
  expect([held.doseValue, held.doseUnit]).toEqual([7, null]);
  for (const text of ['5 gu', '5 gummies']) fireEvent.input(box(), { target: { value: text } });
  ENDS.leave();
  expect(now()).toEqual([7, null, 'refused']);
});

it('Enter that only confirms a composed word is not the end of the entry', () => {
  type('5 g');
  fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
  expect([held.doseValue, held.doseUnit]).toEqual([7, null]);
});

it('"400 mg" erased again picks no unit', () => {
  for (const [stop, dose] of [['400', 400], ['', null]] as const) {
    type('400 mg');
    for (let text = '400 m'; text.length >= stop.length; text = text.slice(0, -1)) { fireEvent.input(box(), { target: { value: text } }); if (!text) break; }
    ENDS.leave();
    expect(now()).toEqual([dose, null, stop]);
  }
});

it('no message stands under a text that leaving the box will read; under any other text it stands, and stays', () => {
  for (const [text, reads] of [['400 mg', true], ['5 g', true], ['400 m', false], ['5 gummies', false], ['400 mg/day', false], ['1,000 mg', false]] as const) {
    type(text);
    const shown = () => [screen.queryByRole('alert') === null, !menu().disabled, box().getAttribute('aria-invalid')];
    expect(shown(), text).toEqual([reads, reads, reads ? null : 'true']);
    expect([held.doseValue, held.doseUnit]).toEqual([7, null]);
    ENDS.leave();
    expect(shown(), `${text}, left`).toEqual([reads, reads, reads ? null : 'true']);
  }
});

it('the unit menu pressed while "400 mg" stands shows mg, and another unit can then be picked', () => {
  type('400 mg');
  ENDS.leave();
  fireEvent.change(menu(), { target: { value: 'mcg' } });
  expect(now()).toEqual([400, 'mcg', '400']);
});

it('a unit picked on another device meanwhile is not replaced', () => {
  type('400 mg');
  elsewhere({ doseUnit: 'mcg' });
  ENDS.leave();
  expect(now()).toEqual([7, 'mcg', 'refused']);
});
