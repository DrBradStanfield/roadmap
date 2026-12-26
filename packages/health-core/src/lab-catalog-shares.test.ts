// US-21 AC28: the catalogue in lab-catalog.ts carries the shares in lab-catalog-shares.ts and routes by them.
import { describe, expect, it } from 'vitest';
import { shareEntries } from './lab-catalog-shares';
import { LAB_CATALOG, LAB_PLAUSIBLE_RANGES, labNameForUnit } from './lab-catalog';

describe('US-21 AC28 — the catalogue carries the shares', () => {
  it('US-21 AC28 — the catalogue holds every share, and a count name in % routes to it', () => {
    expect(shareEntries().map((e) => LAB_CATALOG.some((c) => c.key === e.key))).toEqual(Array(8).fill(true));
    expect(labNameForUnit('Neutrophils', '%')).toBe('neutrophils_pct');
    expect(LAB_PLAUSIBLE_RANGES.nrbc_per_100_wbc).toEqual({ min: 0, max: 1000 });
    expect(LAB_PLAUSIBLE_RANGES.neutrophils_pct).toEqual({ min: 0, max: 100 });
  });
});
