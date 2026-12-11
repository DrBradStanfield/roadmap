// The record plan's bundle lists (US-77 AC2), one source for both guards: record-plan-bundle.test.ts checks the
// record plan's bundle against them, and ios/engine/engine-inputs.mjs builds the iPhone engine's lists from them.
// Data only, no imports: plain Node (ios/scripts/build-engine.mjs) and vitest both read it, and nothing bundles it.

/** Every health-core file the record plan's bundle may read, sorted. record-screening.ts builds the screening cards
 *  from the screening table (screening-rules.ts), the month label (colonoscopy-schedule.ts) and the library's
 *  screening pages (their sources and Dr Brad's view). Some screening files also come by import, not by use:
 *  mappings.ts re-exports screening-inputs.ts, which reads colonoscopy-schedule.ts and through it followup-due.ts;
 *  validation.ts re-exports upsert-schemas.ts. Their result-driven strings stay in the bundle, so no text check can
 *  see them: the output tests hold that no card is driven by a result value and no medicine card, and no id outside
 *  the kept and record screening sets, ever shows (record-plan.test.ts, record-screening.test.ts).
 *  Named kept exceptions (Brad 2026-12-10, "restore all, including the PSA"), each the full plan's own card shared
 *  from one light file: bp-crisis.ts, the blood pressure crisis card; screening-followups.ts, the follow-up card a
 *  result opens, with psa-schedule.ts for the raised-PSA cards and evidence-screening.ts for the evidence those
 *  cards carry in the full plan (record-plan-restored.test.ts holds them equal to the full plan's). */
export const RECORD_PLAN_INPUTS = [
  'blood-tests.ts',
  'bp-crisis.ts',
  'bulk-row-target.ts',
  'calc-basic.ts',
  'card-wording-general.ts',
  'colonoscopy-schedule.ts',
  'core-rows.ts',
  'day-readings.ts',
  'evidence-general.ts',
  'evidence-screening.ts',
  'file-inputs.ts',
  'followup-due.ts',
  'import-hints.ts',
  'kidney.ts',
  'lab-catalog-shares.ts',
  'lab-catalog.ts',
  'lab-extraction-units.ts',
  'lab-limits.ts',
  'lab-series.ts',
  'library/screening-cancer.ts',
  'library/screening-more.ts',
  'library/types.ts',
  'mappings.ts',
  'measurement-history.ts',
  'merge-fields.ts',
  'merge-rows.ts',
  'merge.ts',
  'parseNumber.ts',
  'plan-inputs.ts',
  'plan-measures.ts',
  'pressure-halves.ts',
  'printed-range.ts',
  'profile-codes.ts',
  'psa-schedule.ts',
  'readable-rows.ts',
  'recent-trend.ts',
  'record-edits.ts',
  'record-plan.ts',
  'record-screening.ts',
  'record-time.ts',
  'reminder-rows.ts',
  'roadmap-file.ts',
  'screening-bleeding.ts',
  'screening-followups.ts',
  'screening-inputs.ts',
  'screening-rules.ts',
  'suggestions-context.ts',
  'suggestions-lifestyle-always.ts',
  'suggestions-supplements.ts',
  'units-display.ts',
  'units-locale.ts',
  'units-reported.ts',
  'units.ts',
  'upsert-schemas.ts',
  'validation-units.ts',
  'validation.ts',
  'zod-message.ts',
  'zod.ts',
];

/** The full plan's parts the record plan leaves out (a second line behind RECORD_PLAN_INPUTS). */
export const RECORD_PLAN_EXCLUDED = [
  'suggestions.ts', 'suggestions-lipids.ts', 'suggestions-metabolic.ts', 'suggestions-lifestyle.ts', 'suggestions-screening.ts',
  'medication-cascades.ts', 'medication-form.ts', 'row-grade.ts', 'row-target.ts',
  'plan.ts', 'plan-from-inputs.ts', 'plan-basis.ts', 'stat-tiles.ts', 'calculations.ts', 'calc-grades.ts',
  'reminder-schedule.ts', 'chat-context.ts', 'metric-guides.ts', 'lab-extraction.ts', 'lab-extraction-contract.ts',
  'evidence.ts', 'evidence-flags.ts', 'evidence-medicines.ts', 'card-wording.ts',
];

/** Text only an excluded part writes, in both bundles: flag and medicine card ids, the grade, eGFR stage and BMI
 *  category words. The value-triggered lifestyle ids are not here: their reasons share a map with the kept cards'
 *  (evidence-general.ts), so they ride in the bundle as keys. */
export const EXCLUDED_TEXT = [
  '"apob-high"', '"ldl-very-high"', '"non-hdl-high"', '"hba1c-diabetic"', '"bp-stage2"', '"lpa-elevated"',
  // Kept exceptions: "screening-endometrial-bleeding", which the person's own answer raises (US-77 AC9), and
  // "bp-crisis", the crisis card (Brad 2026-12-10).
  '"weight-glp1"', '"med-statin"',
  'Mildly to Moderately Decreased', 'Moderately to Severely Decreased', '"Severely Decreased"', 'Kidney Failure', 'Low Normal',
  'Prediabetic', 'Above optimal', 'Obese (Class',
  'familial hypercholesterolemia', 'Levels like this carry a much higher heart risk.',
];

/** The record plan's text check: the shared text, plus medication-options.ts's drug names (that file has left the
 *  record plan's bundle; the iPhone engine reads it). screening-followup-info.ts has left it too, but each of its
 *  words is also in screening-rules.ts, which stays. */
export const RECORD_PLAN_EXCLUDED_TEXT = [...EXCLUDED_TEXT, 'pitavastatin', 'dulaglutide'];
