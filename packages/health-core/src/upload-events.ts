// Counts only. Test names belong only in `limitUngradedTests`.
// File counts: `truncated` and `docx` overlap others; `picturesOnly` is a textless .docx; `refused` and `tooLong` are Claude refusals; `known` is already held; `failedFinal` failed at end.
// Value counts (not files): `valuesDropped`, `undatedPrevious`, `unitsGuessed`, `unitsRefused` (creatinine), `valuesLimit` (excluded from `valuesDropped`), `valuesLimitUngraded`.
// `cancelled` is 0 or 1. `firstReadSeconds` is whole seconds from pick to first read.
export const UPLOAD_OUTCOME_KEYS = ['picked', 'withValues', 'screeningsOffered', 'screeningsSaved', 'documentOnly', 'noValues', 'openFailed', 'tooLarge', 'truncated', 'serverError', 'limitError', 'refused', 'tooLong', 'valuesDropped', 'docx', 'picturesOnly', 'undatedPrevious', 'unitsGuessed', 'unitsRefused', 'valuesLimit', 'valuesLimitUngraded', 'cancelled', 'known', 'failedFinal', 'firstReadSeconds'] as const;
export type UploadOutcomeKey = (typeof UPLOAD_OUTCOME_KEYS)[number];
/* The server refuses higher counts. */
export const UPLOAD_OUTCOME_MAX = 1000;
/* `changedSure` and `changedUnsure` count values cleared, edited or unticked.
 * Counts only. Never a value, test, unit or file. */
export const UPLOAD_REVIEW_KEYS = ['sure', 'unsure', 'notSaved', 'showAll', 'notSavedOpened', 'changedSure', 'changedUnsure', 'saved'] as const;
export type UploadReviewKey = (typeof UPLOAD_REVIEW_KEYS)[number];
/* Flags are 0 or 1. */
export const UPLOAD_REVIEW_FLAGS = ['showAll', 'notSavedOpened', 'saved'] as const satisfies readonly UploadReviewKey[];
/* Which heading's “Upload labs” was pressed. Never a value or a count. */
export const UPLOAD_LABS_PLACEMENTS = ['weight', 'cholesterol', 'bloodTests'] as const;
