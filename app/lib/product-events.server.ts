import * as Sentry from '@sentry/react-router';
import * as z from '../../packages/health-core/src/zod-classic';
// Relative imports required: Docker runs npm ci before COPY, so workspace symlinks do not exist in the image.
import { CHAT_PROFILE_CHOICES, CHAT_PROFILE_FIELDS, DRIVE_RECONNECT_OUTCOMES, GUIDE_PLACEMENTS, isLabKeyWord, LPA_CHECK_ANSWERS, isLabUnitWord, MEASURES, LAB_UNIT_BLANK, MCP_IMPORT_FILE_BUCKETS, MCP_OAUTH_DETAILS, MEASUREMENT_REFUSAL_REASONS, MEASUREMENT_REFUSALS_WITH_METRIC, MCP_IMPORT_PHASES, MCP_IMPORT_ROUTES, ONBOARDING_STEPS, PRODUCT_EVENT_NAMES, REMOTE_CHANGE_BACKENDS, SERVER_ONLY_EVENT_NAMES, SIGNIN_PLACEMENTS, TOOL_DEVICES, UPLOAD_LABS_PLACEMENTS, UPLOAD_OUTCOME_KEYS, UPLOAD_OUTCOME_MAX, UPLOAD_REVIEW_FLAGS, UPLOAD_REVIEW_KEYS, type McpOAuthDetail, type McpOAuthReason, type ProductEventName, type UploadOutcomeKey, type UploadReviewKey } from '../../packages/health-core/src/product-events';
import { checkMetadata, MCP_TOOL_OUTCOMES, MCP_TOOL_STEPS } from '../../packages/health-core/src/product-event-rules';
import { MCP_KNOWLEDGE_TOOL_NAMES, MCP_TOOL_NAMES, type McpRefusalReason } from '../../packages/health-core/src/mcp-vocab';
import { LPA_UNITS } from '../../packages/health-core/src/units';
import { REMINDER_PROVIDERS } from '../../packages/health-core/src/roadmap-file';
import { SAVE_RETRY_OUTCOMES, SAVE_RETRY_TRIGGERS } from '../../packages/health-core/src/save-retry-words';
import { COPIES_OUTCOMES, COPY_BUCKETS, IDENTITY_GRANTS, IDENTITY_GRANTS_BY_PROVIDER, IDENTITY_OUTCOMES, IDENTITY_PROVIDERS, TOKEN_REPLY_WORDS, type IdentityProvider } from '../../packages/health-core/src/cloud-identity';
import { US_PRODUCT_WORDS } from '../../packages/health-core/src/us-products';
import { METRIC_TYPES } from '../../packages/health-core/src/validation';
import { LIMIT_TEST_WORDS } from '../../packages/health-core/src/lab-extraction';
import { MCP_CLIENT_LABELS } from './mcp-clients.server';
import { supabaseAdmin } from './supabase-client.server';
import { safeErrorFields } from './safe-error-fields.server';

const uploadOutcomeCount = z.number().int().min(0).max(UPLOAD_OUTCOME_MAX).optional();
const uploadReviewField = (k: UploadReviewKey) => ((UPLOAD_REVIEW_FLAGS as readonly string[]).includes(k) ? z.number().int().min(0).max(1).optional() : uploadOutcomeCount);

// Browser metadata must never carry free text or health values.
const metadataSchema = z
  .object({
    provider: z.enum(['google-drive', 'dropbox', 'github', 'webdav', 'local', 'typed']).optional(),
    screeningsSaved: uploadOutcomeCount,
    count: z.number().int().min(0).max(1000).optional(),
    tool: z.enum([...MCP_TOOL_NAMES, ...MCP_KNOWLEDGE_TOOL_NAMES]).optional(),
    client: z.enum(MCP_CLIENT_LABELS).optional(),
    outcome: z.enum([...new Set([...MCP_TOOL_OUTCOMES, ...SAVE_RETRY_OUTCOMES, ...IDENTITY_OUTCOMES, ...COPIES_OUTCOMES, ...DRIVE_RECONNECT_OUTCOMES])]).optional(),
    // How the page's cloud token was granted.
    grant: z.enum(IDENTITY_GRANTS).optional(),
    // Whether Dropbox's redirect token reply carried an account id.
    tokenReply: z.enum(TOKEN_REPLY_WORDS).optional(),
    // Buckets of record copies Drive listed, including partial results on incomplete reads.
    owned: z.enum(COPY_BUCKETS).optional(),
    notOwned: z.enum(COPY_BUCKETS).optional(),
    trigger: z.enum(SAVE_RETRY_TRIGGERS).optional(),
    route: z.enum(MCP_IMPORT_ROUTES).optional(),
    phase: z.enum(MCP_IMPORT_PHASES).optional(),
    files: z.enum(MCP_IMPORT_FILE_BUCKETS).optional(),
    // The extract followed a folder prompt during a read.
    fromNudge: z.literal(true).optional(),
    placement: z.enum([...GUIDE_PLACEMENTS, ...SIGNIN_PLACEMENTS, ...UPLOAD_LABS_PLACEMENTS]).optional(),
    device: z.enum(TOOL_DEVICES).optional(),
    // Which onboarding question was answered, never the answer.
    step: z.enum(ONBOARDING_STEPS).optional(),
    // Where a remote change came from, including another tab.
    backend: z.enum(REMOTE_CHANGE_BACKENDS).optional(),
    /** Predicates reject numeric strings so health values cannot reach key or unit. */
    key: z.string().refine(isLabKeyWord).optional(),
    unit: z.string().refine((u) => u === LAB_UNIT_BLANK || isLabUnitWord(u)).optional(),
    // Lp(a) unit shown before the change. `unit` is the one chosen.
    from: z.enum(LPA_UNITS).optional(),
    // Lp(a) check answer, label only.
    answer: z.enum(LPA_CHECK_ANSWERS).optional(),
    metric: z.enum(METRIC_TYPES).optional(),
    refusal: z.enum(MEASUREMENT_REFUSAL_REASONS).optional(),
    // Chat proposal and choice, never the profile value.
    field: z.enum(CHAT_PROFILE_FIELDS).optional(),
    choice: z.enum(CHAT_PROFILE_CHOICES).optional(),
    // Counts from merging blood tests into one table on open.
    moved: z.number().int().min(0).max(1000).optional(),
    folded: z.number().int().min(0).max(1000).optional(),
    keptApart: z.number().int().min(0).max(1000).optional(),
    /** US product block only, never the health card it sat on. */
    product: z.enum(US_PRODUCT_WORDS).optional(),
    // Which prompted measure was saved, never its value.
    measure: z.enum(MEASURES).optional(),
    ...(Object.fromEntries(UPLOAD_OUTCOME_KEYS.map(k => [k, uploadOutcomeCount])) as Record<UploadOutcomeKey, typeof uploadOutcomeCount>),
    ...(Object.fromEntries(UPLOAD_REVIEW_KEYS.map(k => [k, uploadReviewField(k)])) as Record<UploadReviewKey, typeof uploadOutcomeCount>),
    // Only this field may name the tests behind valuesLimitUngraded.
    // Closed keys only. Never free text, values, comparators, units or dates.
    limitUngradedTests: z.array(z.enum(LIMIT_TEST_WORDS as [string, ...string[]])).min(1).max(LIMIT_TEST_WORDS.length)
      .refine((tests) => tests.every((t, i) => i === 0 || tests[i - 1] < t), 'each test once, sorted').optional(),
  })
  .strict();

/** Fixed refusal words for mcp_tool_call confirm failures; never the receipt. */
export const MCP_CONFIRM_REASONS = ['confirm-invalid', 'confirm-expired', 'confirm-early', 'confirm-approval', 'confirm-spent', 'confirm-unavailable'] as const;
export type McpConfirmReason = (typeof MCP_CONFIRM_REASONS)[number];

// Tool and OAuth refusals share `reason`. Only accept words belonging to the event.
const serverMetadataSchema = metadataSchema.extend({
  reason: z.string().optional(),
  detail: z.string().optional(),
  // Connection made through reviewer sign-in.
  via: z.enum(['reviewer']).optional(),
  // The server counts halves of a two-phase write. Browser rows keep their onboarding steps.
  step: z.enum([...ONBOARDING_STEPS, ...MCP_TOOL_STEPS]).optional(),
  confirmReason: z.enum(MCP_CONFIRM_REASONS).optional(),
  // Question archive counts for one purge run.
  eligible: z.number().int().min(0).max(100_000).optional(),
  kept: z.number().int().min(0).max(100_000).optional(),
  skipped: z.number().int().min(0).max(100_000).optional(),
});

function checkEventKeys(
  event: { eventName: ProductEventName; metadata?: Record<string, unknown> },
  ctx: z.RefinementCtx,
): void {
  const metadata = event.metadata;
  checkMetadata(event.eventName, metadata, (key, message) => {
    ctx.addIssue({ code: 'custom', path: ['metadata', key], message });
  });
  if (!metadata) return;
  // A metric beside an out-of-range refusal would say this visitor's value is past a bound.
  if (metadata.metric !== undefined && !(MEASUREMENT_REFUSALS_WITH_METRIC as readonly unknown[]).includes(metadata.refusal)) {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'metric'], message: 'key is not one this event may carry' });
  }
  if (event.eventName === 'reminder_cancel_many') {
    if (!(typeof metadata.count === 'number' && metadata.count >= 2)) ctx.addIssue({ code: 'custom', path: ['metadata', 'count'], message: 'count is not one this event may carry' });
    if (!(REMINDER_PROVIDERS as readonly unknown[]).includes(metadata.provider)) ctx.addIssue({ code: 'custom', path: ['metadata', 'provider'], message: 'provider is not one this event may carry' });
  }
  if (event.eventName === 'cloud_identity_read') {
    const provider = (IDENTITY_PROVIDERS as readonly unknown[]).includes(metadata.provider) ? metadata.provider as IdentityProvider : null;
    if (!provider) ctx.addIssue({ code: 'custom', path: ['metadata', 'provider'], message: 'provider is not one this event may carry' });
    else if (!(IDENTITY_GRANTS_BY_PROVIDER[provider] as readonly unknown[]).includes(metadata.grant)) ctx.addIssue({ code: 'custom', path: ['metadata', 'grant'], message: 'grant is not one this provider may carry' });
    if (metadata.tokenReply !== undefined && provider !== 'dropbox') ctx.addIssue({ code: 'custom', path: ['metadata', 'tokenReply'], message: 'tokenReply is only Dropbox\'s' });
  }
  if (event.eventName === 'drive_record_copies') {
    const counted = [metadata.owned, metadata.notOwned].filter((b) => b !== undefined).length;
    const fits = metadata.outcome === 'ok' ? counted === 2 : metadata.outcome === 'incomplete' ? counted !== 1 : counted === 0;
    if (!fits) ctx.addIssue({ code: 'custom', path: ['metadata', 'owned'], message: 'counts are not ones this outcome may carry' });
  }
  if (event.eventName === 'lpa_unit_selected' && metadata.unit !== undefined && !(LPA_UNITS as readonly unknown[]).includes(metadata.unit)) {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'unit'], message: 'unit is not one this event may carry' });
  }
  const reason = metadata.reason;
  const details: readonly unknown[] = typeof reason === 'string' && Object.hasOwn(MCP_OAUTH_DETAILS, reason)
    ? MCP_OAUTH_DETAILS[reason as keyof typeof MCP_OAUTH_DETAILS] : [];
  if (metadata.detail !== undefined && !details.includes(metadata.detail)) {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'detail'], message: 'detail is not one this reason may carry' });
  }
  if (metadata.confirmReason !== undefined && reason !== 'confirm') {
    ctx.addIssue({ code: 'custom', path: ['metadata', 'confirmReason'], message: 'confirmReason is not one this reason may carry' });
  }
}

const eventShellSchema = z.object({
  eventName: z.enum(PRODUCT_EVENT_NAMES),
  visitorId: z.guid(),
});

export const productEventSchema = eventShellSchema
  .extend({ metadata: metadataSchema.optional() })
  .superRefine(checkEventKeys);

const serverEventSchema = eventShellSchema
  .extend({ metadata: serverMetadataSchema.optional() })
  .superRefine(checkEventKeys);

export type ProductEventInput = z.infer<typeof productEventSchema>;
type ServerEventMetadata = z.infer<typeof serverMetadataSchema> & { reason?: McpRefusalReason | McpOAuthReason; detail?: McpOAuthDetail };
type ServerProductEvent = { eventName: ProductEventName; visitorId: string; metadata?: ServerEventMetadata };

/** Anonymous sentinel for server-originated events; never use an email address or hash of one. */
export const SERVER_VISITOR_ID = '00000000-0000-0000-0000-000000000000';

export async function recordServerEvent(
  eventName: ServerProductEvent['eventName'],
  metadata?: Omit<ServerEventMetadata, 'step'> & { step?: (typeof MCP_TOOL_STEPS)[number] },
): Promise<void> {
  try {
    await recordProductEvent({ eventName, visitorId: SERVER_VISITOR_ID, metadata });
  } catch (error) { // Counters must never break the operation they measure.
    console.error('Failed to record product event:', safeErrorFields(error));
  }
}

const SERVER_ONLY = new Set<string>(SERVER_ONLY_EVENT_NAMES);

export function parseProductEvent(body: unknown): ProductEventInput | null {
  const parsed = productEventSchema.safeParse(body);
  if (!parsed.success) return null;
  // Reject server-only events and the server sentinel from browsers so clients cannot forge them.
  if (SERVER_ONLY.has(parsed.data.eventName) || parsed.data.visitorId === SERVER_VISITOR_ID) return null;
  return parsed.data;
}

// Keep valid keys when one fails so the counter still includes its breakdown.
function cleanMetadata(event: ServerProductEvent & { metadata: object }): { clean?: object; dropped: string[] } {
  const metadata = event.metadata as Record<string, unknown>;
  if (serverEventSchema.safeParse(event).success) {
    return { clean: Object.keys(metadata).length ? metadata : undefined, dropped: [] };
  }
  const clean: Record<string, unknown> = {};
  const dropped: string[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    const probe = key === 'detail' || key === 'confirmReason' ? { reason: metadata.reason, [key]: value } : { [key]: value };
    if (serverEventSchema.safeParse({ ...event, metadata: probe }).success) clean[key] = value;
    else dropped.push(key);
  }
  return { clean: Object.keys(clean).length ? clean : undefined, dropped };
}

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
  const raw = event.metadata;
  const { clean, dropped } = raw && typeof raw === 'object'
    ? cleanMetadata({ ...shell.data, metadata: raw })
    : { clean: undefined, dropped: raw == null ? [] : ['<not an object>'] };
  if (dropped.length) {
    Sentry.captureMessage('product_events: server metadata keys dropped', {
      level: 'warning',
      tags: { feature: 'product_events' },
      extra: { eventName: shell.data.eventName, keys: dropped.slice(0, 12) },  // key names only, never values
    });
  }
  const { error } = await supabaseAdmin.from('product_events').insert({
    event_name: shell.data.eventName,
    visitor_id: shell.data.visitorId,
    metadata: clean ?? null,
  });
  if (error) {
    console.error('Failed to record product event:', safeErrorFields(error));
    return false;
  }
  return true;
}

// Best-effort mirror of the feedback email; DB errors must not block submission.
export async function recordFeedbackSubmission(
  email: string,
  message: string,
  customerId: string | null,
): Promise<boolean> {
  if (!supabaseAdmin) return false;
  const { error, status } = await supabaseAdmin.from('feedback_submissions').insert({
    email,
    message,
    customer_id: customerId,
  });
  if (error) {
    console.error('Failed to record feedback submission:', safeErrorFields(error, status));
    return false;
  }
  return true;
}
