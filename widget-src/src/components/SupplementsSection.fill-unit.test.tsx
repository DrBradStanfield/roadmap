// @vitest-environment jsdom
/** US-06 AC1f: with no unit picked, a dose is held while it is typed. Once the box is left its own unit is filled, or one is asked for. Synthetic supplements. */
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';
import type { ApiSupplement } from '../lib/api-types';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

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
const says = () => { const text = screen.queryByRole('alert')?.textContent; return text === 'Choose a unit.' ? 'asked' : text ? 'refused' : null; };
const now = () => [held.doseValue, held.doseUnit, says() ?? box().value];
const wait = () => act(() => { vi.advanceTimersByTime(200); });
/** Types `text` key by key, or pastes it, over a saved 7 with no unit, and stays in the box. */
function type(text: string, paste = false) {
  cleanup();
  sent = [];
  render(<Section start={{ id: 's-test', supplementKey: 'custom_test', supplementName: 'Test', doseValue: 7, doseUnit: null, status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' }}/>);
  act(() => box().focus());
  for (let i = paste ? text.length : 1; i <= text.length; i++) fireEvent.input(box(), { target: { value: text.slice(0, i) } });
}
// Tab, a click elsewhere and a phone's Done key all blur the box; Enter does not.
const ENDS = { leave: () => { act(() => box().blur()); wait(); }, Enter: () => { fireEvent.keyDown(box(), { key: 'Enter' }); wait(); } };

it.each<[string, number, string]>([
  ['400 mg', 400, 'mg'], ['400mg', 400, 'mg'], ['400 MG.', 400, 'mg'], ['2,5 mcg', 2.5, 'mcg'], ['400 \u00b5g', 400, 'mcg'], ['400 \u03bcg', 400, 'mcg'], ['400ug', 400, 'mcg'], ['5 g', 5, 'g'], ['1000 iu', 1000, 'IU'], ['1 capsule', 1, 'capsules'], ['2 caps', 2, 'capsules'], ['2 scoops', 2, 'scoop'], ['7 mg', 7, 'mg'], ['2 tablets', 2, 'tablets'], ['3 ml', 3, 'mL'], ['5 billion CFU', 5, 'billion CFU'],
])('"%s" saves %s and picks %s on leaving the box or Enter, not before', (text, dose, unit) => {
  for (const end of Object.values(ENDS)) for (const paste of [false, true]) {
    type(text, paste);
    expect([held.doseValue, held.doseUnit]).toEqual([7, null]);
    end();
    expect([now(), menu().value, menu().disabled]).toEqual([[dose, unit, String(dose)], unit, false]);
  }
});

it.each(['5 gummies', '400 \u039cg', '400 \u00b5g/day', '1 pill', '5 s', '5 kg', '300 milligrams', '1,000 mg', '1.000 mg', '1 000 mg', '400 mg/day', '400 mg a day', '2 x 400 mg', '400-500 mg', '400 mg 2 capsules', '<400 mg', '0 mg', '100000 mg', '1.234 mg', 'mg'])(
  '"%s" is refused and picks no unit', (text) => {
    for (const end of Object.values(ENDS)) for (const paste of [false, true]) {
      type(text, paste);
      end();
      expect(now().slice(1)).toEqual([null, 'refused']);
      expect([held.doseValue, sent]).toEqual([7, []]);
    }
  });

it('a tab switched in the middle of "5 gummies" leaves the cursor in the box, so 5 grams are not saved', () => {
  type('5 g');
  fireEvent.blur(box()); // the window's blur: the box is still the active element
  wait();
  expect([held.doseValue, held.doseUnit]).toEqual([7, null]);
  for (const text of ['5 gu', '5 gummies']) fireEvent.input(box(), { target: { value: text } });
  ENDS.leave();
  expect(now()).toEqual([7, null, 'refused']);
});

it('a tab switched with "400" in the box asks nothing', () => {
  type('400');
  fireEvent.blur(box());
  wait();
  expect(now()).toEqual([7, null, '400']);
});

it('Enter that only confirms a composed word is not the end of the entry', () => {
  type('5 g');
  fireEvent.keyDown(box(), { key: 'Enter', isComposing: true });
  expect([held.doseValue, held.doseUnit]).toEqual([7, null]);
});

it('"400 mg" erased again picks no unit: 400 is asked about, an emptied box saves no dose', () => {
  for (const [stop, after] of [['400', [7, null, 'asked']], ['', [null, null, '']]] as const) {
    type('400 mg');
    for (let text = '400 m'; text.length >= stop.length; text = text.slice(0, -1)) { fireEvent.input(box(), { target: { value: text } }); if (!text) break; }
    ENDS.leave();
    expect(now()).toEqual(after);
  }
});

it.each(['400', '400 mg', '5 g', '2,5'])('"%s" key by key: no question at any key and nothing is sent, however slowly', (text) => {
  for (let i = 1; i <= text.length; i++) {
    type(text.slice(0, i), true);
    wait();
    expect([says() === 'asked', menu().getAttribute('aria-invalid'), sent], text.slice(0, i)).toEqual([false, null, []]);
  }
});

it.each(['leave', 'Enter'] as const)('"400" alone is held and asked about on %s; the unit then saves both; typed on, the question goes', (end) => {
  type('400');
  ENDS[end]();
  expect([now(), box().value, menu().getAttribute('aria-invalid'), document.getElementById(menu().getAttribute('aria-describedby')!)?.textContent, menu().disabled, sent]).toEqual([[7, null, 'asked'], '400', 'true', 'Choose a unit.', false, []]);
  act(() => box().focus());
  fireEvent.input(box(), { target: { value: '4000' } });
  wait();
  expect(now()).toEqual([7, null, '4000']);
  ENDS[end]();
  expect(now()).toEqual([7, null, 'asked']);
  fireEvent.change(menu(), { target: { value: 'mcg' } });
  expect([now(), sent]).toEqual([[4000, 'mcg', '4000'], [[4000, 'mcg']]]);
});

it('the question comes once: Enter, then leaving, then coming back adds no second one', async () => {
  type('400');
  let added = 0;
  const seen = new MutationObserver(records => { added += records.flatMap(r => [...r.addedNodes]).filter(n => (n as Element).getAttribute?.('role') === 'alert' || (n.nodeType === 3 && (n.parentElement?.closest('[role=alert]')))).length; });
  seen.observe(document.body, { childList: true, subtree: true, characterData: true });
  ENDS.Enter(); ENDS.leave(); act(() => box().focus()); ENDS.leave();
  await Promise.resolve();
  seen.disconnect();
  expect([says(), added]).toEqual(['asked', 1]);
});

it('the question waits for the end of a press, and does not come if the person types on meanwhile', () => {
  type('400');
  const find = document.querySelector.bind(document);
  let pressed = true;
  vi.spyOn(document, 'querySelector').mockImplementation((q: string) => (q === ':active' ? (pressed ? document.body : null) : find(q)));
  ENDS.leave();
  expect(says()).toBeNull();
  pressed = false;
  wait();
  expect(says()).toBe('asked');
  type('400');
  act(() => box().blur());
  act(() => box().focus());
  fireEvent.input(box(), { target: { value: '4001' } });
  wait();
  expect(says()).toBeNull();
});

it('a saved dose with no unit is left alone: opened and left, or typed again the same', () => {
  for (const text of ['', '7']) { type(text); ENDS.leave(); expect([now(), sent.filter(([dose]) => dose !== 7)]).toEqual([[7, null, '7'], []]); }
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

it.each(['mg', 'mcg'])('%s picked on another device while "400 mg" is held: the text stays, refused, and nothing is sent; typed again it is read with that unit', unit => {
  type('400 mg');
  elsewhere({ doseUnit: unit });
  expect([now(), box().value]).toEqual([[7, unit, 'refused'], '400 mg']);
  ENDS.leave();
  expect([now(), box().value, sent]).toEqual([[7, unit, 'refused'], '400 mg', []]);
  act(() => box().focus());
  for (const text of ['400 m', '400 mg']) fireEvent.input(box(), { target: { value: text } });
  expect(now()).toEqual(unit === 'mg' ? [400, 'mg', '400 mg'] : [7, 'mcg', 'refused']);
});

it('a unit picked on another device while "400" is held or asked about: the saved dose shows with it', () => {
  for (const leave of [false, true]) {
    type('400');
    if (leave) ENDS.leave();
    elsewhere({ doseUnit: 'mcg' });
    expect([now(), sent]).toEqual([[7, 'mcg', '7'], []]);
  }
});

it('a dose changed on another device while "400 mg" is held: the text stays, and leaving saves it', () => {
  type('400 mg');
  elsewhere({ doseValue: 9 });
  expect(now()).toEqual([9, null, '400 mg']);
  ENDS.leave();
  expect([now(), sent]).toEqual([[400, 'mg', '400'], [[400, 'mg']]]);
  type('400 mg');
  elsewhere({ doseValue: 9, doseUnit: 'g' });
  ENDS.leave();
  expect([now(), box().value, sent]).toEqual([[9, 'g', 'refused'], '400 mg', []]);
});

it.each(['the page closed', 'the row gone'])('%s during a press ends the wait for it', how => {
  type('400');
  const find = document.querySelector.bind(document);
  let asked = 0;
  vi.spyOn(document, 'querySelector').mockImplementation((q: string) => { if (q !== ':active') return find(q); asked++; return document.body; });
  ENDS.leave();
  expect(asked).toBeGreaterThan(0);
  if (how === 'the row gone') elsewhere({ status: 'stopped' }); else cleanup();
  asked = 0;
  wait();
  expect(asked).toBe(0);
});
