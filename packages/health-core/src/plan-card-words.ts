import type { Suggestion } from './types';

export const WHY_THIS_SUGGESTION = 'Why this suggestion?';

export const PRIORITY_WORDS: Partial<Record<Suggestion['priority'], string>> = { urgent: 'Urgent', attention: 'Next step' };
