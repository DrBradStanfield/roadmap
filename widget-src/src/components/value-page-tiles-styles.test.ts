// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import type { StatTile } from '@roadmap/health-core/stat-tiles';
import { STYLES, cascaded, nest } from '../testing/css-cascade';
import { OpenEvidenceContext, PlanTile } from './PlanCards';

afterEach(() => document.body.replaceChildren());

// css-cascade does not expand `flex`, so each `flex: <grow> <shrink> <basis>` is read as the longhand asked for.
const longhand = (name: string, part: number) => STYLES.map(rule => ({
  ...rule,
  body: rule.body.replace(/(^|;)\s*flex\s*:\s*([^;]+)/g, (_, lead: string, value: string) => `${lead} ${name}: ${value.trim().split(/\s+/)[part]}`),
}));
const GROW = longhand('flex-grow', 0);
const BASIS = longhand('flex-basis', 2);

// The weight page's three tiles, invented values.
const TILES: StatTile[] = [
  { key: 'bmi', label: 'BMI', value: '24.1', unit: '', about: 'A made-up reason.' },
  { key: 'ibw', label: 'Ideal body weight', value: '70', unit: 'kg', status: { label: 'for 175 cm height' }, about: 'A made-up reason.' },
  { key: 'protein', label: 'Protein target', value: '96', unit: 'g/day', about: 'A made-up reason.' },
];
const NONE = -1;
const draw = (open: number) => {
  const row = nest('health-tool', 'section|md-page', 'stats-grid md-page-tiles');
  const opened = new Set(open === NONE ? [] : [`tile:${TILES[open].key}`]);
  row.innerHTML = renderToStaticMarkup(createElement(OpenEvidenceContext.Provider, { value: { opened, toggle: () => {} } },
    TILES.map(tile => createElement(PlanTile, { key: tile.key, tile }))));
  return [...row.children];
};
/** Each tile as [flex-grow, flex-basis, left inset, hairline]. */
const layout = (open: number, over: number, width: number) => {
  const tiles = draw(open);
  const states: Array<[Element, string[]]> = over === NONE ? [] : [[tiles[over], [':hover']]];
  const screen = { width, hover: true, states };
  return tiles.map(el => [cascaded(el, 'flex-grow', screen, GROW), cascaded(el, 'flex-basis', screen, BASIS),
    cascaded(el, '--tile-left', screen), cascaded(el, '--tile-divider', screen)]);
};

describe.each([769, 1280])('US-62 AC29a: a value page\'s tiles on desktop at %ipx', width => {
  describe.each([['away from the tiles', NONE], ['over tile 1', 0], ['over tile 2', 1], ['over tile 3', 2]])('the pointer %s', (_, over) => {
    it.each([0, 1, 2])('tile %i opened takes a whole row, the closed ones wrap, and no row starts with a hairline', open => {
      expect(layout(open, over, width)).toEqual(TILES.map((_tile, i) => ['1', i === open ? '100%' : '44px', '0', 'none']));
    });

    it('with none opened, all share one row, a hairline before the second and third', () => {
      const tiles = layout(NONE, over, width);
      const [grow, basis] = tiles[0];
      expect([grow, basis === '100%']).toEqual(['1', false]);
      const parted = [grow, basis, undefined, '1px solid var(--bt-ink-100)'];
      expect(tiles).toEqual([[grow, basis, '0', 'none'], parted, parted]);
    });
  });
});
