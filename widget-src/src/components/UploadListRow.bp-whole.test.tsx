// @vitest-environment jsdom
// US-02 AC20: the upload review's typed edit of a blood pressure row takes a whole mmHg. A decimal mark typed there is
// refused as the other blood pressure boxes refuse it; a fraction that still arrives (a paste, kept as pasted, as every
// row keeps one) is held with the existing words and saves nothing. Before, a typed "128.5" saved 128.5, shown as 129.
// Chrome and Safari report a typed key to React through TextEvent ("textInput"); jsdom has none, so it is defined here
// before React loads (as typed-number-paste.test.tsx does). Through the real engine. Synthetic values only.
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  class TextEvent extends Event {}
  Object.assign(globalThis, { TextEvent });
});
import { act, cleanup } from '@testing-library/react';
import { core } from '@roadmap/health-core/import-review.test-helpers';
import { ENTER_A_NUMBER } from '@roadmap/health-core/cell-input';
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
  it('a decimal mark typed into a blood pressure row is refused; a waist row still takes one', () => {
    read();
    openAll();
    expect(typeKey('f0:v0', '.')).toBe(false);
    expect(typeKey('f0:v1', ',')).toBe(false);
    expect(typeKey('f0:v1', '5')).toBe(true); // "825": three digits
    expect(typeKey('f0:v2', '.')).toBe(true);
  });

  it('"128.5" arriving in the row is held with "Enter a number" and is no edit', () => {
    const host = read();
    openAll();
    typeInto('f0:v0', '128.5');
    blur();
    const [sys] = host.see().list.rows;
    expect(sys.error).toBe(ENTER_A_NUMBER);
    typeInto('f0:v0', '130');
    blur();
    expect(host.see().list.rows[0].error).toBeNull();
    expect(host.see().list.rows[0].shown.text).toBe('130');
  });
});
