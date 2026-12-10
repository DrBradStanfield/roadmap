// What the iPhone engine bundle (ios/engine/bundle.ts) may read from health-core (US-77 AC2): an exact
// allow-list. build-engine.mjs (every build and release) fails on a health-core input outside it or on an
// EXCLUDED part of the full plan; record-bundle-guard.test.ts checks the list is exact (a file the bundle no
// longer reads must leave it too), the text check and a control. Its first part is the record plan's own
// allow-list (health-core record-plan-bundle.test.ts ALLOWED, the same 58 files, so record-bundle-guard.test.ts
// checks the two agree); the rest is what the iPhone's other doors need, grouped by why.

const HEALTH_CORE = 'packages/health-core/src/';

/** The record plan's own files: record-plan-bundle.test.ts ALLOWED. */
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

/** What the iPhone's other doors add, by why. */
export const IPHONE_INPUTS = {
  /** The reference library: static pages (US-77). Its screening pages and shapes are the record plan's own inputs
   *  (the record screening cards take their sources and Dr Brad's view from them), so they are listed there. */
  library: [
    'library/care.ts', 'library/everyday.ts', 'library/heart.ts', 'library/index.ts',
    'library/metabolic.ts',
  ],
  /** Reminders, a kept exception (Brad 2026-12-10, "restore all"): main's schedule, both kinds, routine and
   *  follow-up, read by ios/engine/reminders.ts as on main's iPhone. */
  reminders: ['reminder-schedule.ts'],
  /** Chat with record access: the payload builder the chat door sends (not chat-context.ts, the server half), the saved conversations, and the chat's proposed edits with their escalation answer lists. */
  chat: [
    'chat-edit-refusals.ts', 'chat-edits-apply.ts', 'chat-edits.ts', 'chat-history.ts',
    'chat-payload.ts', 'chat-save.ts', 'chat-session.ts', 'escalation-options.ts',
  ],
  /** Cloud sync and the phone's record session: adapters, merge-on-write, erase. */
  cloud: [
    'adapter.ts', 'drive-rest-files.ts', 'drive-rest-record.ts', 'drive-rest.ts',
    'dropbox-rest.ts', 'erase-identity.ts', 'erase.ts', 'live-refresh.ts',
    'migrate.ts', 'record-host.ts', 'record-session-content.ts', 'record-session-erase.ts',
    'record-session-mirror.ts', 'record-session.ts', 'record-transfer.ts', 'refresh-pause.ts',
    'roadmap-doc.ts', 'save-state.ts', 'sync-manager.ts', 'transfer-deadline.ts',
    'write-refusal.ts',
  ],
  /** Uploads with full document extraction, and the document shelf; product-events.ts and its vocabularies type the upload's usage counts. */
  uploads: [
    'document-blocks.ts', 'document-path.ts', 'document-rows.ts', 'document-save.ts',
    'file-kinds.ts', 'import-review.ts', 'lab-extraction-contract.ts', 'lab-extraction-files.ts',
    'lab-extraction-parse.ts', 'lab-extraction.ts', 'mcp-oauth-events.ts', 'mcp-vocab.ts',
    'models.ts', 'product-events.ts', 'review-slots.ts', 'upload-answer.ts',
    'upload-candidates.ts', 'upload-choices.ts', 'upload-events.ts', 'upload-failure.ts',
    'upload-flow.ts', 'upload-known.ts', 'upload-plan.ts', 'upload-review.ts',
    'upload-rules.ts', 'upload-save.ts', 'upload-schema.ts', 'upload-screening.ts',
    'upload-text.ts', 'upload-usage.ts', 'upload-view.ts',
  ],
  /** The rows' reference ranges and targets (Brad 2026-12-10: "we still need the reference ranges"): the line each
   *  core row prints under its name, as the web's rows print it, the same whatever the value. Text only: the grade of
   *  a value (row-grade.ts) stays excluded. */
  rowTargets: ['reference-hints.ts', 'row-target.ts'],
  /** My health's rows, edits and forms: the record writes, the plain medicine form, profile and value edits, Apple Health and Health Records, units and typed numbers, the plain tiles, the plan layout, the US product overlay, reminder words. */
  myHealth: [
    'alcohol-question-words.ts', 'bp-advance.ts', 'cell-input.ts', 'cell-unit.ts', 'device-export.ts',
    'device-import.ts', 'health-records-fhir.ts', 'health-records-import.ts', 'history-change.ts',
    'input-form.ts', 'medication-annotations.ts', 'medication-change.ts', 'medication-fields.ts',
    'medication-options.ts', 'one-line.ts', 'phone-units.ts', 'plan-sections.ts', 'plan-series.ts',
    'profile-edits.ts', 'profile-fields.ts', 'record-edits-pressure.ts', 'record-medication-form.ts', 'record-medicine-rows.ts',
    'record-screening-form.ts', 'record-writes.ts', 'reminders.ts', 'screening-history.ts', 'screening-note.ts', 'screening-followup-info.ts', 'stat-tile-about.ts',
    'state-edits.ts', 'supplement-dose.ts', 'typed-number.ts', 'types.ts',
    'us-products.ts', 'vo2max-bands.ts', 'whtr-series.ts',
  ],
};

/** Every health-core file the iPhone bundle may read. */
export const ALLOWED_INPUTS = [...RECORD_PLAN_INPUTS, ...Object.values(IPHONE_INPUTS).flat()].sort();

/** The full plan's parts, a second line behind ALLOWED_INPUTS. screening-rules.ts and colonoscopy-schedule.ts are
 *  not here: types.ts and screening-inputs.ts import them, as data the engine never runs for a card. */
export const EXCLUDED_INPUTS = [
  'suggestions.ts', 'suggestions-lipids.ts', 'suggestions-metabolic.ts', 'suggestions-lifestyle.ts', 'suggestions-screening.ts',
  'medication-cascades.ts', 'medication-form.ts', 'row-grade.ts',
  'plan.ts', 'plan-from-inputs.ts', 'plan-basis.ts', 'plan-forms.ts', 'stat-tiles.ts', 'calculations.ts', 'calc-grades.ts',
  'chat-context.ts', 'metric-guides.ts', 'egfr-links.ts',
  'evidence.ts', 'evidence-flags.ts', 'evidence-medicines.ts', 'card-wording.ts',
  'medication-hints.ts',
];

/** Text only an excluded part writes: flag and medicine card ids, the grade and eGFR stage words, medicine lines. */
export const EXCLUDED_TEXT = [
  '"apob-high"', '"ldl-very-high"', '"non-hdl-high"', '"hba1c-diabetic"', '"bp-stage2"', '"lpa-elevated"',
  // "bp-crisis" is a kept exception: the crisis card (bp-crisis.ts, Brad 2026-12-10).
  '"weight-glp1"', '"med-statin"',
  'Mildly to Moderately Decreased', 'Moderately to Severely Decreased', '"Severely Decreased"', 'Kidney Failure', 'Low Normal',
  'Prediabetic', 'Above optimal', 'Obese (Class',
  'familial hypercholesterolemia', 'Levels like this carry a much higher heart risk.',
  // The full form's medicine intros and step-up hints (medication-hints.ts, Brad 2026-12-09).
  'Are you currently taking any', 'may be more effective', 'A higher dose may', 'what to discuss with your doctor next',
];

/** The excluded files among an esbuild metafile's inputs, by their health-core name. */
export function excludedReached(metafile) {
  return Object.keys(metafile.inputs)
    .filter((path) => path.startsWith(HEALTH_CORE))
    .map((path) => path.slice(HEALTH_CORE.length))
    .filter((path) => EXCLUDED_INPUTS.includes(path));
}

/** Health-core inputs of an esbuild metafile that ALLOWED_INPUTS does not list. */
export function unlistedInputs(metafile) {
  return healthCoreInputs(metafile).filter((path) => !ALLOWED_INPUTS.includes(path));
}

/** An esbuild metafile's health-core inputs, by their health-core name, sorted. */
export function healthCoreInputs(metafile) {
  return Object.keys(metafile.inputs).filter((path) => path.startsWith(HEALTH_CORE)).map((path) => path.slice(HEALTH_CORE.length)).sort();
}
