// @vitest-environment jsdom
/**
 * US-09 AC7l: the attribute check itself. A sentinel value is caught in any attribute, an id
 * written as plain text included; only a React useId prefix on a token, in an attribute that
 * holds element ids, is left out, and the rest of the token is still checked. Synthetic values only.
 */
import { describe, expect, it } from 'vitest';
import { recordTextInAttributes } from './no-record-text-in-attributes';

const root = (html: string) => { const el = document.createElement('div'); el.innerHTML = html; return el; };
const found = (html: string) => recordTextInAttributes(root(html), ['98']);

describe('US-09 AC7l: recordTextInAttributes', () => {
  it.each([
    ['title', '<span title="HbA1c 98"></span>'],
    ['data-*', '<span data-value="98"></span>'],
    ['aria-label', '<button aria-label="98 mmol/mol"></button>'],
    ['value (an option)', '<select><option value="98">x</option></select>'],
    ['placeholder', '<input placeholder="98">'],
    ['id as plain text', '<span id="ldl-98"></span>'],
    ['a token beside a React id', '<span aria-labelledby=":r1: ldl-98"></span>'],
    ['the rest of a token after a React id', '<span id=":r1:98"></span>'],
    ['text after a React id', '<span aria-labelledby=":r1:ldl-98"></span>'],
  ])('catches a value in %s', (_, html) => {
    expect(found(html)).toHaveLength(1);
  });

  it('leaves out a React id prefix in an id attribute, bare or with a fixed suffix', () => {
    expect(found('<span id=":r98:"></span><button aria-labelledby=":r98: :r97:"></button><label for=":r98:"></label>')).toEqual([]);
    expect(found('<span id=":r98:words"></span><button aria-labelledby=":r98:words :r97:c0 :r98:file"></button>')).toEqual([]);
  });

  it('matches a React id shape in any other attribute', () => {
    expect(found('<span title=":r98:"></span>')).toHaveLength(1);
  });
});
