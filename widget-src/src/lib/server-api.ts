// Shopify services only. Health records are read and written by roadmap-data.
import { type GUIDE_PLACEMENTS, type LPA_CHECK_ANSWERS, type ProductEventName, type REMOTE_CHANGE_BACKENDS, PER_ACTION_EVENT_NAMES, type CHAT_PROFILE_CHOICES, type MEASURES, type ONBOARDING_STEPS, type SIGNIN_PLACEMENTS, type CHAT_PROFILE_FIELDS, type TOOL_DEVICES, type UPLOAD_LABS_PLACEMENTS, type UploadOutcomeKey, type UploadReviewKey } from '@roadmap/health-core/product-events';
import type { LpaUnit, MetricType } from '@roadmap/health-core/units';
import type { MeasurementRefusal } from '@roadmap/health-core/record-edits-bulk';
import type { UsProduct } from '@roadmap/health-core/us-products';
import { VISITOR_ID_KEY, EVENT_PREFIX } from './browser-keys';
import { healthWritesAllowed, loggedOffSinceLoad, safeGetItem, safeRemoveItem, safeSetItem } from './storage';
import { SHOPIFY_SURFACE } from './build-flags';
import { Sentry } from './sentry';
import { randomId } from './random-id';
import type { SaveRetry } from '@roadmap/health-core/save-retry-words';
import type { CopiesOutcome, CopyBucket, IdentityGrant, IdentityOutcome, TokenReplyWord } from '@roadmap/health-core/cloud-identity';

export const PROXY_PATH = '/apps/health-tool-1';

async function apiCall<T>(
  operation: () => Promise<T>,
  errorMessage: string,
  fallback: T,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    console.warn(errorMessage, error);
    Sentry.captureException(error);
    return fallback;
  }
}

// Shopify's app proxy can return HTML with a 200 status.
export async function parseJsonResponse<T>(response: Response): Promise<T | null> {
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    return null;
  }
  return response.json() as Promise<T>;
}

export async function postForm(path: 'measurements' | 'feedback', body: string) {
  const failed = () => {
    if (path === 'feedback') {
      console.warn('Error sending feedback');
      Sentry.captureException(new Error('Error sending feedback'));
    }
    return null;
  };
  const response = await fetch(`${PROXY_PATH}/api/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
  }).catch(failed);
  if (!response || response.status >= 500 || response.status === 408) return 'unknown';
  const answer = await parseJsonResponse<{ success: boolean; error?: string }>(response).catch(failed);
  if (!response.ok) return { success: false, error: answer?.error ?? 'Network error' };
  return typeof answer?.success === 'boolean' ? answer : 'unknown';
}

export async function sendFeedback(email: string, message: string): Promise<boolean | 'unknown'> {
  if (!SHOPIFY_SURFACE) return false;
  const answer = await postForm('feedback', JSON.stringify({ email, message }));
  return answer === 'unknown' ? answer : answer.success;
}

let cachedVisitorId: string | null = null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getVisitorId(): string {
  if (cachedVisitorId) return cachedVisitorId;
  const stored = safeGetItem(VISITOR_ID_KEY);
  if (stored && UUID.test(stored)) { cachedVisitorId = stored; return stored; }
  if (stored && healthWritesAllowed()) safeRemoveItem(VISITOR_ID_KEY);
  const id = randomId();
  // The server takes only a UUID. A fallback id serves this page alone.
  if (healthWritesAllowed() && UUID.test(id)) safeSetItem(VISITOR_ID_KEY, id);
  cachedVisitorId = id;
  return id;
}


export interface ProductEventMetadata extends Partial<Record<UploadOutcomeKey | UploadReviewKey, number>> {
  screeningsSaved?: number;
  provider?: 'google-drive' | 'dropbox' | 'github' | 'webdav' | 'local' | 'typed';
  count?: number;
  placement?: (typeof GUIDE_PLACEMENTS)[number] | (typeof SIGNIN_PLACEMENTS)[number] | (typeof UPLOAD_LABS_PLACEMENTS)[number];
  // The layout the tool opened in.
  device?: (typeof TOOL_DEVICES)[number];
  // The question's name, never its answer.
  step?: (typeof ONBOARDING_STEPS)[number];
  backend?: (typeof REMOTE_CHANGE_BACKENDS)[number];
  trigger?: SaveRetry['trigger'];
  outcome?: SaveRetry['outcome'] | IdentityOutcome | CopiesOutcome;
  // How the page obtained its token.
  grant?: IdentityGrant;
  // Dropbox redirect return only. Whether the token reply held an account id.
  tokenReply?: TokenReplyWord;
  // Record copies Drive listed, in buckets.
  owned?: CopyBucket;
  notOwned?: CopyBucket;
  // Catalogue key and refused unit spelling only. Never a value.
  key?: string;
  unit?: string;
  // The unit shown before the change. `unit` is the one chosen.
  from?: LpaUnit;
  // A label only.
  answer?: (typeof LPA_CHECK_ANSWERS)[number];
  // Metric id and reason only. Never a value.
  metric?: MetricType;
  refusal?: MeasurementRefusal['reason'];
  // Profile field name and action only. Never a value.
  field?: (typeof CHAT_PROFILE_FIELDS)[number];
  choice?: (typeof CHAT_PROFILE_CHOICES)[number];
  // The product alone, never the card.
  product?: UsProduct;
  // Blood test rows moved, folded and kept apart on open. Counts only.
  moved?: number;
  folded?: number;
  keptApart?: number;
  // The measure saved, never its value.
  measure?: (typeof MEASURES)[number];
  // Only LIMIT_TEST_WORDS keys behind valuesLimitUngraded, each once, sorted.
  // Never a value, unit or printed name.
  limitUngradedTests?: string[];
}

// Never attach health values or free text. Metadata is a closed allow-list.
export function trackProductEvent(
  eventName: ProductEventName,
  metadata?: ProductEventMetadata,
  // The out-of-range metric is for this tab's throttle key only. Never send it.
  localDetail?: string,
): void {
  if (!SHOPIFY_SURFACE || loggedOffSinceLoad()) return;
  if (!(PER_ACTION_EVENT_NAMES as readonly string[]).includes(eventName)) {
    try {
      const detail = metadata?.key ? `_${metadata.key}_${metadata.unit}`
        : metadata?.refusal ? `_${metadata.metric ?? localDetail}_${metadata.refusal}`
        : metadata?.choice ? `_${metadata.field}_${metadata.choice}`
        : metadata?.product ? `_${metadata.product}`
        : metadata?.measure ? `_${metadata.measure}`
        : metadata?.step ? `_${metadata.step}`
        : metadata?.placement ? `_${metadata.placement}`
        : eventName.startsWith('cloud_connect_') && metadata?.provider ? `_${metadata.provider}` : '';
      const sentKey = `${EVENT_PREFIX}${eventName}${detail}`;
      if (sessionStorage.getItem(sentKey)) return;
      sessionStorage.setItem(sentKey, '1');
    } catch { }
  }
  const visitorId = getVisitorId();
  apiCall(
    () => fetch(`${PROXY_PATH}/api/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ eventName, visitorId, ...(metadata ? { metadata } : {}) }),
      // Some callers navigate immediately. keepalive lets the request survive page teardown.
      keepalive: true,
    }),
    'Product event tracking failed',
    null,
  );
}
