import { BP_CRISIS_EVIDENCE, BP_CRISIS_ID, bpCrisisCard } from './bp-crisis';
import { knownMinorOf } from './calc-basic';
import { egfrResult } from './kidney';
import { KIDNEY_EVIDENCE, kidneyCards, potassiumCards } from './kidney-cards';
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

const EVIDENCE = { ...KIDNEY_EVIDENCE, [BP_CRISIS_ID]: BP_CRISIS_EVIDENCE, [ENDOMETRIAL_BLEEDING_ID]: ENDOMETRIAL_BLEEDING_EVIDENCE };

function readingDate(day?: string) {
  return day ? { readingDate: `Reading from ${monthLabel(day)}` } : {};
}

/** My health shows these even when the record has no height and cannot show a plan. */
export function recordAlerts({ inputs: given, screenings, currentRows, potassium }: PlanInputs, now: Date): Suggestion[] {
  const inputs = usableInputs(given, validateHealthInputs(given, now));
  // The full plan shows a known minor only its adults-only card.
  if (knownMinorOf(inputs, now)) return [];
  const { systolicBp: sys, diastolicBp: dia } = inputs;
  const age = planAge(inputs, now);
  const kidney = egfrResult(inputs, age, now);
  const kidneyDay = kidney.eGFRFromLab ? inputs.labEgfrDate : inputs.creatinineDay;
  const pressure = currentRows.find((row) => row.metricType === 'systolic_bp');
  return attachEvidence([
    ...(sys !== undefined && dia !== undefined && isBpCrisis(sys, dia) ? [{
      ...bpCrisisCard(sys, dia, bareReading(inputs)),
      ...readingDate(pressure && dayOf(pressure.recordedAt)),
    }] : []),
    ...potassiumCards(potassium, now).map(card => ({ ...card, ...readingDate(potassium && dayOf(potassium.recordedAt)) })),
    ...kidneyCards(inputs, kidney).map(card => ({ ...card, ...readingDate(kidneyDay) })),
    ...(age === undefined ? [] : endometrialBleedingCards(screenings, screeningAge(inputs, now, age), inputs.sex)),
  ], EVIDENCE);
}
