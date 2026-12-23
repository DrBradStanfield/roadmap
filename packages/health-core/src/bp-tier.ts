// Normal, Elevated, Stage 1 and Stage 2 are the 2017 ACC/AHA categories.
// The roadmap uses ≥180 or ≥120 for crisis with NHLBI's advice. The guideline uses strictly above.
import { BP_CRISIS_TITLE, isBpCrisis } from './bp-crisis';
import { BP_THRESHOLDS, bpTargetFor } from './units';

export type BpTier = 'crisis' | 'stage2' | 'stage1' | 'elevated' | 'normal';

// A range describes the number, never a condition.
export const BP_TIER_LABEL: Readonly<Record<BpTier, string>> = {
  crisis: BP_CRISIS_TITLE, stage2: 'Blood pressure in the stage 2 range', stage1: 'Blood pressure in the stage 1 range',
  elevated: 'Elevated', normal: 'Normal',
};

export const BP_TIER_SHORT: Readonly<Record<BpTier, string>> = {
  crisis: 'Crisis range', stage2: 'Stage 2 range', stage1: 'Stage 1 range', elevated: 'Elevated', normal: 'Normal',
};

// Either half counts on its own. The BP card needs both to display.
export function isBpRaised(systolic: number | undefined, diastolic: number | undefined): boolean {
  return (systolic !== undefined && systolic >= BP_THRESHOLDS.stage1Sys)
    || (diastolic !== undefined && diastolic >= BP_THRESHOLDS.stage1Dia);
}

export function isBpAboveGoal(systolic: number | undefined, diastolic: number | undefined, age: number | undefined): boolean {
  return (systolic !== undefined && systolic >= bpTargetFor(age))
    || (diastolic !== undefined && diastolic >= BP_THRESHOLDS.stage1Dia);
}

export function bpTier(sys: number, dia: number): BpTier {
  if (isBpCrisis(sys, dia)) return 'crisis';
  if (sys >= BP_THRESHOLDS.stage2Sys || dia >= BP_THRESHOLDS.stage2Dia) return 'stage2';
  if (isBpRaised(sys, dia)) return 'stage1';
  return sys >= BP_THRESHOLDS.elevatedSys ? 'elevated' : 'normal';
}
