// Under Dr Brad's rule, only this symptom answer raises a screening card in the full plan.
// The record plan never holds it. My health shows it as an alert (record-alerts.ts).
import type { SuggestionEvidence, SuggestionReference } from './evidence';
import { ruleOf, ruleTakes } from './screening-rules';
import type { ScreeningInputs, Suggestion } from './types';

export const REFS_SCREENING_ACS: SuggestionReference[] = [
  { label: 'American Cancer Society – Screening Guidelines', url: 'https://www.cancer.org/cancer/screening/american-cancer-society-guidelines-for-the-early-detection-of-cancer.html' },
];

export const ENDOMETRIAL_BLEEDING_ID = 'screening-endometrial-bleeding';

export const endometrialBleedingCard = (): Suggestion => ({
  id: ENDOMETRIAL_BLEEDING_ID,
  category: 'screening',
  priority: 'urgent',
  title: 'Report abnormal uterine bleeding',
  description: 'Abnormal uterine bleeding should be evaluated by your doctor promptly, especially after menopause.',
});

/** `age` is screeningAge's. */
export function endometrialBleedingCards(screenings: ScreeningInputs, age: number, sex: string | undefined): Suggestion[] {
  const rule = ruleOf('endometrial');
  return ruleTakes(rule, rule.cardAges, age, sex) && screenings.endometrialAbnormalBleeding === 'yes_need_to_report' ? [endometrialBleedingCard()] : [];
}

export const ENDOMETRIAL_BLEEDING_EVIDENCE: SuggestionEvidence = {
  reason: 'Abnormal uterine bleeding — especially after menopause — can be an early sign of endometrial cancer. Prompt evaluation is important because endometrial cancer detected early has a very high cure rate.',
  guidelines: ['ACS'],
  references: REFS_SCREENING_ACS,
};
