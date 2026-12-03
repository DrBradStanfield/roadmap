// US-75 AC4: the blood pressure tiers, one rule for the plan's cards and the widget.
import { describe, expect, it } from 'vitest';
import { BP_TIER_LABEL, bpTier, isBpAboveGoal } from './bp-tier';
import { calculateHealthResults } from './calculations';

describe('bpTier (algorithm § Blood Pressure)', () => {
  it('grades each boundary: the higher half decides', () => {
    const cases: Array<[number, number, string]> = [
      [119, 79, 'normal'], [120, 79, 'elevated'], [129, 79, 'elevated'],
      [130, 79, 'stage1'], [110, 80, 'stage1'], [139, 89, 'stage1'],
      [140, 70, 'stage2'], [110, 90, 'stage2'], [179, 119, 'stage2'],
      [180, 70, 'crisis'], [110, 120, 'crisis'],
    ];
    for (const [sys, dia, tier] of cases) expect([sys, dia, bpTier(sys, dia)]).toEqual([sys, dia, tier]);
  });

  it('the plan\'s tier card is the tier\'s, titled by the same label; Normal and Elevated have none', () => {
    for (const [sys, dia] of [[118, 76], [125, 78], [134, 82], [150, 95], [185, 100]]) {
      const tier = bpTier(sys, dia);
      const card = calculateHealthResults({ heightCm: 175, systolicBp: sys, diastolicBp: dia }).suggestions
        .find((s) => ['bp-crisis', 'bp-stage2', 'bp-stage1'].includes(s.id));
      const expected = { crisis: 'bp-crisis', stage2: 'bp-stage2', stage1: 'bp-stage1' }[tier as 'crisis'];
      expect(card?.id).toBe(expected);
      if (card) expect(card.title).toBe(BP_TIER_LABEL[tier]);
    }
  });
});

describe('isBpAboveGoal (US-07 AC28, approved by Brad 2026-12-04)', () => {
  it('above the goal of below {120 or 130}/80: the systolic at its age line or the diastolic at 80, either half alone', () => {
    const cases: Array<[number | undefined, number | undefined, number | undefined, boolean]> = [
      [119, 79, 64, false], [120, 79, 64, true], [119, 80, 64, true],
      [129, 79, 65, false], [130, 79, 65, true], [129, 80, 65, true],
      [119, 79, undefined, false], [120, 79, undefined, true],
      [125, undefined, 40, true], [undefined, 80, 40, true], [undefined, 79, 40, false], [undefined, undefined, 40, false],
    ];
    for (const [sys, dia, age, above] of cases) expect([sys, dia, age, isBpAboveGoal(sys, dia, age)]).toEqual([sys, dia, age, above]);
  });
});
