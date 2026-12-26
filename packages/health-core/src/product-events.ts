/**
 * Shared by trackProductEvent and the api.events Zod enum. Send only the event
 * name, visitor UUID and metadata allowed by product-events.server.ts.
 * Never attach health values, free text or identifying data.
 */
export const PRODUCT_EVENT_NAMES = [
  'results_viewed',
  'medication_history_viewed',
  'inbox_enabled', 'inbox_read', 'inbox_saved',
  'upload_started',
  'upload_extract_failed',
  'upload_saved',
  // Once per upload run. Only UPLOAD_OUTCOME_KEYS counts, never file names (US-12 AC10).
  'upload_outcome',
  // Only UPLOAD_REVIEW_KEYS counts when each import review ends (US-13 AC13).
  'upload_review',
  'cloud_connect_started',
  'cloud_connect_success',
  'cloud_connect_refused',
  // Google or Dropbox access_denied on Cancel or Deny. Provider only (US-09 AC22).
  'cloud_connect_cancelled',
  'correction_made',
  // Moving a saved test to its draw day sends no date, value or row count. Name only (US-04 AC5).
  'blood_test_moved',
  'value_removed',
  // Only the server knows a new row landed. Count every enrolment, including abuse.
  // Count opt-outs on client disable. Sustained opt-outs above about 30% of opt-ins
  // indicate a problem with default-on reminders (US-17).
  'reminder_optin',
  'reminder_optout',
  // Count Turn off if it posted multiple token cancellations, even on failure.
  // Only the allowed provider and cancellation count (US-17 AC19).
  'reminder_cancel_many',
  // Once per successful cron send. Provider and due-item count only.
  'reminder_sent',
  'chat_opened',
  // Count inline panel visibility separately to preserve the pop-up trend for chat_opened.
  // Name only (US-15 AC77).
  'chat_panel_shown',
  // Opening "Show how I approached this" fires once per answer. The client keeps one
  // per tab session. Name only (US-15 AC17).
  'chat_thinking_opened',
  // Count signed-in chat confirmations only after store acceptance, via the server confirm route.
  // Name only. Never include action, subscription or customer (US-59).
  'subscription_action_confirmed',
  // Count changes applied from another tab, device or connector. Send only backend
  // (local for another browser tab or cloud). Never send what changed (US-34).
  'remote_change_applied',
  // Count manual additions separately from views (US-21).
  'lab_rows_viewed', 'lab_row_added',
  // A rejected unit prevents the write. Only catalogue key and unit spelling,
  // never the value. Spellings inform the catalogue (US-21).
  'lab_unit_refused',
  // Refused core blood test row is skipped at upload save (not written). Send a
  // MEASUREMENT_REFUSAL_REASONS code and METRIC_TYPES id only where
  // MEASUREMENT_REFUSALS_WITH_METRIC permits it. Never send a value or printed name (US-35 AC17).
  'measurement_refused',
  // Plan-ready email events (US-22).
  'report_email_sent',
  'report_email_bounced',
  'report_email_complained',
  'report_email_clicked',
  // The same redirect counts reminder clicks separately. No metadata (US-23 AC10).
  'reminder_email_clicked',
  // Guest saw the missing-plan notice after email arrival. Name only. Recovery requires
  // results_viewed or cloud_connect_success from the same visitor (US-22 AC13).
  'email_landing_empty',
  // Copy link on that notice measures intent only. Recovery in a different browser
  // uses another visitor id. Name only (US-22 AC14).
  'email_landing_link_copied',
  // Count email acceptance and print window opening. Names only. Never send the address
  // or a health value (US-79).
  'pdf_email_submitted',
  'pdf_window_opened',
  // window.open returned null. Name only (US-18 AC6).
  'pdf_window_blocked',
  // Count tool, assistant and outcome per call and each completed connection once.
  // Never include values, identifiers or connection keys (US-32).
  'mcp_tool_call',
  'mcp_connect',
  // mcp_connect counts only successes. Track consent display, authorize GET refusal,
  // consent submission and later exits before code issuance separately. Only approved
  // terms. Never send a URL, client id, state or query value (US-32 AC34).
  'mcp_authorize_shown',
  'mcp_authorize_refused',
  'mcp_consent_posted',
  'mcp_connect_failed',
  // Send import route, phase and file count bucket. Extract may include fromNudge.
  // Never include file names or values (US-35, US-36, US-37).
  'mcp_import',
  // Open-source hub link placement (US-38).
  'guide_opened',
  // Send only LPA_UNITS labels in { unit, from }. Never send the field value (US-05 AC2).
  'lpa_unit_selected',
  // Send only { answer } from LPA_CHECK_ANSWERS after it takes effect. Never send a value (US-05 AC3).
  'lpa_check_answered',
  // For proposed chat edits send only { field, choice } from CHAT_PROFILE_FIELDS
  // and CHAT_PROFILE_CHOICES. Never include the field value (US-16 AC2).
  'chat_profile_edit',
  // Per daily purge, send only { eligible, kept, skipped } counts. Never send a question (US-15 AC44).
  'chat_question_archived',
  // Count answers in the plan card's Dismiss dialog only. Exclude About you.
  // Name only. Drinking status is health information (US-60).
  'alcohol_question_answered',
  // Count scroll into view and link clicks. Send only { product }. Never identify
  // the containing card because it can reveal health status (US-61 AC8).
  'us_product_shown',
  'us_product_link_clicked',
  // Use tool_opened with { device } as the denominator. Send only step names, never
  // answers. Completion is name only. Sign-in uses SIGNIN_PLACEMENTS (US-62 AC1).
  'tool_opened',
  'onboarding_step',
  'onboarding_done',
  'signin_opened',
  'apple_health_history_opened',
  // Count the post-onboarding card and Got it press by name alone. Never send plan contents (US-62 AC31).
  'plan_ready_shown', 'plan_ready_dismissed',
  // Once per tab session when the page reports unreadable entries kept unchanged.
  // Send only { count } capped at 1000. Never send rows, field names or values (US-65 AC6).
  'record_unreadable_kept',
  // Count only after opening and saving the unified table. Cap moved, folded and keptApart
  // at 1000 each. Never include test names or values (US-66 AC13).
  'blood_tests_unified',
  // Only { measure } from MEASURES for saved plan prompts. Never a value or other metric (US-07 AC11).
  'measurement_added',
  'waist_widget_viewed', 'waist_widget_saved', 'bp_widget_viewed', 'bp_widget_saved', // Count mounts and saves by name only. Never send values, grades or units (US-74, US-75).
  'save_retry', // Cloud retries allow only { trigger, outcome } from save-retry-words.ts (US-09 AC30).
  'upload_labs_opened', // Heading button presses allow only { placement } from UPLOAD_LABS_PLACEMENTS (US-73 AC14).
  // Count suggestion opens once per tab on My health. Exclude renders and closes.
  // Name only. Category, title or id could reveal health status (US-73 AC18).
  'suggestion_opened',
  // Name only. A row, product or count linked to a visitor could reveal supplement use (US-80 AC17).
  'supplement_ticked',
  // Account id readability and owned Drive copy counts use only cloud-identity.ts terms.
  // Never include an id, email, file id or body (US-09 AC67).
  'cloud_identity_read', 'drive_record_copies',
  'drive_reconnect_check',
] as const;

export const MEASURES = ['waist', 'blood_pressure'] as const;

export const CHAT_PROFILE_FIELDS = ['sex', 'heightCm'] as const;
export const CHAT_PROFILE_CHOICES = ['shown', 'saved', 'declined'] as const;

/** MeasurementRefusal.reason derives from this list to keep bulk edits and analytics aligned. */
export const MEASUREMENT_REFUSAL_REASONS = ['unknown-metric', 'invalid-value', 'out-of-range'] as const;

/** Naming the metric for an out-of-range result reveals a breached clinical bound.
 * Unknown metric names are free text. */
export const MEASUREMENT_REFUSALS_WITH_METRIC: readonly (typeof MEASUREMENT_REFUSAL_REASONS)[number][] = ['invalid-value'];

/** Send the report unit for a correction. Use keep if neither number matches
 * or the correction would save the existing value. */
export const LPA_CHECK_ANSWERS = ['mg/dL', 'nmol/L', 'mg/L', 'keep'] as const;
export type ProductEventName = (typeof PRODUCT_EVENT_NAMES)[number];

/** Use the nil UUID (SERVER_VISITOR_ID in product-events.server.ts). Reject client
 * submissions because they would be indistinguishable from genuine server counts. */
export const SERVER_ONLY_EVENT_NAMES = [
  'reminder_optin',
  'reminder_sent',
  'report_email_sent',
  'report_email_bounced',
  'report_email_complained',
  'report_email_clicked',
  'reminder_email_clicked',
  'mcp_tool_call',
  'mcp_connect',
  'mcp_authorize_shown',
  'mcp_authorize_refused',
  'mcp_consent_posted',
  'mcp_connect_failed',
  'mcp_import',
  'subscription_action_confirmed',
  'chat_question_archived',
] as const satisfies readonly ProductEventName[];

/** Count each action without tab throttling. Visitor and IP limits still apply.
 * Widgets enforce once per page view, cancellations count once per Turn off,
 * and cloud identity checks use a daily key per provider. */
export const PER_ACTION_EVENT_NAMES = ['value_removed', 'inbox_enabled', 'inbox_read', 'inbox_saved', 'apple_health_history_opened', 'upload_outcome', 'upload_review', 'save_retry', 'waist_widget_viewed', 'waist_widget_saved', 'bp_widget_viewed', 'bp_widget_saved', 'reminder_optout', 'reminder_cancel_many', 'cloud_identity_read', 'drive_record_copies', 'drive_reconnect_check'] as const satisfies readonly ProductEventName[];

export const MCP_IMPORT_ROUTES = ['dropbox', 'drive_refused', 'assistant'] as const;
/** footer is the mobile column footer. plan_footer belongs to the plan. */
export const GUIDE_PLACEMENTS = ['header', 'footer', 'plan_footer'] as const;
/** Mixing guide and sign-in placements would split both counts. */
export const SIGNIN_PLACEMENTS = ['top_bar', 'plan_panel'] as const;
export const TOOL_DEVICES = ['phone', 'desktop'] as const;
export const ONBOARDING_STEPS = ['measurements', 'sex', 'birth'] as const;
export { UPLOAD_LABS_PLACEMENTS, UPLOAD_OUTCOME_KEYS, UPLOAD_OUTCOME_MAX, UPLOAD_REVIEW_KEYS, UPLOAD_REVIEW_FLAGS, type UploadOutcomeKey, type UploadReviewKey } from './upload-events';
export const REMOTE_CHANGE_BACKENDS = ['local', 'cloud'] as const;
/** A nudge reports folder files missing from the record. */
export const MCP_IMPORT_PHASES = ['extract', 'commit', 'nudge'] as const;
export const MCP_IMPORT_FILE_BUCKETS = ['0', '1', '2-5', '6-20'] as const;
export type McpImportRoute = (typeof MCP_IMPORT_ROUTES)[number];
export type McpImportFileBucket = (typeof MCP_IMPORT_FILE_BUCKETS)[number];

// Skip when no file is cached. A sign-in change leaves the check incomplete (US-09 AC78).
export const DRIVE_RECONNECT_OUTCOMES = ['ok', 'missing', 'failed', 'skipped', 'incomplete'] as const;
export type DriveReconnectOutcome = (typeof DRIVE_RECONNECT_OUTCOMES)[number];

import { MCP_REFUSAL_REASONS } from './mcp-vocab';
import { MCP_OAUTH_REASONS } from './mcp-oauth-events';
// mcp-feedback.ts and mcp-tool-contract.ts import the refusal type here.
export { type McpRefusalReason } from './mcp-vocab';
export { MCP_OAUTH_REASONS, MCP_OAUTH_DETAILS, type McpOAuthReason, type McpOAuthDetail } from './mcp-oauth-events';

/** Tool and OAuth events share a reason column. Enforce the pairing at write time
 * to avoid splitting queries. Unlisted events must never carry a reason. */
export const EVENT_REASONS = {
  mcp_tool_call: MCP_REFUSAL_REASONS,
  mcp_authorize_refused: MCP_OAUTH_REASONS,
  mcp_connect_failed: MCP_OAUTH_REASONS,
} as const satisfies Partial<Record<ProductEventName, readonly string[]>>;

/**
 * Fail closed on both catalogue key and unit at write time (US-21 AC11).
 * A counter must never store a result. Even "Reactive" or "mmol/L H" reveals one.
 * Allow only known unit words because no list of flags covers every language.
 * Reject isolated letters even when valid atoms. "mmol/L L" and "mmol/L-H"
 * can carry flags. "U/L" and "g/dL" each form a single token.
 *
 * Digits belong only in unit notation such as 10^9, /1.73 m², mm³, /100 WBC
 * and /24h. Reject other numbers, including superscript results, fractions and
 * full-width digits. Restrict exponents so "x10^47/L" cannot encode a value.
 * A stray asterisk or standalone dash can be a result flag.
 */
const LAB_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
const LAB_UNIT_PATTERN = /^[\p{L}0-9⁰¹²³⁴⁵⁶⁷⁸⁹⁻µ×°%^*/().·\- ]{1,24}$/u;
const POWER_OF_TEN = /10(?:[\^*eE][+-]?(?:12|[34569])(?!\d)|[\^*]?\((?:12|[34569])\)|⁻?(?:¹²|[³⁴⁵⁶⁹])(?![⁰¹²³⁴⁵⁶⁷⁸⁹]))/g;
const UNIT_CONSTRUCTIONS = new RegExp(`${POWER_OF_TEN.source}|\\/1\\.73(?: ?m[2²])?|mm[3³]|\\/100|\\/24 ?h`, 'g');
/** Consume the multiplier in x10^9 so x is never checked as a unit word. */
const MULTIPLIED_CONSTRUCTIONS = new RegExp(`[xX×]?(?:${UNIT_CONSTRUCTIONS.source})`, 'g');

/** Lower-case words only (matched after toLowerCase). Keep catalogue and UNIT_DEFS
 * spellings plus lab terms in English, Polish, German, Spanish, Portuguese and French.
 * Never allow flags or result words. */
const UNIT_ATOMS = new Set([
  'mol', 'mmol', 'µmol', 'umol', 'nmol', 'pmol', 'fmol',
  'g', 'gm', 'kg', 'mg', 'µg', 'ug', 'mcg', 'ng', 'pg', 'fg',
  'l', 'dl', 'ml', 'µl', 'ul', 'mcl', 'fl', 'nl',
  'eq', 'meq', 'kat', 'ukat', 'µkat', 'nkat', 'osm', 'mosm', 'osmol', 'mosmol',
  'u', 'iu', 'miu', 'µiu', 'uiu', 'microiu', 'mciu', 'kiu', 'ku', 'mu', 'µu', 'uu', 'ui', 'mui', 'µui', 'au', 'unit', 'units',
  'cells', 'cell', 'cel', 'células', 'celulas', 'cellules', 'komórek', 'komorek', 'zellen', 'leu', 'wbc', 'rbc', 'lymphs',
  'tys', 'mln', 'mio', 'tsd', 'thou', 'thousand', 'million', 'mil', 'k', 'giga', 'tera', 't', 'gpt', 'tpt',
  'cumm', 'cmm', 'cu', 'c', 'mm', 'hpf', 'lpf', 'feu', 'ddu',
  'ratio', 'index', 'fraction', 'titre', 'titer',
  // Ratio denominator in "mg/g creat" (US-21 AC17).
  'creat', 'creatinine',
  'min', 'sec', 'seg', 's', 'h', 'hr', 'hrs', 'hour', 'hours', 'day', 'd',
  'mmhg', 'kpa', 'pa', 'm', 'cm', 'in', 'ft', 'lb', 'lbs',
]);

export function isLabUnitWord(value: unknown): value is string {
  if (typeof value !== 'string' || !LAB_UNIT_PATTERN.test(value)) return false;
  // Repeated powers such as "10(4)10(5)" form no unit.
  if ((value.match(POWER_OF_TEN) ?? []).length > 1 || /[0-9⁰¹²³⁴⁵⁶⁷⁸⁹*]/.test(value.replace(UNIT_CONSTRUCTIONS, ' '))) return false;
  // Input excludes #, so it safely marks a construction. Keep h so "g/24hr"
  // retains hr as a unit word. Treat "Unit(s)" as "Units".
  const words = value.replace(/(\p{L})\(s\)/gu, '$1s').replace(MULTIPLIED_CONSTRUCTIONS, (cut) => (cut.endsWith('h') ? '#h' : '#'));
  const runs = words.match(/\p{L}+/gu) ?? [];
  return runs.every((run) => UNIT_ATOMS.has(run.toLowerCase().replace(/μ/g, 'µ')))
    && !words.split(/[\s()]+/).some((token) => /^[-+]|[-+]$/.test(token))
    && !words.split(/[\s(),;:.\-+*!?·]+/).some((token) => /^\p{L}$/u.test(token))
    && (runs.length > 0 || /[%#]/.test(words));
}

/** Distinguish a missing printed unit from a rejected spelling, which must be omitted (US-21 AC22). */
export const LAB_UNIT_BLANK = '(blank)';

export function labUnitForEvent(unit: unknown): string | undefined {
  if (unit == null || (typeof unit === 'string' && !unit.trim())) return LAB_UNIT_BLANK;
  return isLabUnitWord(unit) ? unit : undefined;
}

export function isLabKeyWord(value: unknown): value is string {
  return typeof value === 'string' && LAB_KEY_PATTERN.test(value);
}

/** Coarse buckets protect visitor anonymity. */
export function importFilesBucket(files: number): McpImportFileBucket {
  if (files <= 0) return '0';
  if (files === 1) return '1';
  return files <= 5 ? '2-5' : '6-20';
}
