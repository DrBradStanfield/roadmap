// @vitest-environment jsdom
/**
 * US-62 AC57: the eGFR's day and source (`egfrCurrent`) keep one object while they hold
 * still, so My health's topic layout and row models, which depend on it, are not worked
 * out again on an unrelated render. A new day or source gives a new object. Synthetic data only.
 */
import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { HealthResults } from '@roadmap/health-core/types';
import { usePlanRows } from './usePlanRows';

type Args = Parameters<typeof usePlanRows>[0];
const results = { eGFR: 92 } as unknown as HealthResults;
const base: Args = {
  inputs: {}, results, unitSystem: 'si', metricUnitOverrides: {}, history: [], labValueHistory: [],
  planInputs: { creatinineDay: '2026-08-01' },
};

describe('US-62 AC57: egfrCurrent is one object while its day and source hold', () => {
  it('a re-render with the same day and source keeps the object; a new day gives a new one', () => {
    const { result, rerender } = renderHook((args: Args) => usePlanRows(args), { initialProps: base });
    const first = result.current.egfrCurrent;
    expect(first).toEqual({ day: '2026-08-01', source: 'calculated' });
    rerender({ ...base, inputs: {}, planInputs: { creatinineDay: '2026-08-01' } }); // new objects, same values
    expect(result.current.egfrCurrent).toBe(first);
    rerender({ ...base, planInputs: { creatinineDay: '2026-08-05' } });
    expect(result.current.egfrCurrent).toEqual({ day: '2026-08-05', source: 'calculated' });
  });

  it('the lab\'s eGFR: its day and the lab source; none without an eGFR', () => {
    const lab: Args = { ...base, results: { eGFR: 70, eGFRFromLab: true } as unknown as HealthResults, planInputs: { labEgfrDate: '2026-07-01' } };
    const { result, rerender } = renderHook((args: Args) => usePlanRows(args), { initialProps: lab });
    expect(result.current.egfrCurrent).toEqual({ day: '2026-07-01', source: 'lab' });
    rerender({ ...base, results: {} as HealthResults });
    expect(result.current.egfrCurrent).toBeNull();
  });
});
