/**
 * US-62 AC11 (amended 2026-12-13): where "All results as a table" opens each grid. On a phone the vitals and
 * blood-test grids land on a whole date column, so the newest saved column shows whole beside the sticky names,
 * with New, and no sliver. The widths are the live phone's (WebKit, 390 wide): 91px date columns, a 63px Trend,
 * 182px of grid beside the names.
 */
import { describe, expect, it } from 'vitest';
import { tableLanding } from './useValuePage';

const COL = 91;
const TREND = 63;
const VIEW = 182;
/** A grid's scroll width: its saved columns, New and Trend (the names column is sticky, outside the scroll). */
const grid = (saved: number) => saved * COL + COL + TREND;
/** Which columns show whole, and how much of a column shows cut at the left edge. */
function view(scrollLeft: number) {
  const sliver = scrollLeft % COL === 0 ? 0 : COL - (scrollLeft % COL);
  const first = Math.ceil(scrollLeft / COL); // the first whole column, 0-based; with n saved, column n is New
  return { sliver, first };
}

describe('US-62 AC11: a table grid opens on its newest saved column, whole', () => {
  it('two saved blood tests: the newest saved and New show whole, no sliver (before: the right edge, a 28px sliver)', () => {
    const left = tableLanding(grid(2), VIEW, COL);
    expect(left).toBe(91);
    expect(view(left)).toEqual({ sliver: 0, first: 1 }); // column 1 is the newest saved; New follows it
    expect(view(grid(2) - VIEW)).toEqual({ sliver: 28, first: 2 }); // the old landing: a sliver of the saved column, then New
  });

  it('many saved columns: always the newest saved, then New', () => {
    for (const saved of [1, 3, 10, 40]) {
      const left = tableLanding(grid(saved), VIEW, COL);
      expect(view(left)).toEqual({ sliver: 0, first: saved - 1 });
    }
  });

  it('a narrow view skips empty trailing dates and New', () => {
    expect(tableLanding(grid(4), 135, COL, 2)).toBe(2 * COL);
  });

  it('no saved column (only New and Trend fit): stays at the start', () => {
    expect(tableLanding(grid(0), VIEW, COL)).toBe(0);
    expect(tableLanding(100, 182, COL)).toBe(0); // no overflow at all
  });

  it('without a column width (desktop\'s sticky Trend, the additional labs) it opens at the right edge, as before', () => {
    expect(tableLanding(grid(3), VIEW, 0)).toBe(grid(3));
  });
});
