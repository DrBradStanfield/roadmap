/**
 * US-64 AC30a: norm() lowercases what Shopify lowercases on save, a tag's name and its
 * attribute names, and keeps attribute values as written. A guide fix that changes only
 * the case of a link or an alt text (YouTube ids are case-sensitive) then compares as a
 * change, and publish-guides.mjs writes it.
 */
import { describe, expect, it } from 'vitest';
import { norm } from './guide-compare.mjs';
import { expectLinearGrowth } from '../packages/health-core/src/linear-growth.test-helpers';

describe('guide-compare norm (US-64 AC30a): attribute values keep their case', () => {
  it.each([
    ['a link whose video id differs by case', '<p><a href="https://www.youtube.com/watch?v=abcDEF12345">Video</a></p>', '<p><a href="https://www.youtube.com/watch?v=ABCdef12345">Video</a></p>'],
    ['an alt text, first attribute of the tag', '<img alt="LDL chart" src="a.png">', '<img alt="ldl chart" src="a.png">'],
    ['the last attribute, single-quoted', "<img src='a.png' alt='LDL chart'>", "<img src='a.png' alt='ldl chart'>"],
    ['an unquoted value', '<a href=/Guides/X>x</a>', '<a href=/guides/x>x</a>'],
    ['an unquoted value after spaces round =', '<a title = Big>x</a>', '<a title = big>x</a>'],
    ['a value in a self-closing tag', '<img alt="LDL"/>', '<img alt="ldl"/>'],
    ['a value after a quoted > ', '<a title="a>b" href="/X">x</a>', '<a title="a>b" href="/x">x</a>'],
  ])('tells apart %s', (_, live, master) => {
    expect(norm(live)).not.toBe(norm(master));
  });

  it.each([
    ['attribute names', '<svg viewBox="0 0 1 1"></svg>', '<svg viewbox="0 0 1 1"></svg>'],
    ['tag names, opening and closing', '<P CLASS="Note">x</P>', '<p class="Note">x</p>'],
    ['a self-closing tag with a cased name', '<IMG ALT="LDL"/>', '<img alt="LDL"></img>'],
    ['a name after an unquoted value', '<a href=/X TITLE="T">x</a>', '<a href=/X title="T">x</a>'],
    ['a name after a value holding =', '<a href="/x?a=B" DATA-X="Y">x</a>', '<a href="/x?a=B" data-x="Y">x</a>'],
  ])('still treats %s as the same in any case', (_, live, master) => {
    expect(norm(live)).toBe(norm(master));
  });

  it('keeps the values exactly as written', () => {
    expect(norm('<A HREF="https://example.com/Watch?v=AbC" Title=Big>T</A>')).toBe('<a href="https://example.com/Watch?v=AbC" title=Big>T</a>');
  });

  // Growth, not speed (US-71 AC12): one long closed tag of many attributes.
  it('stays linear on a long tag of many attributes', async () => {
    const unit = ' Data-X="AbC" T=Ab';
    await expectLinearGrowth(unit, 12_500, (size) => `<a${unit.repeat(size / unit.length)}>`, (s) => expect(norm(s)).toContain('data-x="AbC" t=Ab'));
  });
});
