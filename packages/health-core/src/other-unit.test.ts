import { expect, it } from 'vitest';
import { otherUnitOffer } from './cell-input';
import { getDisplayRange, hasUnitChoice } from './units-display';
import { UNIT_DEFS, type MetricType } from './units';

const metrics = (Object.keys(UNIT_DEFS) as MetricType[]).filter(hasUnitChoice);

it.each(metrics)('US-03 AC8 offers only a unit that fits for %s', metric => {
  const si = getDisplayRange(metric, 'si');
  const conventional = getDisplayRange(metric, 'conventional');
  const ranges = { si, conventional };
  for (const shown of ['si', 'conventional'] as const) {
    const other = shown === 'si' ? 'conventional' : 'si';
    const fits = (range: typeof si, n: number) => (range.minExclusive ? n > range.min : n >= range.min) && n <= range.max;
    for (const n of [0, si.min, conventional.min, si.max, conventional.max, 99999]) {
      const offered = metric !== 'lpa' && !fits(ranges[shown], n) && fits(ranges[other], n);
      expect(otherUnitOffer(metric, String(n), shown)?.unit).toBe(offered ? other : undefined);
    }
  }
});

it('US-62 AC10 leaves Lp(a) and invalid text alone', () => {
  expect(otherUnitOffer('lpa', '700', 'mg/dL')).toBeNull();
  expect(otherUnitOffer('ldl', '130-', 'si')).toBeNull();
});
