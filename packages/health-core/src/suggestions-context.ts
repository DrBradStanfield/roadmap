// What every card builder reads (untangle lead A2-2): generateSuggestions
// (suggestions.ts) builds it once per plan, and each suggestions-<domain>.ts
// builder takes it and returns its own cards. Builders never write to it.
import type { HealthResults, ScreeningInputs, SuggestionInputs } from './types';

export interface SuggestionContext {
  readonly inputs: SuggestionInputs;
  readonly results: HealthResults;
  readonly screenings?: ScreeningInputs;
  /** The moment screening due dates are measured against (US-31 AC11). */
  readonly now: Date;
}
