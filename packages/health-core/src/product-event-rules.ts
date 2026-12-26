/** US-62 AC1, lead S-9: the metadata keys and closed words each product event may carry, held once
 *  for both server parsers (app/lib/product-events.server.ts). Never an id, free text or a health value. */
import {
  DRIVE_RECONNECT_OUTCOMES, EVENT_REASONS, GUIDE_PLACEMENTS, ONBOARDING_STEPS, SIGNIN_PLACEMENTS,
  UPLOAD_LABS_PLACEMENTS, UPLOAD_OUTCOME_KEYS, UPLOAD_REVIEW_KEYS, type ProductEventName,
} from './product-events';
import { COPIES_OUTCOMES, IDENTITY_OUTCOMES } from './cloud-identity';
import { SAVE_RETRY_OUTCOMES } from './save-retry-words';

export const MCP_TOOL_STEPS = ['propose', 'confirm'] as const;
export const MCP_TOOL_OUTCOMES = ['ok', 'refused', 'error'] as const;

// Older counters accept these common fields. Each newer counter lists all its fields.
const shared = ['provider', 'count', 'tool', 'client', 'route', 'phase', 'files', 'fromNudge', 'backend'];
interface Rule {
  shared?: true;
  required?: readonly string[];
  optional?: readonly string[];
  words?: Record<string, readonly string[]>;
}
const nameOnly = {};
const product = { required: ['product'] };
const oauth = (reason: readonly string[]): Rule => ({ shared: true, optional: ['reason', 'detail'], words: { reason } });
const rules: Partial<Record<ProductEventName, Rule>> = {
  lab_unit_refused: { shared: true, optional: ['key', 'unit'] },
  mcp_connect: { shared: true, optional: ['via'] },
  mcp_authorize_refused: oauth(EVENT_REASONS.mcp_authorize_refused),
  mcp_connect_failed: oauth(EVENT_REASONS.mcp_connect_failed),
  mcp_tool_call: {
    shared: true, optional: ['reason', 'confirmReason', 'step', 'outcome'],
    words: { reason: EVENT_REASONS.mcp_tool_call, step: MCP_TOOL_STEPS, outcome: MCP_TOOL_OUTCOMES },
  },
  inbox_enabled: nameOnly,
  inbox_read: { required: ['count'] },
  inbox_saved: { required: ['count'], optional: ['screeningsOffered', 'screeningsSaved'] },
  upload_saved: { shared: true, optional: ['screeningsSaved'] },
  upload_outcome: { optional: [...UPLOAD_OUTCOME_KEYS, 'limitUngradedTests'] },
  upload_review: { required: ['saved'], optional: UPLOAD_REVIEW_KEYS.filter(key => key !== 'saved') },
  lpa_unit_selected: { optional: ['unit', 'from'] },
  lpa_check_answered: { optional: ['answer'] },
  measurement_refused: { optional: ['metric', 'refusal'] },
  chat_question_archived: { optional: ['eligible', 'kept', 'skipped'] },
  chat_profile_edit: { optional: ['field', 'choice'] },
  cloud_connect_cancelled: { optional: ['provider'] },
  reminder_cancel_many: { required: ['provider', 'count'] },
  blood_test_moved: nameOnly,
  value_removed: nameOnly,
  chat_panel_shown: nameOnly,
  pdf_email_submitted: nameOnly,
  pdf_window_opened: nameOnly,
  alcohol_question_answered: nameOnly,
  us_product_shown: product,
  us_product_link_clicked: product,
  tool_opened: { required: ['device'] },
  onboarding_step: { required: ['step'], words: { step: ONBOARDING_STEPS } },
  onboarding_done: nameOnly,
  apple_health_history_opened: nameOnly,
  plan_ready_shown: nameOnly,
  plan_ready_dismissed: nameOnly,
  signin_opened: { required: ['placement'], words: { placement: SIGNIN_PLACEMENTS } },
  guide_opened: { optional: ['placement'], words: { placement: GUIDE_PLACEMENTS } },
  upload_labs_opened: { required: ['placement'], words: { placement: UPLOAD_LABS_PLACEMENTS } },
  suggestion_opened: nameOnly,
  supplement_ticked: nameOnly,
  record_unreadable_kept: { optional: ['count'] },
  blood_tests_unified: { optional: ['moved', 'folded', 'keptApart'] },
  measurement_added: { required: ['measure'] },
  save_retry: { required: ['trigger', 'outcome'], words: { outcome: SAVE_RETRY_OUTCOMES } },
  waist_widget_viewed: nameOnly,
  waist_widget_saved: nameOnly,
  bp_widget_viewed: nameOnly,
  bp_widget_saved: nameOnly,
  cloud_identity_read: { required: ['provider', 'grant', 'outcome'], optional: ['tokenReply'], words: { outcome: IDENTITY_OUTCOMES } },
  drive_record_copies: { required: ['outcome'], optional: ['owned', 'notOwned'], words: { outcome: COPIES_OUTCOMES } },
  drive_reconnect_check: { required: ['outcome'], words: { outcome: DRIVE_RECONNECT_OUTCOMES } },
};

/** Both event parsers check the same keys after parsing the values. */
export function checkMetadata(name: ProductEventName, metadata: Record<string, unknown> | undefined, reject: (key: string, message: string) => void): void {
  const rule: Rule = rules[name] ?? { shared: true };
  for (const key of rule.required ?? []) {
    if (metadata?.[key] === undefined) reject(key, 'this event needs its key');
  }
  for (const [key, value] of Object.entries(metadata ?? {})) {
    // The older counters ignore unset optional fields from server callers.
    if (rule.shared && (value === undefined || shared.includes(key))) continue;
    if (!rule.required?.includes(key) && !rule.optional?.includes(key)) reject(key, 'key is not one this event may carry');
    else if (value !== undefined && rule.words?.[key] && !rule.words[key].includes(value as string)) {
      reject(key, 'word is not one this event may carry');
    }
  }
}
