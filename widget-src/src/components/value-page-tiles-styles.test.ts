// @vitest-environment jsdom
/**
 * US-62 AC29a: on a value page an opened tile takes a whole row, on a phone and on desktop, with the pointer over it
 * or not; the closed tiles keep their widths. Resolved from styles.css (testing/css-cascade.ts) on the tree
 * ValuePage.tsx draws. css-cascade does not model `flex` beside its longhands, so each `flex: <grow> <shrink> <basis>`
 * is read here as the longhand asked for, in its own place in the cascade.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { STYLES, cascaded, nest } from '../testing/css-cascade';

afterEach(() => { document.body.replaceChildren(); });

const PART = { 'flex-grow': 0, 'flex-basis': 2 } as const;
const asLonghand = (longhand: keyof typeof PART) => STYLES.map(rule => ({
  ...rule,
  body: rule.body.replace(/(^|;)\s*flex\s*:\s*([^;]+)/g, (_, lead: string, value: string) => `${lead} ${longhand}: ${value.trim().split(/\s+/)[PART[longhand]]}`),
}));
const BASIS = asLonghand('flex-basis');
const GROW = asLonghand('flex-grow');

/** Three tiles on a value page; the second is open when `open`. Returns the second. */
const tiles = (open: boolean) => {
  const row = nest('health-tool', 'section|md-page', 'stats-grid md-page-tiles');
  const cards = ['stat-card stat-card-clickable', `stat-card stat-card-clickable${open ? ' stat-card-open' : ''}`, 'stat-card']
    .map(cls => row.appendChild(Object.assign(document.createElement('div'), { className: cls })));
  return cards[1];
};
const flexOf = (el: Element, width: number, hovered: boolean) => {
  const screen = { width, hover: width > 768, states: hovered ? [[el, [':hover']]] as Array<[Element, string[]]> : [] };
  return [cascaded(el, 'flex-basis', screen, BASIS), cascaded(el, 'flex-grow', screen, GROW)];
};

describe('US-62 AC29a: an opened tile on a value page takes a whole row', () => {
  for (const hovered of [false, true]) {
    it(`open tile${hovered ? ', pointer over it' : ''}: basis 100% and grow 1 at 360, 390, 768, 769 and 1280px`, () => {
      const open = tiles(true);
      const widths = [360, 390, 768, 769, 1280];
      expect(widths.map(width => [width, ...flexOf(open, width, hovered)])).toEqual(widths.map(width => [width, '100%', '1']));
    });
  }

  // A Limit, pinned as it is: on a phone the hairline keys on a tile's place in the list (`:nth-child(odd)`), not on
  // which tile is open, so after an open tile takes its row the closed tiles re-pair (the weight page: BMI open puts
  // the hairline before Ideal Body Weight at its row's start and none between it and Protein; IBW open leaves BMI
  // alone, half wide). A change here changes those pages and must say so.
  it('on a phone the closed tiles keep their widths and their place-in-list hairline, whichever tile is open', () => {
    const HAIRLINE = ['1px solid var(--bt-ink-100)', '12px'];
    const NONE = ['0', '0'];
    for (const open of [0, 1, 2]) {
      const row = nest('health-tool', 'section|md-page', 'stats-grid md-page-tiles');
      const cards = [0, 1, 2].map(i => row.appendChild(Object.assign(document.createElement('div'), {
        className: `stat-card stat-card-clickable${i === open ? ' stat-card-open' : ''}`,
      })));
      for (const width of [360, 390, 768]) {
        const seen = cards.map((card, i) => [open, width, i, cascaded(card, 'border-left', width), cascaded(card, 'padding-left', width),
          ...(i === open ? [] : flexOf(card, width, false))]);
        expect(seen).toEqual(cards.map((_, i) => [open, width, i, ...(i % 2 ? HAIRLINE : NONE), ...(i === open ? [] : ['50%', '0'])]));
      }
      row.remove();
    }
  });

  it('closed tiles keep theirs: two a row on a phone (50%, no grow), sharing the row on desktop (0, grow 1)', () => {
    const closed = tiles(false);
    for (const width of [360, 390, 768]) expect([width, ...flexOf(closed, width, false)]).toEqual([width, '50%', '0']);
    for (const width of [769, 1280]) expect([width, ...flexOf(closed, width, false)]).toEqual([width, '0', '1']);
    expect(flexOf(closed, 1280, true)).toEqual(['0', '1']);
  });
});
