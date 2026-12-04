import * as Sentry from '@sentry/react-router';
import * as z from '../../packages/health-core/src/zod-classic';
// Deep relative import (not '@roadmap/health-core'): the Docker build runs
// `npm ci` before COPY, so the workspace symlink never exists in the image —
// same reason chat.server.ts / email.server.ts import health-core this way.
import { CHAT_PROFILE_CHOICES, CHAT_PROFILE_FIELDS, EVENT_REASONS, GUIDE_PLACEMENTS, isLabKeyWord, LPA_CHECK_ANSWERS, isLabUnitWord, MEASURES, LAB_UNIT_BLANK, MCP_IMPORT_FILE_BUCKETS, MCP_OAUTH_DETAILS, MEASUREMENT_REFUSAL_REASONS, MEASUREMENT_REFUSALS_WITH_METRIC, MCP_IMPORT_PHASES, MCP_IMPORT_ROUTES, ONBOARDING_STEPS, PRODUCT_EVENT_NAMES, REMOTE_CHANGE_BACKENDS, SERVER_ONLY_EVENT_NAMES, SIGNIN_PLACEMENTS, TOOL_DEVICES, UPLOAD_LABS_PLACEMENTS, UPLOAD_OUTCOME_KEYS, UPLOAD_OUTCOME_MAX, UPLOAD_REVIEW_FLAGS, UPLOAD_REVIEW_KEYS, type McpOAuthDetail, type McpOAuthReason, type ProductEventName, type UploadOutcomeKey, type UploadReviewKey } from '../../packages/health-core/src/product-events';
import { MCP_KNOWLEDGE_TOOL_NAMES, MCP_TOOL_NAMES, type McpRefusalReason } from '../../packages/health-core/src/mcp-vocab';
import { LPA_UNITS } from '../../packages/health-core/src/units';
import { REMINDER_PROVIDERS } from '../../packages/health-core/src/roadmap-file';
import { SAVE_RETRY_OUTCOMES, SAVE_RETRY_TRIGGERS } from '../../packages/health-core/src/save-retry-words';
import { COPIES_OUTCOMES, COPY_BUCKETS, IDENTITY_GRANTS, IDENTITY_GRANTS_BY_PROVIDER, IDENTITY_OUTCOMES, IDENTITY_PROVIDERS, TOKEN_REPLY_WORDS, type IdentityProvider } from '../../packages/health-core/src/cloud-identity';
import { US_PRODUCTS, type UsProduct } from '../../packages/health-core/src/us-products';
import { METRIC_TYPES } from '../../packages/health-core/src/validation';
import { LIMIT_TEST_WORDS } from '../../packages/health-core/src/lab-extraction';
import { MCP_CLIENT_LABELS } from './mcp-clients.server';
import { supabaseAdmin } from './supabase-client.server';

/** US-32: how a hosted tool call ended, on `mcp_tool_call`. */
const MCP_TOOL_OUTCOMES = ['ok', 'refused', 'error'] as const;

/** US-12 AC10: one upload run's counts. A whole number in range, never text. */
const uploadOutcomeCount = z.number().int().min(0).max(UPLOAD_OUTCOME_MAX).optional();
/** US-13 AC13: one import review's counts, its flags 0 or 1. */
const uploadReviewField = (k: UploadReviewKey) => ((UPLOAD_REVIEW_FLAGS as readonly string[]).includes(k) ? z.number().int().min(0).max(1).optional() : uploadOutcomeCount);

// Metadata is a closed allow-list: no free text, no health values, everything
// else rejected by .strict(). Enforced at recordProductEvent, the single door
// into the table, so a new caller inherits it. This list is the BROWSER's,
// applied at parseProductEvent; the server's is the same plus `reason` (see
// serverMetadataSchema), which SERVER_ONLY_EVENT_NAMES keeps out of a browser.
const metadataSchema = z
  .object({
    provider: z.enum(['google-drive', 'dropbox', 'github', 'webdav', 'local', 'typed']).optional(),
    count: z.number().int().min(0).max(1000).optional(),
    tool: z.enum([...MCP_TOOL_NAMES, ...MCP_KNOWLEDGE_TOOL_NAMES]).optional(),
    client: z.enum(MCP_CLIENT_LABELS).optional(),
    /** mcp_tool_call's words, save_retry's (US-09 AC30), or US-09 AC67's two counters': judged against the event in checkEventKeys. */
    outcome: z.enum([...new Set([...MCP_TOOL_OUTCOMES, ...SAVE_RETRY_OUTCOMES, ...IDENTITY_OUTCOMES, ...COPIES_OUTCOMES])]).optional(),
    /** US-09 AC67: how the page's cloud token was granted. Owned by `cloud_identity_read`. */
    grant: z.enum(IDENTITY_GRANTS).optional(),
    /** US-09 AC67: whether Dropbox's redirect token reply carried an account id. Owned by `cloud_identity_read`; Dropbox only (checkEventKeys). */
    tokenReply: z.enum(TOKEN_REPLY_WORDS).optional(),
    /** US-09 AC67: record copies Drive listed, owned and not, as buckets. Owned by `drive_record_copies`. */
    owned: z.enum(COPY_BUCKETS).optional(),
    notOwned: z.enum(COPY_BUCKETS).optional(),
    /** US-09 AC30: what started a retry of a failed cloud save. Owned by `save_retry`. */
    trigger: z.enum(SAVE_RETRY_TRIGGERS).optional(),
    route: z.enum(MCP_IMPORT_ROUTES).optional(),
    phase: z.enum(MCP_IMPORT_PHASES).optional(),
    files: z.enum(MCP_IMPORT_FILE_BUCKETS).optional(),
    /** US-37: this extract followed a read's folder nudge — the retirement query. */
    fromNudge: z.literal(true).optional(),
    /** US-38, US-62 AC1, US-73 AC14: which guide-link, sign-in or Upload labs surface was clicked, judged against its event in checkEventKeys. */
    placement: z.enum([...GUIDE_PLACEMENTS, ...SIGNIN_PLACEMENTS, ...UPLOAD_LABS_PLACEMENTS]).optional(),
    /** US-62 AC1: the device a tool tab opened on. Owned by `tool_opened`. */
    device: z.enum(TOOL_DEVICES).optional(),
    /** US-62 AC1: which onboarding question was answered, never the answer. Owned by `onboarding_step`. */
    step: z.enum(ONBOARDING_STEPS).optional(),
    /** US-34: the tier a remote change came in on — another tab, or a cloud. */
    backend: z.enum(REMOTE_CHANGE_BACKENDS).optional(),
    /**
     * US-21 phase 3: the catalogue key and the unit spelling a refused lab row
     * carried — the signal that says which spelling to add next. The words are
     * judged by health-core's own predicates, the same ones the producer uses,
     * so a unit that is really a number (the shape a health VALUE arrives in)
     * never reaches the column, and EVENT_KEY_OWNERS keeps both off every
     * other event.
     */
    key: z.string().refine(isLabKeyWord).optional(),
    unit: z.string().refine((u) => u === LAB_UNIT_BLANK || isLabUnitWord(u)).optional(),
    /** US-05 AC2: the Lp(a) unit the field showed before a change; `unit` is the one chosen. */
    from: z.enum(LPA_UNITS).optional(),
    /** US-05 AC3: the Lp(a) check's answer, a label only. */
    answer: z.enum(LPA_CHECK_ANSWERS).optional(),
    /** US-35 AC17: why a core value was refused, and for an invalid value only, its metric (checkEventKeys). Closed words. */
    metric: z.enum(METRIC_TYPES).optional(),
    refusal: z.enum(MEASUREMENT_REFUSAL_REASONS).optional(),
    /** US-16 AC2: which profile field the chat proposed, and what the user did. Closed words, never a value. */
    field: z.enum(CHAT_PROFILE_FIELDS).optional(),
    choice: z.enum(CHAT_PROFILE_CHOICES).optional(),
    /** US-66 AC13: what one open moved into the one blood-test table. Counts only, owned by `blood_tests_unified`. */
    moved: z.number().int().min(0).max(1000).optional(),
    folded: z.number().int().min(0).max(1000).optional(),
    keptApart: z.number().int().min(0).max(1000).optional(),
    /** US-61 AC8: which US product block was seen or clicked. Never the card it sat on. */
    product: z.enum(Object.keys(US_PRODUCTS) as [UsProduct, ...UsProduct[]]).optional(),
    /** US-07 AC11: which prompted measure was saved, waist or blood pressure. Never its value. */
    measure: z.enum(MEASURES).optional(),
    ...(Object.fromEntries(UPLOAD_OUTCOME_KEYS.map(k => [k, uploadOutcomeCount])) as Record<UploadOutcomeKey, typeof uploadOutcomeCount>),
    ...(Object.fromEntries(UPLOAD_REVIEW_KEYS.map(k => [k, uploadReviewField(k)])) as Record<UploadReviewKey, typeof uploadOutcomeCount>),
    /**
     * US-12 AC20 (Brad 2026-11-02, "yes"): the tests behind `valuesLimitUngraded`,
     * each once, sorted. A closed list of keys (LIMIT_TEST_WORDS), so never free
     * text, a value, a comparator, a unit or a date. The one exception to AC19's
     * "never a test's name", for this field only.
     */
    limitUngradedTests: z.array(z.enum(LIMIT_TEST_WORDS as [string, ...string[]])).min(1).max(LIMIT_TEST_WORDS.length)
      .refine((tests) => tests.every((t, i) => i === 0 || tests[i - 1] < t), 'each test once, sorted').optional(),
  })
  .strict();

/** US-36 AC9: the two halves of a two-phase write, on `mcp_tool_call`. */
const MCP_TOOL_STEPS = ['propose', 'confirm'] as const;
/** US-36 AC9 (H59): which kind of refused confirm, beside `reason: confirm` on `mcp_tool_call`. Fixed words, never the receipt. */
export const MCP_CONFIRM_REASONS = ['confirm-invalid', 'confirm-expired', 'confirm-early', 'confirm-approval', 'confirm-spent', 'confirm-unavailable'] as const;
export type McpConfirmReason = (typeof MCP_CONFIRM_REASONS)[number];

/**
 * US-32 AC29's refusal word, on the server list only: it can ride on
 * `mcp_tool_call`, which SERVER_ONLY_EVENT_NAMES already keeps out of the
 * browser, so parseProductEvent goes on rejecting it. The vocabulary's real
 * owner is `countToolCall` (`mcp.server.ts`), the single producer, which maps
 * an unrecognised word to `other` and keeps the row. This is the backstop
 * under it, not a second opinion.
 *
 * The word itself is parsed as a plain string and judged against its own
 * EVENT below, because the two vocabularies share this one key.
 */
const serverMetadataSchema = metadataSchema.extend({
  reason: z.string().optional(),
  /** US-32 AC48: which branch of an OAuth refusal fired, judged against its reason in checkEventKeys. */
  detail: z.string().optional(),
  /** US-32 AC38: a connection made through the reviewer sign-in. Server-only, owned by `mcp_connect`. */
  via: z.enum(['reviewer']).optional(),
  /** US-36 AC9: which half of a two-phase write a tool call was, on `mcp_tool_call`; the browser's onboarding steps too, so its rows survive this list (checkEventKeys). */
  step: z.enum([...ONBOARDING_STEPS, ...MCP_TOOL_STEPS]).optional(),
  confirmReason: z.enum(MCP_CONFIRM_REASONS).optional(),
  /** US-15 AC33: how many stated values run_roadmap refused. A count only. Server-only, owned by `chat_run_roadmap`. */
  rejected: z.number().int().min(0).max(1000).optional(),
  /** US-15 AC44: one purge run's question archive. Counts only. Server-only, owned by `chat_question_archived`. */
  eligible: z.number().int().min(0).max(100_000).optional(),
  kept: z.number().int().min(0).max(100_000).optional(),
  skipped: z.number().int().min(0).max(100_000).optional(),
});

/** The event a metadata key belongs to, where the key has no vocabulary of its
 *  own to be judged against (`reason` has EVENT_REASONS). Without this a
 *  `unit` could ride on any counter. */
const EVENT_KEY_OWNERS: Record<string, readonly string[]> = {
  key: ['lab_unit_refused'],
  unit: ['lab_unit_refused', 'lpa_unit_selected'],
  from: ['lpa_unit_selected'],
  answer: ['lpa_check_answered'],
  metric: ['measurement_refused'],
  refusal: ['measurement_refused'],
  via: ['mcp_connect'],
  confirmReason: ['mcp_tool_call'],
  detail: ['mcp_authorize_refused', 'mcp_connect_failed'],
  rejected: ['chat_run_roadmap'],
  eligible: ['chat_question_archived'],
  kept: ['chat_question_archived'],
  skipped: ['chat_question_archived'],
  moved: ['blood_tests_unified'],
  folded: ['blood_tests_unified'],
  keptApart: ['blood_tests_unified'],
  field: ['chat_profile_edit'],
  choice: ['chat_profile_edit'],
  product: ['us_product_shown', 'us_product_link_clicked'],
  device: ['tool_opened'],
  measure: ['measurement_added'],
  trigger: ['save_retry'],
  grant: ['cloud_identity_read'],
  tokenReply: ['cloud_identity_read'],
  owned: ['drive_record_copies'],
  notOwned: ['drive_record_copies'],
  ...Object.fromEntries(UPLOAD_OUTCOME_KEYS.map(k => [k, ['upload_outcome']])),
  limitUngradedTests: ['upload_outcome'],
  ...Object.fromEntries(UPLOAD_REVIEW_KEYS.map(k => [k, ['upload_review']])),
};

/** Keys whose words depend on the event that carries them: a sign-in
 *  placement on a guide row, or a connector step on an onboarding row, would
 *  split both counts. The key is owned by exactly the events listed. */
const EVENT_WORDS: Record<string, Partial<Record<string, readonly string[]>>> = {
  placement: { guide_opened: GUIDE_PLACEMENTS, signin_opened: SIGNIN_PLACEMENTS, upload_labs_opened: UPLOAD_LABS_PLACEMENTS },
  step: { mcp_tool_call: MCP_TOOL_STEPS, onboarding_step: ONBOARDING_STEPS },
  outcome: { mcp_tool_call: MCP_TOOL_OUTCOMES, save_retry: SAVE_RETRY_OUTCOMES, cloud_identity_read: IDENTITY_OUTCOMES, drive_record_copies: COPIES_OUTCOMES },
};

/** Events that mean nothing without their key: a tool tab with no device, or
 *  a step with no name, would be a row no breakdown can place (US-62 AC1). */
const EVENT_REQUIRED_KEY: Partial<Record<string, string | readonly string[]>> = {
  tool_opened: 'device',
  onboarding_step: 'step',
  signin_opened: 'placement',
  upload_labs_opened: 'placement', // US-73 AC14: which heading's button
  us_product_shown: 'product', // US-61 AC8: a row without its product counts nothing
  us_product_link_clicked: 'product',
  measurement_added: 'measure', // US-07 AC11
  save_retry: ['trigger', 'outcome'], // US-09 AC30: how it started and how it ended
  upload_review: 'saved', // US-13 AC13: a review that ended neither way counts nothing
  reminder_cancel_many: ['provider', 'count'], // US-17 AC19
  cloud_identity_read: ['provider', 'grant', 'outcome'], // US-09 AC67
  drive_record_copies: 'outcome',
};

/** Events whose metadata is ONLY their own keys: a shared key such as
 *  `provider` or `count` would make a counts-only row carry something else. */
const EVENT_ONLY_KEYS: Partial<Record<string, readonly string[]>> = {
  upload_outcome: [...UPLOAD_OUTCOME_KEYS, 'limitUngradedTests'],
  upload_review: UPLOAD_REVIEW_KEYS, // US-13 AC13: counts only
  lpa_unit_selected: ['unit', 'from'],
  lpa_check_answered: ['answer'],
  measurement_refused: ['metric', 'refusal'],
  chat_run_roadmap: ['count', 'rejected'],
  chat_question_archived: ['eligible', 'kept', 'skipped'],
  chat_profile_edit: ['field', 'choice'],
  cloud_connect_cancelled: ['provider'],
  reminder_cancel_many: ['provider', 'count'], // US-17 AC19: counts only, never a token or address
  blood_test_moved: [], // US-04 AC5: the name alone
  chat_panel_shown: [], // US-15 AC77: the name alone
  alcohol_question_answered: [], // US-60: the name alone, never the answer
  us_product_shown: ['product'], // US-61 AC8: the product alone, never the card
  us_product_link_clicked: ['product'],
  tool_opened: ['device'], // US-62 AC1
  onboarding_step: ['step'],
  onboarding_done: [],
  plan_ready_shown: [], // US-62 AC31: the names alone
  plan_ready_dismissed: [],
  signin_opened: ['placement'],
  guide_opened: ['placement'],
  upload_labs_opened: ['placement'], // US-73 AC14: the heading alone, never a value
  record_unreadable_kept: ['count'], // US-65 AC6: how many entries, nothing else
  blood_tests_unified: ['moved', 'folded', 'keptApart'], // US-66 AC13: counts only
  measurement_added: ['measure'], // US-07 AC11: the measure alone, never the value
  save_retry: ['trigger', 'outcome'], // US-09 AC30: how a retry started and ended, never a value
  waist_widget_viewed: [], // US-74: the names alone, never a value, grade or unit
  waist_widget_saved: [],
  bp_widget_viewed: [], // US-75: as US-74's
  bp_widget_saved: [],
  cloud_identity_read: ['provider', 'grant', 'outcome', 'tokenReply'], // US-09 AC67: closed words, never an id or a body
  drive_record_copies: ['owned', 'notOwned', 'outcome'],
};

/**
 * Metadata held against the EVENT that carries it — the pairing both schemas
 * check, because neither a `reason` nor a `unit` means anything on its own. A
 * tool-refusal word on an OAuth row would validate and then split every query
 * in two, and a `key` on any other counter would be a column nothing reads.
 * Only words this file already declares are ever named in an issue.
 */
function checkEventKeys(
  event: { eventName: string; metadata?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const metadata = event.metadata;
  for (const required of [EVENT_REQUIRED_KEY[event.eventName] ?? []].flat()) {
    if (metadata?.[required] === undefined) ctx.addIssue({ code: 'custom', path: ['metadata', required], message: 'this event needs its key' });
  }
  if (!metadata) return;
  for (const [key, owners] of Object.entries(EVENT_KEY_OWNERS)) {
    if (metadata[key] !== undefined && !owners.includes(event.eventName)) {
      ctx.addIssue({ code: 'custom', path: ['metadata', key], message: 'key is not one this event may carry' });
    }
  }
  for (const [key, byEvent] of Object.entries(EVENT_WORDS)) {
    if (metadata[key] !== undefined && !(byEvent[event.eventName] ?? []).includes(metadata[key] as string)) {
      ctx.addIssue({ code: 'custom', path: ['metadata', key], message: 'word is not one this event may carry' });
    }
  }
  const only = EVENT_ONLY_KEYS[event.eventName];
  for (const key of Object.keys(metadata)) {
    if (only && !only.includes(key)) {
      ctx.addIssue({ code: 'custom', path: ['metadata', key], message: 'key is not one this event may carry' });
    }
  }
  // A metric beside an out-of-range refusal would say this visitor's value is past a bound.
  if (metadata.metric !== undefined && !(MEASUREMENT_REFUSALS_WITH_METRIC as readonly unknown[]).includes(metadata.refusal)) {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'metric'], message: 'key is not one this event may carry' });
  }
  // US-17 AC19: more than one cancel posted, by a provider the reminders write.
  if (event.eventName === 'reminder_cancel_many') {
    if (!(typeof metadata.count === 'number' && metadata.count >= 2)) ctx.addIssue({ code: 'custom', path: ['metadata', 'count'], message: 'count is not one this event may carry' });
    if (!(REMINDER_PROVIDERS as readonly unknown[]).includes(metadata.provider)) ctx.addIssue({ code: 'custom', path: ['metadata', 'provider'], message: 'provider is not one this event may carry' });
  }
  // US-09 AC67: only a provider whose account id is read, with a grant that provider's page can hold.
  // The client alone knows a load completed a redirect, so the server holds tokenReply to Dropbox.
  if (event.eventName === 'cloud_identity_read') {
    const provider = (IDENTITY_PROVIDERS as readonly unknown[]).includes(metadata.provider) ? metadata.provider as IdentityProvider : null;
    if (!provider) ctx.addIssue({ code: 'custom', path: ['metadata', 'provider'], message: 'provider is not one this event may carry' });
    else if (!(IDENTITY_GRANTS_BY_PROVIDER[provider] as readonly unknown[]).includes(metadata.grant)) ctx.addIssue({ code: 'custom', path: ['metadata', 'grant'], message: 'grant is not one this provider may carry' });
    if (metadata.tokenReply !== undefined && provider !== 'dropbox') ctx.addIssue({ code: 'custom', path: ['metadata', 'tokenReply'], message: 'tokenReply is only Dropbox\'s' });
  }
  // US-09 AC67: the copy buckets come as a pair, always on `ok`, maybe on `incomplete` (the page seen), never on a failure.
  if (event.eventName === 'drive_record_copies') {
    const counted = [metadata.owned, metadata.notOwned].filter((b) => b !== undefined).length;
    const fits = metadata.outcome === 'ok' ? counted === 2 : metadata.outcome === 'incomplete' ? counted !== 1 : counted === 0;
    if (!fits) ctx.addIssue({ code: 'custom', path: ['metadata', 'owned'], message: 'counts are not ones this outcome may carry' });
  }
  // `unit` is any lab spelling on `lab_unit_refused`; here, only an Lp(a) unit.
  if (event.eventName === 'lpa_unit_selected' && metadata.unit !== undefined && !(LPA_UNITS as readonly unknown[]).includes(metadata.unit)) {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'unit'], message: 'unit is not one this event may carry' });
  }
  const reason = metadata.reason;
  // A detail is only its own reason's word: none without one, and no other reason's.
  const details: readonly unknown[] = typeof reason === 'string' && Object.hasOwn(MCP_OAUTH_DETAILS, reason)
    ? MCP_OAUTH_DETAILS[reason as keyof typeof MCP_OAUTH_DETAILS] : [];
  if (metadata.detail !== undefined && !details.includes(metadata.detail)) {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'detail'], message: 'detail is not one this reason may carry' });
  }
  // A confirm's kind rides only on a refused confirm (H59).
  if (metadata.confirmReason !== undefined && reason !== 'confirm') {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'confirmReason'], message: 'confirmReason is not one this reason may carry' });
  }
  if (reason === undefined) return;
  const allowed: readonly string[] = EVENT_REASONS[event.eventName as keyof typeof EVENT_REASONS] ?? [];
  if (!allowed.includes(reason as string)) {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'reason'], message: 'reason is not one this event may carry' });
  }
}

/** Event name and visitor alone: what `recordProductEvent` refuses a row on,
 *  and the base both metadata lists extend. */
const eventShellSchema = z.object({
  eventName: z.enum(PRODUCT_EVENT_NAMES),
  visitorId: z.guid(),
});

export const productEventSchema = eventShellSchema
  .extend({ metadata: metadataSchema.optional() })
  .superRefine(checkEventKeys);

/** The same event, with the server's slightly wider metadata list — one
 *  column, two vocabularies for `reason`. */
const serverEventSchema = eventShellSchema
  .extend({ metadata: serverMetadataSchema.optional() })
  .superRefine(checkEventKeys);

export type ProductEventInput = z.infer<typeof productEventSchema>;
/** The schema parses `reason` as a string; a PRODUCER may only write a word. */
type ServerEventMetadata = z.infer<typeof serverMetadataSchema> & { reason?: McpRefusalReason | McpOAuthReason; detail?: McpOAuthDetail };
type ServerProductEvent = { eventName: ProductEventName; visitorId: string; metadata?: ServerEventMetadata };

/**
 * Sentinel visitor for events the SERVER originates, where no browser visitor
 * exists: a plan-ready email send, a Resend bounce/complaint webhook, an email
 * link click (US-22). Deliberately NOT the recipient's address or any hash of
 * it — product_events stays anonymous counters, so these events answer "how
 * many bounced", never "who bounced".
 */
export const SERVER_VISITOR_ID = '00000000-0000-0000-0000-000000000000';

/** Fire-and-forget server-side counter. Never throws — callers are hot paths. */
export async function recordServerEvent(
  eventName: ServerProductEvent['eventName'],
  // A server producer's `step` is only a tool call's half; the onboarding words are the browser's (US-62 AC1).
  metadata?: Omit<ServerEventMetadata, 'step'> & { step?: (typeof MCP_TOOL_STEPS)[number] },
): Promise<void> {
  try {
    await recordProductEvent({ eventName, visitorId: SERVER_VISITOR_ID, metadata });
  } catch {
    /* counters must never break the operation they measure */
  }
}

const SERVER_ONLY = new Set<string>(SERVER_ONLY_EVENT_NAMES);

export function parseProductEvent(body: unknown): ProductEventInput | null {
  const parsed = productEventSchema.safeParse(body);
  if (!parsed.success) return null;
  // Server-originated counters can't arrive from a browser: a forged
  // reminder_sent / report_email_* (or the nil sentinel as visitorId) would
  // be indistinguishable from the real cron/webhook rows.
  if (SERVER_ONLY.has(parsed.data.eventName) || parsed.data.visitorId === SERVER_VISITOR_ID) return null;
  return parsed.data;
}

/**
 * Strips the keys that miss the allow-list and keeps the rest, so one bad word
 * costs its own key and not the row's whole identity. Nulling the object
 * wholesale would leave `mcp_tool_call` counting a total that no `GROUP BY`
 * can reach, and product-health reads exactly those breakdowns.
 */
function cleanMetadata(event: ServerProductEvent & { metadata: object }): { clean?: object; dropped: string[] } {
  const metadata = event.metadata as Record<string, unknown>;
  // The whole object, in one parse: nearly every row is already clean, and the
  // walk below exists only for the row that is not.
  if (serverEventSchema.safeParse(event).success) {
    return { clean: Object.keys(metadata).length ? metadata : undefined, dropped: [] };
  }
  const clean: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    // The EVENT, one key at a time: `reason` is judged against its own event.
    // A detail or a confirm's kind is judged beside its reason, so a valid pair survives an unrelated bad key.
    const probe = key === 'detail' || key === 'confirmReason' ? { reason: metadata.reason, [key]: value } : { [key]: value };
    if (serverEventSchema.safeParse({ ...event, metadata: probe }).success) clean[key] = value;
    else dropped.push(key);
  }
  return { clean: Object.keys(clean).length ? clean : undefined, dropped };
}

/**
 * The one door into the table, so the one place the shape is enforced. It sat
 * above this — in parseProductEvent for the browser, nowhere at all for the
 * server — and the second caller arrived without it. A bad event NAME or
 * visitor is a programming error and the row is refused; bad metadata KEYS are
 * stripped while the event still records, because the counter is the thing
 * being measured. The warning names the event and the dropped KEYS, never a
 * value, and only ever words this file already declares.
 */
export async function recordProductEvent(event: ServerProductEvent): Promise<boolean> {
  if (!supabaseAdmin) return false;
  const shell = eventShellSchema.safeParse(event);
  if (!shell.success) {
    Sentry.captureMessage('product_events: event refused', {
      level: 'warning',
      tags: { feature: 'product_events' },
      extra: { eventName: String(event.eventName).slice(0, 64) },
    });
    return false;
  }
  // `raw` is only an object worth walking when it IS one: a null or a string
  // slipped past the types would otherwise report an empty `dropped` list and
  // read as "nothing was wrong" in the one message meant to say otherwise.
  const raw = event.metadata;
  const { clean, dropped } = raw && typeof raw === 'object'
    ? cleanMetadata({ ...shell.data, metadata: raw })
    : { clean: undefined, dropped: raw == null ? [] : ['<not an object>'] };
  if (dropped.length) {
    Sentry.captureMessage('product_events: server metadata keys dropped', {
      level: 'warning',
      tags: { feature: 'product_events' },
      extra: { eventName: shell.data.eventName, keys: dropped.slice(0, 12) },  // names only; the values are what we refused
    });
  }
  const { error } = await supabaseAdmin.from('product_events').insert({
    event_name: shell.data.eventName,
    visitor_id: shell.data.visitorId,
    metadata: clean ?? null,
  });
  if (error) {
    console.error('Failed to record product event:', error.message);
    return false;
  }
  return true;
}

// Fire-and-forget mirror of the feedback email — the email to Brad remains the
// primary delivery; a DB error here must never block or fail the submission.
export async function recordFeedbackSubmission(
  email: string,
  message: string,
  customerId: string | null,
): Promise<boolean> {
  if (!supabaseAdmin) return false;
  const { error } = await supabaseAdmin.from('feedback_submissions').insert({
    email,
    message,
    customer_id: customerId,
  });
  if (error) {
    console.error('Failed to record feedback submission:', error.message);
    return false;
  }
  return true;
}
