// What the iPhone engine bundle (ios/engine/bundle.ts) may read from health-core (US-77 AC2): an exact
// allow-list. build-engine.mjs (every build and release) fails on a health-core input outside it or on an
// EXCLUDED part of the full plan; record-bundle-guard.test.ts checks the list is exact (a file the bundle no
// longer reads must leave it too), the text check and a control. All three lists build on the record plan's own
// (health-core record-plan-inputs.mjs, which record-plan-bundle.test.ts checks): its files first, then what the
// iPhone's other doors need, grouped by why.
import { EXCLUDED_TEXT as RECORD_EXCLUDED_TEXT, RECORD_PLAN_EXCLUDED, RECORD_PLAN_INPUTS, RECORD_SCREEN_INPUTS, SCREEN_ALERT_INPUTS, SCREEN_ALERT_TEXT } from '../../packages/health-core/src/record-plan-inputs.mjs';

const HEALTH_CORE = 'packages/health-core/src/';

/** What the iPhone's other doors add, by why. */
export const IPHONE_INPUTS = {
  /** The full guides use the screening notes and sources already in the record plan. */
  library: [
    'library/care.ts', 'library/catalogue.ts', 'library/everyday.ts', 'library/heart.ts', 'library/index.ts',
    'library/links.ts', 'library/metabolic.ts', 'library/pieces.ts', 'library/question-cards.ts', 'library/reading.ts',
    'library/screening-cancer.ts', 'library/screening-more.ts',
    'library/figures/apob.ts', 'library/figures/author.ts', 'library/figures/blood-pressure.ts', 'library/figures/cards.ts', 'library/figures/palette.ts',
    'library/figures/playback.ts',
    'library/figures/protein.ts', 'library/figures/fiber.ts', 'library/figures/cardio.ts', 'library/figures/strength.ts', 'library/figures/routes.ts',
    'library/figures/registry.ts', 'library/figures/sample.ts', 'library/figures/scene.ts', 'library/figures/soluble-fibre.ts',
    'library/figures/waist-height.ts',
    'library/figures/waist-measure.ts',
  ],
  /** Reminders: main's schedule less the follow-up and raised-PSA items (US-77 AC17), read by ios/engine/reminders.ts;
   *  record-reminders.ts holds the record's gate. psa-schedule.ts is the routine PSA date's. */
  reminders: ['psa-schedule.ts', 'record-reminders.ts', 'reminder-schedule.ts'],
  /** Onboarding's plan (US-54 AC14): the step rule the phone runs through onboardingPlanJson. */
  onboarding: ['onboarding-steps.ts'],
  /** Chat with record access: the payload builder the chat door sends (not chat-context.ts, the server half), the saved conversations, and the chat's proposed edits with their escalation answer lists. */
  chat: [
    'chat-edit-dose.ts', 'chat-edit-refusals.ts', 'chat-edits-apply.ts', 'chat-edits.ts', 'chat-history.ts',
    'chat-payload.ts', 'chat-save.ts', 'chat-session.ts', 'escalation-options.ts',
  ],
  /** The person's own apple-health.json (US-81): its rules and its erase, read by ios/engine/apple-health-days.ts. */
  appleHealth: ['apple-health-erase.ts', 'apple-health-file.ts'],
  /** Cloud sync and the phone's record session: adapters, merge-on-write, erase. */
  cloud: [
    'adapter.ts', 'cloud-leave.ts', 'drive-rest-files.ts', 'drive-rest-record.ts', 'drive-rest.ts',
    'dropbox-request.ts', 'dropbox-rest.ts', 'erase-held.ts', 'erase-identity.ts', 'erase-outcome.ts', 'erase.ts', 'live-refresh.ts',
    'migrate.ts', 'record-host.ts', 'record-session-content.ts', 'record-session-erase.ts',
    'record-session-mirror.ts', 'record-session.ts', 'record-transfer.ts', 'refresh-pause.ts',
    'roadmap-doc.ts', 'save-state.ts', 'sync-manager.ts', 'transfer-deadline.ts',
    'write-refusal.ts',
  ],
  /** The Dropbox Inbox (US-82), read by ios/engine/inbox.ts. */
  inbox: [
    'cloud-inbox.ts', 'dropbox-inbox.ts', 'inbox-controller.ts', 'inbox-read.ts', 'inbox-review.ts', 'inbox-session.ts', 'inbox-view.ts',
  ],
  /** Uploads with full document extraction, and the document shelf; product-events.ts and its vocabularies type the upload's usage counts. */
  uploads: [
    'conflict-text.ts', 'document-blocks.ts', 'document-path.ts', 'document-rows.ts', 'document-save.ts',
    'file-kinds.ts', 'import-review.ts', 'lab-extraction-contract.ts', 'lab-extraction-files.ts',
    'lab-extraction-parse.ts', 'lab-extraction.ts', 'mcp-oauth-events.ts', 'mcp-vocab.ts',
    'models.ts', 'product-events.ts', 'review-slots.ts', 'upload-answer.ts',
    'upload-candidates.ts', 'upload-choices.ts', 'upload-events.ts', 'upload-failure.ts',
    'upload-flow.ts', 'upload-known.ts', 'upload-list-page.ts', 'upload-plan.ts', 'upload-review.ts',
    'upload-rules.ts', 'upload-save.ts', 'upload-schema.ts', 'upload-screening.ts',
    'upload-text.ts', 'upload-usage.ts', 'upload-view.ts',
  ],
  /** My health's rows, edits and forms: the record writes, the plain medicine form, profile and value edits, Apple Health and Health Records, units and typed numbers, the plain tiles, the plan layout and the rows built from the plan, the US product overlay, reminder words. */
  myHealth: [
    'bulk-row-target.ts', 'lab-series.ts', 'pressure-box-wait.ts', 'pressure-halves.ts', 'printed-range.ts',
    'readable-rows.ts', 'record-edits-bulk.ts', 'record-edits-move.ts', 'record-edits.ts', 'record-remove.ts',
    'alcohol-question-words.ts', 'blood-test-search.ts', 'bp-advance.ts', 'cell-input.ts', 'cell-unit.ts', 'device-export.ts',
    'chart-state.ts', 'device-import.ts', 'health-records-fhir.ts', 'health-records-import.ts', 'history-change.ts',
    'chart-days.ts', 'health-records-medication-fhir.ts', 'health-records-medications.ts', 'health-records-summary.ts', 'medication-digest.ts',
    'medication-offers.ts', 'medication-recognition.ts', 'medication-review.ts',
    'input-form.ts', 'medication-annotations.ts', 'medication-change.ts', 'medication-fields.ts',
    'medication-options.ts', 'lpa-check.ts', 'move-test-view.ts', 'one-line.ts', 'phone-units.ts', 'plan-rows.ts', 'plan-sections.ts', 'plan-series.ts', 'plan-topics.ts',
    'profile-edits.ts', 'profile-fields.ts', 'record-edits-pressure.ts', 'record-medication-form.ts', 'record-medicine-rows.ts', 'record-medicine-sheet.ts',
    ...RECORD_SCREEN_INPUTS,
    'record-screening-form.ts', 'record-writes.ts', 'reminders.ts', 'screening-history.ts', 'screening-note.ts', 'screening-page.ts', 'screening-test-edits.ts', 'screening-test-sheet.ts', 'screening-followup-info.ts', 'stat-tile-about.ts',
    'state-edits.ts', 'stool-test.ts', 'supplement-dose.ts', 'supplement-list.ts', 'supplement-sheet.ts', 'typed-number.ts', 'typed-profile.ts', 'types.ts',
    'us-product-cards.ts', 'us-products.ts', 'vo2max-bands.ts', 'whtr-series.ts',
  ],
};

/** Every health-core file the iPhone bundle may read. */
export const ALLOWED_INPUTS = [...RECORD_PLAN_INPUTS, ...Object.values(IPHONE_INPUTS).flat()].sort();

/** The record plan's excluded parts the iPhone reads through its other doors: reminders, uploads, and
 *  the screen's two safety cards. */
export const PLAN_EXCLUDED_THE_IPHONE_ALLOWS = [...RECORD_PLAN_EXCLUDED.filter((path) => SCREEN_ALERT_INPUTS.includes(path)), 'psa-schedule.ts', 'reminder-schedule.ts', 'lab-extraction.ts', 'lab-extraction-contract.ts'];

/** The full plan's parts, a second line behind ALLOWED_INPUTS: the record plan's, less what the iPhone allows, plus
 *  files the record plan never reaches (reference-hints.ts: the core rows' cut-offs, US-77 AC7). screening-rules.ts and colonoscopy-schedule.ts are not here: types.ts and
 *  screening-inputs.ts import them, as data the engine never runs for a card. */
export const EXCLUDED_INPUTS = [
  ...RECORD_PLAN_EXCLUDED.filter((path) => !PLAN_EXCLUDED_THE_IPHONE_ALLOWS.includes(path)),
  // Keep medication-hints.ts on the list to catch its reintroduction into the bundle.
  'egfr-links.ts', 'medication-hints.ts', 'reference-hints.ts',
];

/** Text only an excluded part writes: the record plan's shared text (card ids, grade and eGFR stage words), plus
 *  phrases kept as guards against reintroducing guided medicine hints. */
export const EXCLUDED_TEXT = [
  ...RECORD_EXCLUDED_TEXT.filter((text) => !SCREEN_ALERT_TEXT.includes(text)),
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
