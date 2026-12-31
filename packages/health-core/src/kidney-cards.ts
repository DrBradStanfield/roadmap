import type { SuggestionEvidence } from './evidence';
import { isCalendarDay } from './measurement-history';
import { bandDecides, egfrAsPrinted, limitOf, withComparator } from './lab-limits';
import { dayOf, latestDayOnEarth, localDay } from './record-time';
import { addMonths } from './reminder-schedule';
import type { HealthResults, Suggestion, SuggestionInputs } from './types';
import { EGFR_THRESHOLDS } from './units';

// UK Kidney Association, community. The three-month window is Brad's (2027-01-01).
export function potassiumCards(row: SuggestionInputs['potassium'], now: Date): Suggestion[] {
  if (!row || !Number.isFinite(row.value) || row.value < 6 || row.value > 20 || (row.value === 20 && row.comparator === '>') || row.comparator?.startsWith('<')) return [];
  const day = dayOf(row.recordedAt);
  if (!isCalendarDay(day) || day > latestDayOnEarth(now) || addMonths(day, 3) <= localDay(now)) return [];
  const severe = row.value >= 6.5;
  return [{
    id: 'potassium-alert', category: 'bloodwork', priority: 'urgent',
    title: severe ? 'Your potassium is very high' : 'Your potassium is high',
    description: `Your saved result is ${withComparator(String(row.value), row.comparator)} mmol/L. ` + (severe
      ? "A potassium of 6.5 or more can affect the heart's rhythm. If this result is new, go to an emergency department now, even if you feel well. A blood sample can read high by mistake, so doctors usually repeat it at once."
      : 'If this result is new, call your doctor today. A repeat test is usually done within a day. If you feel unwell, have chest pain, a fluttering or irregular heartbeat or muscle weakness, go to an emergency department now.'),
  }];
}

export function kidneyCards(inputs: Partial<SuggestionInputs>, results: Pick<HealthResults, 'eGFR'>): Suggestion[] {
  const limit = limitOf(inputs, 'labEgfr');
  const below = (line: number) => limit
    ? limit.comparator.startsWith('<') && bandDecides([line], limit.comparator, limit.bound)
    : results.eGFR !== undefined && results.eGFR < line;
  if (inputs.labEgfrOutdated || results.eGFR === undefined || !below(EGFR_THRESHOLDS.moderatelyDecreased)) return [];
  const opening = below(EGFR_THRESHOLDS.severelyDecreased)
    ? 'A result this low needs medical care soon. If this result is new, call your doctor today. ' : '';
  return [{
    id: 'egfr-low', category: 'bloodwork', priority: 'attention',
    title: 'Your kidney result is low',
    description: `${opening}Your saved eGFR is ${egfrAsPrinted(inputs, results)}. Kidney guidelines suggest seeing a kidney specialist when it is below 30. If you don't already see one, ask your doctor. Some medicine doses also need to change at this level, so check yours with your doctor or pharmacist.`,
  }];
}

export const KIDNEY_EVIDENCE: Record<string, SuggestionEvidence> = {
  'potassium-alert': {
    reason: '6.5 or more needs hospital assessment at once; 6.0 to 6.4 needs a repeat within a day.',
    guidelines: ['UK Kidney Association'],
    references: [{ label: 'UK Kidney Association – Hyperkalaemia, Section I: Community', url: 'https://guidelines.ukkidney.org/hyperkalaemia/6-summary-of-clinical-practice-guideline-for-hyperkalaemia/6-1-section-i-community/' }],
  },
  'egfr-low': {
    reason: 'Kidney guidelines suggest seeing a kidney specialist when it is below 30.',
    guidelines: ['KDIGO 2024'],
    references: [{ label: 'KDIGO 2024 – Clinical Practice Guideline for the Evaluation and Management of Chronic Kidney Disease', url: 'https://kdigo.org/wp-content/uploads/2024/03/KDIGO-2024-CKD-Guideline.pdf' }],
  },
};
