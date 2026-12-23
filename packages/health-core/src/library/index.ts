// Never read a person's record or import engine modules.
// No value may choose, order or highlight a page or change its content.
import { BLOOD_PRESSURE_PAGE, BLOOD_SUGAR_PAGE, KIDNEY_PAGE } from './metabolic';
import { BREAST_PAGE, CERVICAL_PAGE, COLORECTAL_PAGE } from './screening-cancer';
import { BONE_DENSITY_PAGE, LUNG_PAGE, PROSTATE_PAGE } from './screening-more';
import { CHOLESTEROL_PAGE, LPA_PAGE } from './heart';
import { PROTEIN_PAGE, WEIGHT_PAGE } from './everyday';
import { QUESTIONS_PAGE, URGENT_CARE_PAGE } from './care';
import type { LibraryGroup, LibraryPage } from './types';

export type { LibraryBlock, LibraryGroup, LibraryPage, LibraryPageId, LibrarySection, LibrarySource } from './types';
export { VIEW_LABEL } from './types';

export const LIBRARY_GROUPS: readonly LibraryGroup[] = ['Heart and metabolism', 'Everyday', 'Screening', 'Getting care'];

export const LIBRARY_PAGES: readonly LibraryPage[] = [
  CHOLESTEROL_PAGE, LPA_PAGE, BLOOD_PRESSURE_PAGE, BLOOD_SUGAR_PAGE, KIDNEY_PAGE,
  WEIGHT_PAGE, PROTEIN_PAGE,
  COLORECTAL_PAGE, BREAST_PAGE, CERVICAL_PAGE, LUNG_PAGE, PROSTATE_PAGE, BONE_DENSITY_PAGE,
  URGENT_CARE_PAGE, QUESTIONS_PAGE,
];

export function libraryPage(id: string): LibraryPage | undefined {
  return LIBRARY_PAGES.find((page) => page.id === id);
}

export { ABOUT_PAGE_FOR_METRIC } from './links';
