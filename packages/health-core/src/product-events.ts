/**
 * Send only the event name, visitor UUID and metadata allowed by product-events.server.ts.
 * Never attach health values, free text or identifying data.
 */
export const PRODUCT_EVENT_NAMES = [
  'results_viewed',
  'medication_history_viewed',
  'upload_started',
  'upload_extract_failed',
  'upload_saved',
  // Only UPLOAD_OUTCOME_KEYS counts, never file names.
  // Once per upload run.
  'upload_outcome',
  // Only UPLOAD_REVIEW_KEYS counts.
  // Count when each import review ends.
  'upload_review',
  'cloud_connect_started',
  'cloud_connect_success',
  'cloud_connect_refused',
  // Google or Dropbox returns access_denied on Cancel or Deny. Provider only.
  'cloud_connect_cancelled',
  'correction_made',
  // Name only. Never send date, value or row count.
  'blood_test_moved',
  // Only the server knows a new row landed. Count every enrolment, including abuse.
  'reminder_optin',
  // Count on client disable.
  'reminder_optout',
  // Only the allowed provider and cancellation count.
  // Count one Turn off that posts multiple cancellations, even on failure.
  'reminder_cancel_many',
  // Provider and due-item count only.
  // Once per successful cron send.
  'reminder_sent',
  'chat_opened',
  // Inline panel visibility is separate from chat_opened. Name only.
  'chat_panel_shown',
  // Once per answer per tab session. Name only.
  'chat_thinking_opened',
  // Name only. Never include action, subscription or customer.
  // Only after store acceptance.
  'subscription_action_confirmed',
  // Send only backend. Local means another browser tab. Never send what changed.
  'remote_change_applied',
  'lab_rows_viewed', 'lab_row_added',
  // Only catalogue key and unit spelling, never the value.
  'lab_unit_refused',
  // Send a MEASUREMENT_REFUSAL_REASONS code. Never send a value or printed name.
  // Include a METRIC_TYPES id only where MEASUREMENT_REFUSALS_WITH_METRIC permits it.
  'measurement_refused',
  'report_email_sent',
  'report_email_bounced',
  'report_email_complained',
  'report_email_clicked',
  // No metadata.
  'reminder_email_clicked',
  // Missing plan after email arrival. Name only.
  // Recovery requires results_viewed or cloud_connect_success from the same visitor.
  'email_landing_empty',
  // Intent only. Another browser uses another visitor id. Name only.
  'email_landing_link_copied',
  // Names only. Never send the address or a health value.
  'pdf_email_submitted',
  'pdf_window_opened',
  // window.open returned null. Name only.
  'pdf_window_blocked',
  // Never include values, identifiers or connection keys.
  // Tool, assistant and outcome per call. Count each successful connection once.
  'mcp_tool_call',
  'mcp_connect',
  // Only approved terms. Never send a URL, client id, state or query value.
  'mcp_authorize_shown',
  'mcp_authorize_refused',
  'mcp_consent_posted',
  // Exits before code issuance.
  'mcp_connect_failed',
  // Never include file names or values.
  // Send route, phase and file count bucket. Extract may include fromNudge.
  'mcp_import',
  'guide_opened',
  // Send only LPA_UNITS labels in { unit, from }. Never send the field value.
  'lpa_unit_selected',
  // Send only { answer } from LPA_CHECK_ANSWERS after it takes effect. Never send a value.
  'lpa_check_answered',
  // Send only { field, choice } from CHAT_PROFILE_FIELDS and CHAT_PROFILE_CHOICES. Never include the field value.
  'chat_profile_edit',
  // Send only { eligible, kept, skipped } counts. Never send a question.
  'chat_question_archived',
  // Name only. Drinking status is health information.
  // Only the plan card's Dismiss dialog. Exclude About you.
  'alcohol_question_answered',
  // Send only { product }. Never identify the containing card because it can reveal health status.
  'us_product_shown',
  'us_product_link_clicked',
  // Use tool_opened with { device } as the denominator.
  'tool_opened',
  // Send only step names, never answers. Completion is name only.
  'onboarding_step',
  'onboarding_done',
  // Use only SIGNIN_PLACEMENTS.
  'signin_opened',
  // Name only. Never send plan contents.
  'plan_ready_shown', 'plan_ready_dismissed',
  // Send only { count } capped at 1000. Never send rows, field names or values.
  // Once per tab session.
  'record_unreadable_kept',
  // Cap moved, folded and keptApart at 1000 each. Never include test names or values.
  // Count only after opening and saving the unified table.
  'blood_tests_unified',
  // Only { measure } from MEASURES. Never a value or other metric.
  'measurement_added',
  'waist_widget_viewed', 'waist_widget_saved', 'bp_widget_viewed', 'bp_widget_saved', // Name only. Never send values, grades or units.
  // Allow only { trigger, outcome } from save-retry-words.ts.
  'save_retry',
  // Allow only { placement } from UPLOAD_LABS_PLACEMENTS.
  'upload_labs_opened',
  // Name only. Category, title or id could reveal health status.
  // Once per tab on My health. Exclude renders and closes.
  'suggestion_opened',
  // Name only. A row, product or count linked to a visitor could reveal supplement use.
  'supplement_ticked',
  // Account id readability and owned Drive copy counts use only cloud-identity.ts terms.
  // Never include an id, email, file id or body.
  'cloud_identity_read', 'drive_record_copies',
  'drive_reconnect_check',
] as const;

export const MEASURES = ['waist', 'blood_pressure'] as const;

export const CHAT_PROFILE_FIELDS = ['sex', 'heightCm'] as const;
export const CHAT_PROFILE_CHOICES = ['shown', 'saved', 'declined'] as const;

export const MEASUREMENT_REFUSAL_REASONS = ['unknown-metric', 'invalid-value', 'out-of-range'] as const;

/** Naming the metric for an out-of-range result reveals a breached clinical bound.
 * Unknown metric names are free text. */
export const MEASUREMENT_REFUSALS_WITH_METRIC: readonly (typeof MEASUREMENT_REFUSAL_REASONS)[number][] = ['invalid-value'];

/** Report unit for a correction, or 'keep' when neither matches or the value is unchanged. */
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

// No tab throttling. Visitor and IP limits still apply.
// Widgets count once per page view. Cloud identity checks use a daily key per provider.
export const PER_ACTION_EVENT_NAMES = ['upload_outcome', 'upload_review', 'save_retry', 'waist_widget_viewed', 'waist_widget_saved', 'bp_widget_viewed', 'bp_widget_saved', 'reminder_optout', 'reminder_cancel_many', 'cloud_identity_read', 'drive_record_copies', 'drive_reconnect_check'] as const satisfies readonly ProductEventName[];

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

// 'skipped': no file cached. 'incomplete': sign-in changed during check.
export const DRIVE_RECONNECT_OUTCOMES = ['ok', 'missing', 'failed', 'skipped', 'incomplete'] as const;
export type DriveReconnectOutcome = (typeof DRIVE_RECONNECT_OUTCOMES)[number];

import { MCP_REFUSAL_REASONS } from './mcp-vocab';
import { MCP_OAUTH_REASONS } from './mcp-oauth-events';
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
 * Fail closed on lab keys and units. Counters must never store results or flags.
 * Allow only known unit words. No list of flags covers every language.
 */
const LAB_KEY_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
const LAB_UNIT_PATTERN = /^[\p{L}0-9⁰¹²³⁴⁵⁶⁷⁸⁹⁻µ×°%^*/().·\- ]{1,24}$/u;
// Restrict exponents so "x10^47/L" cannot encode a value. Reject digits outside unit notation.
const POWER_OF_TEN = /10(?:[\^*eE][+-]?(?:12|[34569])(?!\d)|[\^*]?\((?:12|[34569])\)|⁻?(?:¹²|[³⁴⁵⁶⁹])(?![⁰¹²³⁴⁵⁶⁷⁸⁹]))/g;
const UNIT_CONSTRUCTIONS = new RegExp(`${POWER_OF_TEN.source}|\\/1\\.73(?: ?m[2²])?|mm[3³]|\\/100|\\/24 ?h`, 'g');
const MULTIPLIED_CONSTRUCTIONS = new RegExp(`[xX×]?(?:${UNIT_CONSTRUCTIONS.source})`, 'g');

/** Lower-case unit words only (matched after toLowerCase). Never allow flags or result words. */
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
  'creat', 'creatinine',
  'min', 'sec', 'seg', 's', 'h', 'hr', 'hrs', 'hour', 'hours', 'day', 'd',
  'mmhg', 'kpa', 'pa', 'm', 'cm', 'in', 'ft', 'lb', 'lbs',
]);

export function isLabUnitWord(value: unknown): value is string {
  if (typeof value !== 'string' || !LAB_UNIT_PATTERN.test(value)) return false;
  // A stray asterisk or standalone dash can be a result flag.
  // Reject isolated letters even when valid units. "mmol/L L" and "mmol/L-H" can carry flags.
  if ((value.match(POWER_OF_TEN) ?? []).length > 1 || /[0-9⁰¹²³⁴⁵⁶⁷⁸⁹*]/.test(value.replace(UNIT_CONSTRUCTIONS, ' '))) return false;
  // '#' cannot appear in input, so it safely marks a construction. Keep 'h' so "g/24hr" retains "hr".
  const words = value.replace(/(\p{L})\(s\)/gu, '$1s').replace(MULTIPLIED_CONSTRUCTIONS, (cut) => (cut.endsWith('h') ? '#h' : '#'));
  const runs = words.match(/\p{L}+/gu) ?? [];
  return runs.every((run) => UNIT_ATOMS.has(run.toLowerCase().replace(/μ/g, 'µ')))
    && !words.split(/[\s()]+/).some((token) => /^[-+]|[-+]$/.test(token))
    && !words.split(/[\s(),;:.\-+*!?·]+/).some((token) => /^\p{L}$/u.test(token))
    && (runs.length > 0 || /[%#]/.test(words));
}

/** Distinguishes a missing printed unit from a rejected spelling, which must be omitted. */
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
