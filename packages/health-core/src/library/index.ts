/**
 * The reference library: static pages of general health education, the same
 * for every reader and opened by the reader's choice. DRAFT, unapproved clinical
 * text: every page carries `draft: true`.
 *
 * Pure data. Nothing here takes or reads a person's record, and no page is chosen,
 * ordered or highlighted by a value. ABOUT_PAGE_FOR_METRIC links a measure to its
 * page for everyone, whatever the value. The pages copy facts as text and import
 * no engine module; library.test.ts pins each quoted threshold to its constant.
 */
import { BLOOD_PRESSURE_PAGE, BLOOD_SUGAR_PAGE, KIDNEY_PAGE } from './metabolic';
import { BREAST_PAGE, CERVICAL_PAGE, COLORECTAL_PAGE } from './screening-cancer';
import { BONE_DENSITY_PAGE, LUNG_PAGE, PROSTATE_PAGE } from './screening-more';
import { CHOLESTEROL_PAGE, LPA_PAGE } from './heart';
import { PROTEIN_PAGE, WEIGHT_PAGE } from './everyday';
import { QUESTIONS_PAGE, URGENT_CARE_PAGE } from './care';
import type { LibraryGroup, LibraryPage, LibraryPageId } from './types';

export type { LibraryBlock, LibraryGroup, LibraryPage, LibraryPageId, LibrarySection, LibrarySource } from './types';
export { VIEW_LABEL } from './types';

/** The groups, in list order. */
export const LIBRARY_GROUPS: readonly LibraryGroup[] = ['Heart and metabolism', 'Everyday', 'Screening', 'Getting care'];

/** Every page, in a fixed order: by group, then as listed. */
export const LIBRARY_PAGES: readonly LibraryPage[] = [
  CHOLESTEROL_PAGE, LPA_PAGE, BLOOD_PRESSURE_PAGE, BLOOD_SUGAR_PAGE, KIDNEY_PAGE,
  WEIGHT_PAGE, PROTEIN_PAGE,
  COLORECTAL_PAGE, BREAST_PAGE, CERVICAL_PAGE, LUNG_PAGE, PROSTATE_PAGE, BONE_DENSITY_PAGE,
  URGENT_CARE_PAGE, QUESTIONS_PAGE,
];

/** The page with this id, or undefined. */
export function libraryPage(id: string): LibraryPage | undefined {
  return LIBRARY_PAGES.find((page) => page.id === id);
}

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
