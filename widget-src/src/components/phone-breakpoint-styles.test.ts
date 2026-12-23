// @vitest-environment jsdom
/**
 * US-20 AC6a: a screen 768px wide is a phone (useIsMobile's `(max-width: 768px)` draws the tab bar), so it
 * gets the phone's values, not desktop's. The desktop-only rules start at 769px. Resolved from styles.css
 * (testing/css-cascade.ts) on synthetic elements; jsdom ignores media queries.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cascaded, mediaApplies, nest } from '../testing/css-cascade';

afterEach(() => { document.body.replaceChildren(); });

// [elements, property, value at a phone width, value on desktop]
const ROWS: Array<[string[], string, string | undefined, string]> = [
  [['health-tool'], 'width', 'min(100vw, 1600px)', 'min(100vw - 40px, 1600px)'],
  [['health-tool', 'sex-height-row'], 'gap', '16px', '20px'],
  [['chat-empty', 'p|'], 'margin-top', undefined, '15px'],
  [['chat-empty', 'p|'], 'margin-bottom', undefined, '15px'],
];

describe('US-20 AC6a: 768px is a phone in the stylesheet as in the layout', () => {
  it('the tab bar layout applies at 768px and not at 769px', () => {
    expect(mediaApplies('(max-width: 768px)', 768)).toBe(true);
    expect(mediaApplies('(max-width: 768px)', 769)).toBe(false);
  });

  for (const [classes, property, phone, desktop] of ROWS) {
    const name = `${classes.join(' > ')} ${property}`;
    it(`${name}: the phone's value at 390, 767 and 768px`, () => {
      const el = nest(...classes);
      for (const width of [390, 767, 768]) expect([width, cascaded(el, property, width)]).toEqual([width, phone]);
    });
    it(`${name}: desktop's value at 769 and 1280px`, () => {
      const el = nest(...classes);
      for (const width of [769, 1280]) expect([width, cascaded(el, property, width)]).toEqual([width, desktop]);
    });
  }
});
