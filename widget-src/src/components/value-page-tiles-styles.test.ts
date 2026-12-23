// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { STYLES, cascaded, nest } from '../testing/css-cascade';

afterEach(() => document.body.replaceChildren());

// css-cascade does not expand `flex`, so each `flex: <grow> <shrink> <basis>` is read as the longhand asked for.
const longhand = (name: string, part: number) => STYLES.map(rule => ({
  ...rule,
  body: rule.body.replace(/(^|;)\s*flex\s*:\s*([^;]+)/g, (_, lead: string, value: string) => `${lead} ${name}: ${value.trim().split(/\s+/)[part]}`),
}));
const GROW = longhand('flex-grow', 0);
const BASIS = longhand('flex-basis', 2);

const tile = (open: boolean) => nest('health-tool', 'section|md-page', 'stats-grid md-page-tiles',
  `stat-card stat-card-clickable${open ? ' stat-card-open' : ''}`);
const desktopFlex = (el: Element, pointerOver: boolean) => [769, 1280].map(width => {
  const screen = { width, hover: true, states: pointerOver ? [[el, [':hover']]] as Array<[Element, string[]]> : [] };
  return { width, basis: cascaded(el, 'flex-basis', screen, BASIS), grow: cascaded(el, 'flex-grow', screen, GROW) };
});

describe.each([['without the pointer over it', false], ['with the pointer over it', true]])('US-62 AC29a: a value page tile on desktop, %s', (_, pointerOver) => {
  it('takes a whole row when opened', () => {
    expect(desktopFlex(tile(true), pointerOver)).toEqual([{ width: 769, basis: '100%', grow: '1' }, { width: 1280, basis: '100%', grow: '1' }]);
  });

  it('shares its row when closed', () => {
    expect(desktopFlex(tile(false), pointerOver)).toEqual([{ width: 769, basis: '0', grow: '1' }, { width: 1280, basis: '0', grow: '1' }]);
  });
});
