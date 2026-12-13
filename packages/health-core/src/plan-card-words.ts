// The plan card's own words, one copy for both apps (US-60 AC9, lead M22 (c), Brad 2026-12-13). The web reads
// them here; the iPhone keeps a Swift copy (PlanCardView.swift PlanCardWords), pinned to this one by
// ios/engine/plan-card-words.test.ts. The engine sends none of them.
import type { Suggestion } from './types';

/** The control (web) or heading (iPhone) over a card's reason and sources. */
export const WHY_THIS_SUGGESTION = 'Why this suggestion?';

/** A card's priority in words; an info card has none. */
export const PRIORITY_WORDS: Partial<Record<Suggestion['priority'], string>> = { urgent: 'Urgent', attention: 'Next step' };
