import { expect, it } from 'vitest';
import { egfrSubject } from './plan-rows';

it('opens the lab eGFR only when it supplied the value and its series still exists', () => {
  expect(egfrSubject(true, true)).toEqual({ kind: 'lab', seriesKey: 'egfr' });
  expect(egfrSubject(true, false)).toEqual({ kind: 'core', metric: 'creatinine' });
  expect(egfrSubject(false, true)).toEqual({ kind: 'core', metric: 'creatinine' });
});
