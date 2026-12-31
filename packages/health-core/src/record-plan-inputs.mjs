// The record plan's bundle lists (US-77 AC2), one source for both guards: record-plan-bundle.test.ts checks the
// record plan's bundle against them, and ios/engine/engine-inputs.mjs builds the iPhone engine's lists from them.
// Data only, no imports: plain Node (ios/scripts/build-engine.mjs) and vitest both read it, and nothing bundles it.

/** Every health-core file the record plan's bundle may read, sorted. record-screening.ts builds the screening cards
 *  from the screening table (screening-rules.ts), the month label (colonoscopy-schedule.ts) and the shared
 *  screening notes and sources (library/screening-shared.ts). Some screening files also come by import, not by use:
 *  mappings.ts re-exports screening-inputs.ts, which reads colonoscopy-schedule.ts and through it followup-due.ts;
 *  validation.ts re-exports upsert-schemas.ts. Their result-driven strings stay in the bundle, so no text check can
 *  see them: the output tests hold that no card is driven by a result value and no medicine card, and no id outside
 *  the record screening set, ever shows (record-plan.test.ts, record-screening.test.ts). The full plan's crisis,
 *  follow-up, raised-PSA and bleeding cards stay out (US-77 AC15, AC16): their files are excluded below. The screen,
 *  not the record plan, shows the pressure, potassium, kidney and bleeding cards (record-alerts.ts, SCREEN_ALERT_INPUTS). */
export const RECORD_PLAN_INPUTS = [
  'blood-tests.ts',
  'calc-basic.ts',
  'card-wording-general.ts',
  'colonoscopy-schedule.ts',
  'core-rows.ts',
  'day-readings.ts',
  'english.ts',
  'evidence-general.ts',
  'file-inputs.ts',
  'followup-due.ts',
  'import-hints.ts',
  'kidney.ts',
  'lab-catalog-shares.ts',
  'lab-catalog.ts',
  'lab-extraction-units.ts',
  'lab-limits.ts',
  'library/screening-shared.ts',
  'library/types.ts',
  'lipid-readings.ts',
  'mappings.ts',
  'measurement-history.ts',
  'merge-fields.ts',
  'merge-rows.ts',
  'merge.ts',
  'parseNumber.ts',
  'plan-inputs.ts',
  'plan-measures.ts',
  'profile-codes.ts',
  'psa-band.ts',
  'recent-trend.ts',
  'record-edit-rules.ts',
  'record-plan.ts',
  'record-screening.ts',
  'record-time.ts',
  'reminder-rows.ts',
  'roadmap-file.ts',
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
  // Keep medication-form.ts on the list to catch its reintroduction into the bundle.
  'medication-cascades.ts', 'medication-form.ts', 'row-target.ts', 'psa-schedule.ts',
  'bp-crisis.ts', 'kidney-cards.ts', 'screening-followups.ts', 'screening-bleeding.ts', 'evidence-screening.ts',
  'plan.ts', 'plan-from-inputs.ts', 'plan-basis.ts', 'stat-tiles.ts', 'calculations.ts', 'calc-grades.ts',
  'reminder-schedule.ts', 'chat-context.ts', 'lab-extraction.ts', 'lab-extraction-contract.ts',
  'evidence.ts', 'evidence-flags.ts', 'evidence-medicines.ts', 'card-wording.ts',
];

/** Text only an excluded part writes, in both bundles: flag and medicine card ids, the grade, eGFR stage and BMI
 *  category words. The value-triggered lifestyle ids are not here: their reasons share a map with the kept cards'
 *  (evidence-general.ts), so they ride in the bundle as keys. */
export const EXCLUDED_TEXT = [
  '"apob-high"', '"ldl-very-high"', '"non-hdl-high"', '"hba1c-diabetic"', '"bp-crisis"', '"bp-stage2"', '"lpa-elevated"',
  '"potassium-alert"', '"egfr-low"', '"screening-endometrial-bleeding"', '"screening-prostate-elevated"',
  '"weight-glp1"', '"med-statin"',
  'Mildly to Moderately Decreased', 'Moderately to Severely Decreased', '"Severely Decreased"', 'Kidney Failure', 'Low Normal',
  'Prediabetic', 'Above optimal', 'Obese (Class',
  'Levels this high can be inherited', 'Levels like this carry a much higher heart risk.',
];

/** The record plan's text check: the shared text, plus medication-options.ts's drug names (that file has left the
 *  record plan's bundle; the iPhone engine reads it). screening-followup-info.ts has left it too, but each of its
 *  words is also in screening-rules.ts, which stays. */
export const RECORD_PLAN_EXCLUDED_TEXT = [...EXCLUDED_TEXT, 'pitavastatin', 'dulaglutide'];

/** The safety cards My health shows above its topics (Brad, 2027-01-01), and their ids in the bundle's text. */
export const SCREEN_ALERT_INPUTS = ['bp-crisis.ts', 'kidney-cards.ts', 'month-label.ts', 'record-alerts.ts', 'screening-bleeding.ts'];
export const SCREEN_ALERT_TEXT = ['"bp-crisis"', '"potassium-alert"', '"egfr-low"', '"screening-endometrial-bleeding"'];

/** Shared screen reads used by the iPhone in addition to the record plan itself. */
export const RECORD_SCREEN_INPUTS = [
  'health-layout.ts', 'plan-card-words.ts', 'screening-row.ts',
  'record-derived-rows.ts', 'record-display-units.ts', 'record-documents.ts',
  'potassium-medicines.ts', 'record-forms.ts', 'record-plan-rows.ts', 'record-pressure-history.ts',
  'record-rows.ts', 'record-screen.ts', 'record-screening-history.ts', 'record-tiles.ts',
  ...SCREEN_ALERT_INPUTS,
];
