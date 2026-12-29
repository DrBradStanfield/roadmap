// @vitest-environment jsdom
// US-02 AC20: the upload review's typed edit of a blood pressure row takes a whole mmHg, by the shared pressure rule
// (pressureBoxText) every pressure box uses: a decimal mark, typed or pasted, stays and is refused with the row's message
// (Brad 2026-12-29); more than three digits leave the row as it was. Before, a typed "128.5" saved 128.5, shown as 129.
// Chrome and Safari report a typed key to React through TextEvent ("textInput"); jsdom has none, so it is defined here
// before React loads (as typed-number-paste.test.tsx does). Through the real engine. Synthetic values only.
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  class TextEvent extends Event {}
  Object.assign(globalThis, { TextEvent });
});
import { act, cleanup, createEvent, fireEvent } from '@testing-library/react';
import { core } from '@roadmap/health-core/import-review.test-helpers';
import { blur, input, labRead, mount, open, openAll, typeInto } from '../testing/upload-list-kit';

afterEach(cleanup);

const read = () => mount(open([labRead('f0', { values: [
  core({ metric: 'systolic_bp', valueSI: 128, displayValue: 128, displayUnit: 'mmHg' }),
  core({ metric: 'diastolic_bp', valueSI: 82, displayValue: 82, displayUnit: 'mmHg' }),
  core({ metric: 'waist', valueSI: 90, displayValue: 90, displayUnit: 'cm' }),
] })]));

/** One key typed at the end of `key`'s box, as a TextEvent browser reports it; false when the box refused it. */
function typeKey(key: string, char: string): boolean {
  const box = input(key);
  act(() => box.focus());
  box.setSelectionRange(box.value.length, box.value.length);
  const event = new Event('textInput', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'data', { value: char });
  box.dispatchEvent(event);
  return !event.defaultPrevented;
}

describe('US-02 AC20: the upload review\'s blood pressure row takes a whole mmHg', () => {
  it('a blood pressure row opens the number keypad, as the other pressure boxes do; a waist row the decimal one', () => {
    read();
    openAll();
    expect([input('f0:v0').inputMode, input('f0:v1').inputMode, input('f0:v2').inputMode]).toEqual(['numeric', 'numeric', 'decimal']);
  });

  it('a decimal mark typed into a blood pressure row goes in, to be refused; a fourth digit does not', () => {
    read();
    openAll();
    expect(typeKey('f0:v0', '.')).toBe(true);
    expect(typeKey('f0:v0', '5')).toBe(false); // "1285"
    expect(typeKey('f0:v1', ',')).toBe(true);
    expect(typeKey('f0:v1', '5')).toBe(true); // "825": three digits
    expect(typeKey('f0:v2', '.')).toBe(true);
  });

  it.each(['12.8', '128.', '.8', '12,8', '128.5', '128.0'])('a change to "%s" stays and is refused; "130" is an edit', (text) => {
    const host = read();
    openAll();
    typeInto('f0:v0', text);
    blur();
    expect(input('f0:v0').value).toBe(text);
    expect(host.see().list.rows[0].error).toBe('Enter a number');
    expect(host.see().list.rows[0].shown.text).toBe('128');
    typeInto('f0:v0', '130');
    blur();
    expect(host.see().list.rows[0].error).toBeNull();
    expect(host.see().list.rows[0].shown.text).toBe('130');
  });

  it.each([['120.5', '120.5'], ['120,5', '120,5'], ['120 mmHg', '120'], ['abc', 'abc'], ['less than 120', 'less than 120'], ['1205', '']])('a paste of %j into the emptied row goes in as %j', (text, kept) => {
    read();
    openAll();
    typeInto('f0:v0', '');
    const box = input('f0:v0');
    box.setSelectionRange(0, 0);
    fireEvent(box, createEvent.paste(box, { clipboardData: { getData: () => text } }));
    expect(input('f0:v0').value).toBe(kept);
  });
});
