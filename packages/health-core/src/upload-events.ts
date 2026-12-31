// Counts only. Only limitUngradedTests may name tests. truncated and docx overlap other file counts.
// picturesOnly includes textless DOCX. Count limits separately from valuesDropped.
// unitsRefused counts creatinine values. firstReadSeconds is whole seconds from pick to first read.
export const UPLOAD_OUTCOME_KEYS = ['picked', 'withValues', 'screeningsOffered', 'documentOnly', 'noValues', 'openFailed', 'tooLarge', 'truncated', 'serverError', 'limitError', 'refused', 'tooLong', 'valuesDropped', 'docx', 'picturesOnly', 'undatedPrevious', 'unitsGuessed', 'unitsRefused', 'valuesLimit', 'valuesLimitUngraded', 'cancelled', 'known', 'failedFinal', 'firstReadSeconds'] as const;
export type UploadOutcomeKey = (typeof UPLOAD_OUTCOME_KEYS)[number];
/* The server refuses higher counts. */
export const UPLOAD_OUTCOME_MAX = 1000;
/* `changedSure` and `changedUnsure` count values cleared, edited or unticked.
 * Counts only. Never a value, test, unit or file. */
export const UPLOAD_REVIEW_KEYS = ['sure', 'unsure', 'notSaved', 'showAll', 'notSavedOpened', 'changedSure', 'changedUnsure', 'saved'] as const;
export type UploadReviewKey = (typeof UPLOAD_REVIEW_KEYS)[number];
/* Flags are 0 or 1. */
export const UPLOAD_REVIEW_FLAGS = ['showAll', 'notSavedOpened', 'saved'] as const satisfies readonly UploadReviewKey[];
/** Never send a value or count. */
export const UPLOAD_LABS_PLACEMENTS = ['weight', 'cholesterol', 'bloodTests'] as const;
