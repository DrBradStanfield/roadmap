// The abnormal-uterine-bleeding card (Brad's standing ruling: the one screening card the person's own answer
// raises): its words and evidence in one light file, read by the full plan (suggestions-screening.ts,
// evidence-screening.ts) and by the record plan (record-screening.ts, US-77 AC9), so the two cannot part.
import type { SuggestionEvidence, SuggestionReference } from './evidence';
import type { Suggestion } from './types';

export const REFS_SCREENING_ACS: SuggestionReference[] = [
  { label: 'American Cancer Society – Screening Guidelines', url: 'https://www.cancer.org/cancer/screening/american-cancer-society-guidelines-for-the-early-detection-of-cancer.html' },
];

export const ENDOMETRIAL_BLEEDING_ID = 'screening-endometrial-bleeding';

/** The card, when the endometrial question's answer says there is bleeding to report. */
export const endometrialBleedingCard = (): Suggestion => ({
  id: ENDOMETRIAL_BLEEDING_ID,
  category: 'screening',
  priority: 'urgent',
  title: 'Report abnormal uterine bleeding',
  description: 'Abnormal uterine bleeding should be evaluated by your doctor promptly, especially after menopause.',
});

export const ENDOMETRIAL_BLEEDING_EVIDENCE: SuggestionEvidence = {
  reason: 'Abnormal uterine bleeding — especially after menopause — can be an early sign of endometrial cancer. Prompt evaluation is important because endometrial cancer detected early has a very high cure rate.',
  guidelines: ['ACS'],
  references: REFS_SCREENING_ACS,
};
