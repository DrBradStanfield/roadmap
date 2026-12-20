import { expect, it } from 'vitest';
import { chartState } from '../src/chart-state';

it('AC47 counts distinct reading days and names a pressure reading', () => {
  const day = { day: '2026-12-01' };
  expect(chartState([], 'weight')).toEqual({ kind: 'empty' });
  expect(chartState([day, day], 'blood_pressure')).toEqual({ kind: 'single', line: 'A trend shows once there is another reading.' });
  expect(chartState([day], 'weight')).toEqual({ kind: 'single', line: 'A trend shows once there is another value.' });
  expect(chartState([day, { day: '2026-12-02' }], 'weight')).toEqual({ kind: 'chart' });
});
