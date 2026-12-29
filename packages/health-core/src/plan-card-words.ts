import type { Suggestion } from './types';

export const WHY_THIS_SUGGESTION = 'Why this suggestion?';
export const SOURCES_ONLY = 'Sources';

export const evidenceHeading = (reason?: string): string => reason ? WHY_THIS_SUGGESTION : SOURCES_ONLY;

export const PRIORITY_WORDS: Partial<Record<Suggestion['priority'], string>> = { urgent: 'Urgent', attention: 'Next step' };
