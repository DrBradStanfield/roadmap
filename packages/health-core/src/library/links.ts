import type { LibraryGroup, LibraryPageId } from './types';

/** Titles for value pages. Summaries stay with the Guides list in the reader. */
export const libraryLinks: Record<LibraryPageId, { title: string; group: LibraryGroup }> = {
  'cholesterol-apob': { title: 'Cholesterol and ApoB', group: 'Heart and metabolism' },
  'lpa': { title: 'Lp(a)', group: 'Heart and metabolism' },
  'blood-pressure': { title: 'Blood pressure', group: 'Heart and metabolism' },
  'blood-sugar': { title: 'Blood sugar and HbA1c', group: 'Heart and metabolism' },
  'kidney-function': { title: 'Kidney function', group: 'Heart and metabolism' },
  'weight-waist': { title: 'Weight and waist', group: 'Everyday' },
  'protein': { title: 'Protein', group: 'Everyday' },
  'screening-colorectal': { title: 'Colorectal (bowel) cancer screening', group: 'Screening' },
  'screening-breast': { title: 'Breast cancer screening', group: 'Screening' },
  'screening-cervical': { title: 'Cervical cancer screening', group: 'Screening' },
  'screening-lung': { title: 'Lung cancer screening', group: 'Screening' },
  'screening-prostate': { title: 'Prostate cancer screening (PSA)', group: 'Screening' },
  'screening-bone-density': { title: 'Bone density (DEXA) scans', group: 'Screening' },
  'urgent-care': { title: 'When to seek urgent care', group: 'Getting care' },
  'questions-for-doctor': { title: 'Questions to ask your doctor', group: 'Getting care' },
};

/**
 * A measure's "About" page, the same for every reader. Keys are the ones the apps
 * show: metric types (mappings.ts), the metric guide's `blood_pressure`, the stat
 * tiles' keys, the lipid marker kinds and the screening ids (screening-rules.ts).
 * Endometrial screening has no page yet.
 */
export const ABOUT_PAGE_FOR_METRIC: Readonly<Record<string, LibraryPageId>> = {
  apob: 'cholesterol-apob', apoB: 'cholesterol-apob', ldl: 'cholesterol-apob', nonHdl: 'cholesterol-apob',
  total_cholesterol: 'cholesterol-apob', hdl: 'cholesterol-apob', triglycerides: 'cholesterol-apob',
  lpa: 'lpa',
  hba1c: 'blood-sugar',
  blood_pressure: 'blood-pressure', systolic_bp: 'blood-pressure', diastolic_bp: 'blood-pressure',
  weight: 'weight-waist', waist: 'weight-waist', bmi: 'weight-waist', whtr: 'weight-waist', ibw: 'weight-waist',
  protein: 'protein',
  egfr: 'kidney-function', creatinine: 'kidney-function',
  psa: 'screening-prostate',
  colorectal: 'screening-colorectal', breast: 'screening-breast', cervical: 'screening-cervical',
  lung: 'screening-lung', prostate: 'screening-prostate', dexa: 'screening-bone-density',
};

/** A measure's "About" page: its id, title and label, or null when the measure has none. */
export function aboutPage(metricKey: string): { id: LibraryPageId; title: string; label: string } | null {
  const id = Object.prototype.hasOwnProperty.call(ABOUT_PAGE_FOR_METRIC, metricKey) ? ABOUT_PAGE_FOR_METRIC[metricKey] : undefined;
  if (!id) return null;
  const { title } = libraryLinks[id];
  return { id, title, label: `About ${title}` };
}

/**
 * The guides no measure owns, each linked where it belongs (US-77 AC44): beside a value's page (`value`, by the
 * metric key the page shows), at the foot of a question card (`question`, by its card id) or beside the record's
 * export (`record`). Every client asks guideLink for the place it draws, so the places are decided here once.
 */
const GUIDE_BESIDE: Readonly<Record<'value' | 'question' | 'record', Readonly<Record<string, { id: LibraryPageId; label?: string }>>>> = {
  value: { blood_pressure: { id: 'urgent-care' } },
  question: { protein: { id: 'protein', label: 'Read the full guide' } },
  record: { export: { id: 'questions-for-doctor' } },
};

/** The guide linked at a place and key: its id, title and label (the title unless the place has its own), or null. */
export function guideLink(place: string, key: string): { id: LibraryPageId; title: string; label: string } | null {
  const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
  if (!has(GUIDE_BESIDE, place)) return null;
  const at = GUIDE_BESIDE[place as keyof typeof GUIDE_BESIDE];
  if (!has(at, key)) return null;
  const { id, label } = at[key];
  const { title } = libraryLinks[id];
  return { id, title, label: label ?? title };
}
