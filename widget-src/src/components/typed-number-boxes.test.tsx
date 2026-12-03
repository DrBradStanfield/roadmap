// @vitest-environment jsdom
/**
 * US-25 AC39 (lead M21): the web's number boxes take as typed what the iPhone's take, by
 * health-core's one rule (acceptsTyped, typed-number.ts): one decimal mark, a measurement or
 * blood test 5 whole digits and 3 decimals. A keystroke past it
 * is not inserted; a loaded value past it can still be edited. Text boxes hear a keystroke as
 * React's beforeinput (a keypress here, where jsdom has no TextEvent).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render } from '@testing-library/react';
import { useState } from 'react';
import { NumericInputCell } from './NumericInputCell';

vi.mock('../lib/roadmap-data', () => ({ addLabValue: vi.fn(), getShownErase: () => 'e', getEraseIdentity: () => 'e' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
import { AddLabTest } from './AddLabTest';

afterEach(cleanup);

/** Presses one key with the caret at `at` (default: the end); true when the box takes it. */
function typeKey(input: HTMLInputElement, key: string, at: [number, number] = [input.value.length, input.value.length]): boolean {
  input.setSelectionRange(...at);
  const event = createEvent.keyPress(input, { key, charCode: key.charCodeAt(0), which: key.charCodeAt(0) });
  fireEvent(input, event);
  if (event.defaultPrevented) return false;
  const value = input.value;
  fireEvent.change(input, { target: { value: value.slice(0, at[0]) + key + value.slice(at[1]) } });
  return true;
}

function typeText(input: HTMLInputElement, text: string) {
  for (const key of text) typeKey(input, key);
  return input.value;
}

function Cell({ initial = '' }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return <NumericInputCell value={value} onChange={setValue} wrapperClass="test-cell" />;
}

describe('US-25 AC39: the matrix and vitals cells (NumericInputCell)', () => {
  it.each([
    ['123456', '12345'],
    ['5.12345', '5.123'],
    ['1.2.3', '1.23'],
    ['1,234.5', '1,234'],
    ['99999.999', '99999.999'],
  ])('typing %j keeps %j', (typed, kept) => {
    const input = render(<Cell />).getByRole('textbox') as HTMLInputElement;
    expect(typeText(input, typed)).toBe(kept);
  });

  it('a loaded value past the widths can still be edited', () => {
    const input = render(<Cell initial="123456" />).getByRole('textbox') as HTMLInputElement;
    expect(typeKey(input, '7')).toBe(true);
  });

  it('a key typed over a selection is judged on the text it makes', () => {
    const input = render(<Cell initial="12345" />).getByRole('textbox') as HTMLInputElement;
    expect(typeKey(input, '9', [0, 5])).toBe(true);
    expect(input.value).toBe('9');
    expect(typeKey(input, '9', [0, 0])).toBe(true);
    expect(typeText(input, '999')).toBe('99999');
    expect(typeKey(input, '1', [2, 2])).toBe(false);
  });

  it('a paste keeps its own message (US-02 AC4)', () => {
    const view = render(<Cell />);
    const input = view.getByRole('textbox') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '1.2.3' } });
    expect(input.value).toBe('1.2.3');
    expect(view.getByText('Enter a number')).toBeTruthy();
  });
});

describe('US-25 AC39: Add a blood test', () => {
  it('the value box takes a measurement\'s widths', () => {
    const view = render(<AddLabTest onAdded={vi.fn()} />);
    fireEvent.click(view.getByRole('button', { name: /add a blood test/i }));
    const input = view.getByLabelText('Value') as HTMLInputElement;
    expect(typeText(input, '123456.7891')).toBe('12345.789');
  });
});
