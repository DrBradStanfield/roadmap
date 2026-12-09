/**
 * The reference library's shapes: static pages of general education, the same
 * for every reader. Pure data: nothing here reads a person's record.
 */

/** The label every view block shows: where Dr Brad's own view departs from guidelines. */
export const VIEW_LABEL = "Dr Brad's view";

export type LibraryGroup = 'Heart and metabolism' | 'Everyday' | 'Screening' | 'Getting care';

export type LibraryPageId =
  | 'cholesterol-apob' | 'lpa' | 'blood-pressure' | 'blood-sugar' | 'kidney-function'
  | 'weight-waist' | 'protein'
  | 'screening-colorectal' | 'screening-breast' | 'screening-cervical' | 'screening-lung'
  | 'screening-prostate' | 'screening-bone-density'
  | 'urgent-care' | 'questions-for-doctor';

export type LibraryBlock =
  | { readonly kind: 'paragraph'; readonly text: string }
  | { readonly kind: 'bullets'; readonly items: readonly string[] }
  | { readonly kind: 'steps'; readonly items: readonly string[] }
  | { readonly kind: 'view'; readonly label: typeof VIEW_LABEL; readonly paragraphs: readonly string[] }
  | { readonly kind: 'note'; readonly text: string };

export interface LibrarySection {
  readonly heading: string;
  readonly blocks: readonly LibraryBlock[];
}

export interface LibrarySource {
  readonly label: string;
  readonly url: string;
}

export interface LibraryPage {
  readonly id: LibraryPageId;
  readonly title: string;
  /** One or two lines for the list. */
  readonly summary: string;
  readonly group: LibraryGroup;
  /** Unapproved text: the screens show a "Draft for review" tag. */
  readonly draft: true;
  readonly sections: readonly LibrarySection[];
  readonly sources: readonly LibrarySource[];
}

/** A view block, labelled the one way. */
export const view = (...paragraphs: string[]): LibraryBlock => ({ kind: 'view', label: VIEW_LABEL, paragraphs });
export const p = (text: string): LibraryBlock => ({ kind: 'paragraph', text });
export const bullets = (...items: string[]): LibraryBlock => ({ kind: 'bullets', items });
export const steps = (...items: string[]): LibraryBlock => ({ kind: 'steps', items });
export const note = (text: string): LibraryBlock => ({ kind: 'note', text });
