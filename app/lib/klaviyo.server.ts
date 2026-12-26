import * as Sentry from '@sentry/react-router';
import * as z from '../../packages/health-core/src/zod-classic';
import { safeErrorFields } from './safe-error-fields.server';
import { scrubText } from '../../packages/health-core/src/sentry-scrub';

const KLAVIYO_BASE = 'https://a.klaviyo.com/api';
const KLAVIYO_REVISION = '2024-10-15';
const KLAVIYO_WRITE_TIMEOUT_MS = 10_000;

const klaviyoApiKey = () => process.env.KLAVIYO_API_KEY;
const klaviyoListId = () => process.env.KLAVIYO_LIST_ID;

function klaviyoHeaders(): Record<string, string> {
  return {
    Authorization: `Klaviyo-API-Key ${klaviyoApiKey()}`,
    Accept: 'application/json',
    revision: KLAVIYO_REVISION,
  };
}

// Email only. Health values do not belong on a marketing platform.
interface KlaviyoProfileData {
  email: string;
}

const klaviyoProfilesSchema = z.object({
  data: z.array(z.object({
    attributes: z.object({
      subscriptions: z.object({
        email: z.object({
          marketing: z.object({
            consent: z.string(),
            suppression: z.array(z.unknown()),
            list_suppressions: z.array(z.unknown()),
          }),
        }),
      }),
    }),
  })),
});

export async function subscribeToKlaviyo(data: KlaviyoProfileData): Promise<void> {
  const listId = klaviyoListId();
  if (!klaviyoApiKey() || !listId) {
    console.log('Klaviyo not configured, skipping subscription');
    return;
  }

  const headers = { ...klaviyoHeaders(), 'Content-Type': 'application/json' };

  try {
    const subResponse = await fetch('https://a.klaviyo.com/api/profile-subscription-bulk-create-jobs/', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        data: {
          type: 'profile-subscription-bulk-create-job',
          attributes: {
            profiles: {
              data: [{
                type: 'profile',
                attributes: {
                  email: data.email,
                  subscriptions: {
                    email: { marketing: { consent: 'SUBSCRIBED' } },
                  },
                },
              }],
            },
          },
          relationships: {
            list: { data: { type: 'list', id: listId } },
          },
        },
      }),
      signal: AbortSignal.timeout(KLAVIYO_WRITE_TIMEOUT_MS),
    });

    if (!subResponse.ok) {
      const body = await subResponse.text().catch(() => '');
      // Log status only. Fly logs are unscrubbed and Klaviyo echoes the address.
      console.warn(`Klaviyo subscription failed: ${subResponse.status}`);
      Sentry.captureException(new Error(`Klaviyo subscription failed (${subResponse.status})`), {
        // Remove even malformed addresses before cutting so the cut never splits one.
        // Sentry's scrub drops `extra` strings longer than 200 characters.
        extra: { status: subResponse.status, errorText: scrubText(data.email ? body.split(data.email).join('[email]') : body).slice(0, 200) },
        tags: { feature: 'klaviyo' },
      });
    }

  } catch (error) {
    console.warn('Klaviyo subscription error:', safeErrorFields(error));
    Sentry.captureException(error, { tags: { feature: 'klaviyo' } });
  }
}


// Subscribing lifts an earlier unsubscribe, so only a known, still willing or new address may pass.
async function mayReceiveMarketing(email: string): Promise<boolean> {
  const filter = encodeURIComponent(`equals(email,${JSON.stringify(email)})`);
  const res = await klaviyoGet(`${KLAVIYO_BASE}/profiles/?filter=${filter}&additional-fields[profile]=subscriptions`);
  if (!res.ok) throw new Error(`Klaviyo Get Profiles failed (${res.status})`);
  const [profile] = klaviyoProfilesSchema.parse(await res.json()).data;
  if (!profile) return true;
  const { consent, suppression, list_suppressions: listSuppressions } = profile.attributes.subscriptions.email.marketing;
  return consent !== 'UNSUBSCRIBED' && !suppression.length && !listSuppressions.length;
}

export async function subscribeUnlessRefused(address: string): Promise<void> {
  if (!klaviyoApiKey() || !klaviyoListId()) return;
  const email = address.trim().toLowerCase();
  try {
    if (!(await mayReceiveMarketing(email))) return;
  } catch (error) {
    console.warn('Klaviyo consent check error:', safeErrorFields(error));
    Sentry.captureException(new Error('Klaviyo consent check failed'), { tags: { feature: 'klaviyo' } });
    return;
  }
  await subscribeToKlaviyo({ email });
}

const KLAVIYO_STATS_TIMEOUT_MS = 8000;
const KLAVIYO_MAX_PAGES = 20;

export interface KlaviyoCaptureStats {
  total: number;
  last30d: number;
  prev30d: number;
  trendPct: number; // Rounded signed change from the preceding 30 days.
  trendDirection: 'up' | 'down' | 'flat';
}

export function computeCaptureTrend(
  last30d: number,
  prev30d: number,
): { trendPct: number; trendDirection: 'up' | 'down' | 'flat' } {
  if (prev30d === 0) {
    return last30d > 0
      ? { trendPct: 100, trendDirection: 'up' }
      : { trendPct: 0, trendDirection: 'flat' };
  }
  const pct = Math.round(((last30d - prev30d) / prev30d) * 100);
  return {
    trendPct: pct,
    trendDirection: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat',
  };
}

async function klaviyoGet(url: string): Promise<Response> {
  return fetch(url, {
    headers: klaviyoHeaders(),
    signal: AbortSignal.timeout(KLAVIYO_STATS_TIMEOUT_MS),
  });
}

export async function getKlaviyoCaptureStats(): Promise<KlaviyoCaptureStats> {
  const listId = klaviyoListId();
  if (!klaviyoApiKey() || !listId) {
    throw new Error('Klaviyo not configured');
  }

  const now = Date.now();
  const iso30 = new Date(now - 30 * 86_400_000).toISOString();
  const iso60 = new Date(now - 60 * 86_400_000).toISOString();
  const cutoff30 = new Date(iso30).getTime();

  const listRes = await klaviyoGet(
    `${KLAVIYO_BASE}/lists/${listId}/?additional-fields[list]=profile_count`,
  );
  if (!listRes.ok) {
    throw new Error(`Klaviyo Get List failed (${listRes.status})`);
  }
  const listJson = (await listRes.json()) as {
    data?: { attributes?: { profile_count?: number } };
  };
  const total = listJson.data?.attributes?.profile_count ?? 0;

  // Request only `joined_group_at`. The dashboard gets counts only, never emails.
  const filter = `greater-than(joined_group_at,${iso60})`;
  let url: string | null =
    `${KLAVIYO_BASE}/lists/${listId}/profiles/?` +
    new URLSearchParams({
      filter,
      'fields[profile]': 'joined_group_at',
      'page[size]': '100',
    }).toString();

  let last30d = 0;
  let prev30d = 0;
  for (let page = 0; url && page < KLAVIYO_MAX_PAGES; page++) {
    const res: Response = await klaviyoGet(url);
    if (!res.ok) {
      throw new Error(`Klaviyo List Profiles failed (${res.status})`);
    }
    const json = (await res.json()) as {
      data?: { attributes?: { joined_group_at?: string | null } }[];
      links?: { next?: string | null };
    };
    for (const row of json.data ?? []) {
      const joined = row.attributes?.joined_group_at;
      if (!joined) continue;
      const t = new Date(joined).getTime();
      if (t >= cutoff30) last30d++;
      else prev30d++;
    }
    url = json.links?.next ?? null;
  }

  return { total, last30d, prev30d, ...computeCaptureTrend(last30d, prev30d) };
}

const KLAVIYO_STATS_TTL_MS = 5 * 60_000;
let statsCache: { at: number; value: KlaviyoCaptureStats } | null = null;

export async function getCachedKlaviyoCaptureStats(): Promise<KlaviyoCaptureStats> {
  if (statsCache && Date.now() - statsCache.at < KLAVIYO_STATS_TTL_MS) {
    return statsCache.value;
  }
  const value = await getKlaviyoCaptureStats();
  statsCache = { at: Date.now(), value };
  return value;
}

// Unsubscribe, never delete. Keep the profile and history so a misclassified bounce is reversible.
// Permanent 4xx failures need operator action, not webhook redelivery.
export async function suppressInKlaviyo(email: string): Promise<true | null | { status: number | null; retryable: boolean }> {
  const listId = klaviyoListId();
  if (!klaviyoApiKey() || !listId) {
    console.log('Klaviyo not configured, skipping suppression');
    return null;
  }
  try {
    const response = await fetch(`${KLAVIYO_BASE}/profile-subscription-bulk-delete-jobs/`, {
      method: 'POST',
      headers: { ...klaviyoHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: {
          type: 'profile-subscription-bulk-delete-job',
          attributes: {
            profiles: { data: [{ type: 'profile', attributes: { email } }] },
          },
          relationships: { list: { data: { type: 'list', id: listId } } },
        },
      }),
      signal: AbortSignal.timeout(KLAVIYO_WRITE_TIMEOUT_MS),
    });
    if (!response.ok) {
      // Status only. The body carries the address.
      console.error(`Klaviyo suppression failed: ${response.status}`);
      return { status: response.status, retryable: response.status === 429 || response.status >= 500 };
    }
    return true;
  } catch {
    // Network errors can echo the submitted address. Never log the raw error.
    console.error('Klaviyo suppression error');
    return { status: null, retryable: true };
  }
}
