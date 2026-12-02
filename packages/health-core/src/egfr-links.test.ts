// US-73 AC15: the lab eGFR's page links to creatinine only when creatinine has a value (R8, 2026-11-11).
import { describe, expect, it } from 'vitest';
import { creatinineLinkShows } from './egfr-links';

describe('creatinineLinkShows (US-73 AC15)', () => {
  it('shows the link when creatinine has an active value', () => {
    expect(creatinineLinkShows([{ metricType: 'weight' }, { metricType: 'creatinine' }])).toBe(true);
  });

  it('hides it with no creatinine value', () => {
    expect(creatinineLinkShows([])).toBe(false);
    expect(creatinineLinkShows([{ metricType: 'weight' }, { metricType: 'egfr' }])).toBe(false);
  });
});
