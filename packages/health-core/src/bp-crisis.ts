import type { SuggestionEvidence } from './evidence';
import { GUIDELINES_BP, REFS_BP_LIFESTYLE, REFS_BP_TRIALS } from './evidence-general';
import type { Suggestion } from './types';
import { BP_THRESHOLDS } from './units';

export const BP_CRISIS_ID = 'bp-crisis';
export const BP_CRISIS_TITLE = 'Blood pressure in the crisis range';

export const isBpCrisis = (sys: number, dia: number): boolean => sys >= BP_THRESHOLDS.crisisSys || dia >= BP_THRESHOLDS.crisisDia;

export const bpCrisisCard = (sys: number, dia: number, bare: (field: 'systolicBp' | 'diastolicBp', value: number) => string): Suggestion => ({
  id: BP_CRISIS_ID,
  category: 'blood_pressure',
  priority: 'urgent',
  title: BP_CRISIS_TITLE,
  description: `Your BP of ${bare('systolicBp', sys)}/${bare('diastolicBp', dia)} mmHg is dangerously high. If you have no symptoms, rest and recheck it after 5 minutes; if it is still ${BP_THRESHOLDS.crisisSys}/${BP_THRESHOLDS.crisisDia} or higher (either number), call your doctor. If you have chest, back or belly pain, shortness of breath, numbness or weakness, a change in vision, difficulty speaking or a sudden severe headache, call your local emergency number (111 in NZ, 000 in Australia, 911 in the US, 999 in the UK).`,
});

export const BP_CRISIS_EVIDENCE: SuggestionEvidence = {
  reason: 'A blood pressure reading this high (180/120 mmHg or more, on either number) is classified as a hypertensive crisis. The US National Heart, Lung, and Blood Institute advises: with no symptoms, wait 5 minutes and check again, and if it is still this high, call your doctor, who may start or change a medicine. With symptoms such as chest, back or belly pain, shortness of breath, numbness or weakness, a change in vision, trouble speaking or a sudden severe headache, it is an emergency: call your local emergency number. Do not wait to see if it comes down on its own.',
  guidelines: [...GUIDELINES_BP],
  references: [
    { label: 'NHLBI – High blood pressure: symptoms (what to do at 180/120)', url: 'https://www.nhlbi.nih.gov/health/high-blood-pressure/symptoms' },
    ...REFS_BP_LIFESTYLE, ...REFS_BP_TRIALS,
  ],
};
