import type { Suggestion } from './types';

export const WHY_THIS_SUGGESTION = 'Why this suggestion?';
export const SOURCES_ONLY = 'Sources';

export const evidenceHeading = (reason?: string): string => reason ? WHY_THIS_SUGGESTION : SOURCES_ONLY;

/** What a grouped card is about, beside its priority word: "blood_pressure" is "Blood Pressure". */
export const categoryWords = (category: string): string => category.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');

export const PRIORITY_WORDS: Partial<Record<Suggestion['priority'], string>> = { urgent: 'Urgent', attention: 'Next step' };
