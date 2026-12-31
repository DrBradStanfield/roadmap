import { BP_CRISIS_EVIDENCE, BP_CRISIS_ID, bpCrisisCard } from './bp-crisis';
import { knownMinorOf } from './calc-basic';
import { monthLabel } from './month-label';
import { dayOf } from './record-time';
import { usableInputs, type PlanInputs } from './plan-inputs';
import { planAge } from './plan-measures';
import { ENDOMETRIAL_BLEEDING_EVIDENCE, ENDOMETRIAL_BLEEDING_ID, endometrialBleedingCards } from './screening-bleeding';
import { screeningAge } from './screening-rules';
import { attachEvidence, bareReading } from './suggestions-context';
import type { Suggestion } from './types';
import { isBpCrisis } from './units';
import { validateHealthInputs } from './validation';

const EVIDENCE = { [BP_CRISIS_ID]: BP_CRISIS_EVIDENCE, [ENDOMETRIAL_BLEEDING_ID]: ENDOMETRIAL_BLEEDING_EVIDENCE };

/** The two safety cards at the top of My health (Dr Brad, 2026-12-31), when the full plan would show them.
 *  Neither needs a height, so they show even when there is no plan. */
export function recordAlerts({ inputs: given, screenings, currentRows }: PlanInputs, now: Date): Suggestion[] {
  const inputs = usableInputs(given, validateHealthInputs(given, now));
  // The full plan shows a known minor only its adults-only card.
  if (knownMinorOf(inputs, now)) return [];
  const { systolicBp: sys, diastolicBp: dia } = inputs;
  const age = planAge(inputs, now);
  const pressure = currentRows.find((row) => row.metricType === 'systolic_bp');
  return attachEvidence([
    ...(sys !== undefined && dia !== undefined && isBpCrisis(sys, dia) ? [{
      ...bpCrisisCard(sys, dia, bareReading(inputs)),
      ...(pressure && { readingDate: `Reading from ${monthLabel(dayOf(pressure.recordedAt))}` }),
    }] : []),
    ...(age === undefined ? [] : endometrialBleedingCards(screenings, screeningAge(inputs, now, age), inputs.sex)),
  ], EVIDENCE);
}
