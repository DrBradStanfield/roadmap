/**
 * US-15 AC33a: dropLimits takes fields' limits off a payload in place, as
 * runRoadmap does for each field it states or takes out of the run. Synthetic values.
 */
import { describe, expect, it } from 'vitest';
import { dropLimits } from './lab-limits';

describe('US-15 AC33a: dropLimits', () => {
  const LDL_LIMIT = { comparator: '<', bound: 1.0, graded: true };
  const HBA1C_LIMIT = { comparator: '<', bound: 30, graded: true };

  it('the last limit taken off takes the limits key with it, and the other keys stay', () => {
    const inputs: Record<string, unknown> = { sex: 'male', limits: { ldlC: LDL_LIMIT } };
    dropLimits(inputs, ['ldlC']);
    expect(inputs).toEqual({ sex: 'male' });
    expect(inputs).not.toHaveProperty('limits');
  });

  it('inputs with no limits get no limits key', () => {
    const inputs: Record<string, unknown> = { sex: 'male' };
    dropLimits(inputs, ['ldlC']);
    expect(inputs).toEqual({ sex: 'male' });
    expect(inputs).not.toHaveProperty('limits');
  });

  it('another field\'s limit stays', () => {
    const inputs: Record<string, unknown> = { limits: { ldlC: LDL_LIMIT, hba1c: HBA1C_LIMIT } };
    dropLimits(inputs, ['ldlC']);
    expect(inputs).toEqual({ limits: { hba1c: HBA1C_LIMIT } });
  });

  it('every field named loses its limit', () => {
    const inputs: Record<string, unknown> = { limits: { ldlC: LDL_LIMIT, hba1c: HBA1C_LIMIT } };
    dropLimits(inputs, ['hba1c', 'ldlC']);
    expect(inputs).toEqual({});
  });

  it('no field named: the inputs keep the limits they hold', () => {
    const limits = { ldlC: LDL_LIMIT };
    const inputs: Record<string, unknown> = { limits };
    dropLimits(inputs, []);
    expect(inputs.limits).toBe(limits);
  });
});
