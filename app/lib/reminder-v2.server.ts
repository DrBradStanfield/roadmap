/**
 * v2 email reminders, server half of the local-first §10 model.
 *
 * The browser computes the reminder schedule (health-core computeReminderSchedule)
 * and pushes label+date items here; the daily cron emails whatever is due.
 * The server stores only the §10 minimum: email, due-item labels/dates, and
 * the capability token. No user accounts, health values, or cloud tokens at rest.
 *
 * The capability token is minted at opt-in and also saved in the user's cloud
 * file so it follows them across devices. It is stored raw, not hashed, because
 * the cron embeds it in each email's unsubscribe link. The token can only touch
 * the reminder schedule. Revoke and reissue a leaked reminder token.
 *
 * Email verification (no storage credential ever reaches this server):
 *  - google-drive: signed ID token verified via Google's tokeninfo endpoint
 *    (aud must be our client id). The Drive access token never touches us.
 *  - dropbox / github / typed: the browser sends only the email address. The
 *    server cannot distinguish it from a typed address, so writes go through
 *    enrolByEmail's existing-row rule (refresh only, never a token).
 */
import { randomBytes } from 'node:crypto';
import { APP_BASE_URL } from './email.server';
import { supabaseAdmin } from './supabase-client.server';

/**
 * 'typed' (US-23) is an address typed at PDF capture. Every lane's consent gate
 * is delivery of the plan-ready email (US-22), with a 3-day quiet period before
 * the first reminder so bounce/complaint webhooks can un-enrol bad addresses.
 * 'google-drive' means verified via signed ID token: only upsertVerifiedOptin
 * writes it, so this column doubles as the proof flag (no-ID-token Drive
 * fallback enrols as 'typed').
 */
export type ReminderV2Provider = 'google-drive' | 'dropbox' | 'github' | 'typed';

export interface StoredScheduleItem {
  category: string;
  label: string;
  dueAt: string; // YYYY-MM-DD
}

export interface ReminderV2Optin {
  id: string;
  email: string;
  provider: ReminderV2Provider;
  schedule: StoredScheduleItem[];
  last_sent: Record<string, string>; // category → YYYY-MM-DD of last send
  token: string; // raw; embedded in cron unsubscribe links
  created_at: string; // ISO — the typed lane's quiet period is measured from this
}

export function mintCapabilityToken(): string {
  return randomBytes(32).toString('base64url');
}

/** The one place the unsubscribe URL's shape is known (cron + capture route). */
export function buildUnsubscribeUrl(token: string): string {
  return `${APP_BASE_URL}/reminders-v2/unsubscribe?token=${encodeURIComponent(token)}`;
}

/**
 * Server-side annual floor (US-23 AC6 integrity bound).
 * Any visitor can hit the capture endpoint with a known email and push
 * far-future dates to silence reminders. Clamping on write degrades that attack
 * to an annual check-in. Not applied to tombstones (schedule=[] via
 * unsubscribe), so an explicit off stays off.
 */
export function ensureAnnualFloor(
  schedule: StoredScheduleItem[],
  now: Date = new Date(),
): StoredScheduleItem[] {
  const horizon = new Date(now);
  horizon.setUTCMonth(horizon.getUTCMonth() + 12);
  const horizonYmd = horizon.toISOString().slice(0, 10);
  if (schedule.some((item) => item.dueAt <= horizonYmd)) return schedule;
  return [
    ...schedule,
    { category: 'annual_checkin', label: 'Annual health check-in', dueAt: horizonYmd },
  ];
}

// Service role access; reminder_optin_v2 is RLS-deny to all other roles.
export function requireAdmin() {
  if (!supabaseAdmin) throw new Error('Supabase admin client not configured');
  return supabaseAdmin;
}

/**
 * Write result. A token is returned on new rows, and on existing rows only when
 * the caller proved the inbox (Google-verified). Address-lane refreshes return
 * no token; see enrolByEmail.
 */
export type Enrolment = { isNew: true; token: string } | { isNew: false; token?: string };

/**
 * Credential-free enrolment (Dropbox, GitHub, typed; US-17 AC7/AC8). Anyone can
 * POST any email, so this only creates a fresh row or refreshes `schedule` on
 * an existing non-Google row (US-23 AC7):
 *  - Never rotate an existing row's token: an upsert would break the owner's
 *    device pushes into a silent unsubscribe. A plain INSERT with the unique
 *    index on email (23505) prevents overwriting a concurrent verified write.
 *  - Never return an existing row's token (cancel capability).
 *  - Preserve `last_sent` and `provider` on refresh so re-captures cannot reset
 *    cooldowns or skew per-lane counts.
 * Refreshes can refill an address-lane tombstone (re-consent); Google-verified
 * rows are excluded by the UPDATE filter. `isNew` drives the one-time
 * plan-ready email, opt-in count, and this lane's only token handout.
 * Anyone knowing the address can also refill its tombstone. Reminder cooldowns and one-click unsubscribe bound the risk.
 * 'google-drive' is excluded from `provider` because only upsertVerifiedOptin
 * may write it.
 */
export async function enrolByEmail(
  email: string,
  provider: Exclude<ReminderV2Provider, 'google-drive'>,
  schedule: StoredScheduleItem[],
): Promise<Enrolment> {
  const normalized = email.toLowerCase();
  const { data, error } = await requireAdmin()
    .from('reminder_optin_v2')
    .select('id')
    .eq('email', normalized)
    .maybeSingle();
  if (error) throw new Error(`reminder_optin_v2 lookup failed: ${error.message}`);

  if (data) {
    // Do not overwrite a Google-verified row's schedule (US-23 AC7): its owner pushes by token.
    // Filter verified rows in the UPDATE so both lanes give the same reply and database round trips.
    const { error: updateError } = await requireAdmin()
      .from('reminder_optin_v2')
      .update({ schedule: ensureAnnualFloor(schedule), updated_at: new Date().toISOString() })
      .eq('email', normalized)
      .neq('provider', 'google-drive');
    if (updateError) throw new Error(`reminder_optin_v2 refresh failed: ${updateError.message}`);
    return { isNew: false };
  }
  const token = await writeOptinRow(normalized, provider, schedule);
  // null = the owner's verified write won the race; leave their row alone.
  return token ? { isNew: true, token } : { isNew: false };
}

/**
 * Concurrent callers must receive the same winning token. Only the creator gets isNew.
 * Google-verified enrolment: the signed ID token proves inbox ownership.
 * Always returns the token so a new device can push schedules and toggle off.
 * Cooldowns (`last_sent`) are never overwritten. Keeps the existing token only
 * if the row was already Google-verified; any other row may be a squatter's, so
 * its token is rotated to revoke their cancel capability.
 *
 * Decided once by the database (US-17 AC16): INSERT + unique index on email
 * (23505) decides `isNew`. Compare-and-set rotation on `provider != 'google-drive'`
 * prevents double rotation under row locks, followed by a schedule refresh and
 * a separate read-back (no `.select()` on a self-mutating UPDATE). Retries once
 * if deleted or re-inserted in the gap.
 */
export async function upsertVerifiedOptin(
  email: string,
  schedule: StoredScheduleItem[],
): Promise<Enrolment> {
  const normalized = email.toLowerCase();
  for (let attempt = 0; attempt < 2; attempt++) {
    const inserted = await writeOptinRow(normalized, 'google-drive', schedule);
    if (inserted) return { isNew: true, token: inserted };
    const { error: rotateError } = await requireAdmin()
      .from('reminder_optin_v2')
      .update({ provider: 'google-drive', token: mintCapabilityToken(), updated_at: new Date().toISOString() })
      .eq('email', normalized)
      .neq('provider', 'google-drive');
    if (rotateError) throw new Error(`reminder_optin_v2 rotate failed: ${rotateError.message}`);
    const { error: refreshError } = await requireAdmin()
      .from('reminder_optin_v2')
      .update({ schedule: ensureAnnualFloor(schedule), updated_at: new Date().toISOString() })
      .eq('email', normalized)
      .eq('provider', 'google-drive');
    if (refreshError) throw new Error(`reminder_optin_v2 refresh failed: ${refreshError.message}`);
    const { data, error } = await requireAdmin()
      .from('reminder_optin_v2')
      .select('token, provider')
      .eq('email', normalized)
      .maybeSingle();
    if (error) throw new Error(`reminder_optin_v2 lookup failed: ${error.message}`);
    if (data?.provider === 'google-drive') return { isNew: false, token: data.token as string };
  }
  throw new Error('reminder_optin_v2 verified opt-in did not settle');
}

/**
 * Shared row INSERT for both lanes. A 23505 returns null instead of overwriting
 * provider, token, or `last_sent`, preventing a race from causing a silent
 * unsubscribe. Private on purpose.
 */
async function writeOptinRow(
  email: string,
  provider: ReminderV2Provider,
  schedule: StoredScheduleItem[],
): Promise<string | null> {
  const token = mintCapabilityToken();
  const { error } = await requireAdmin().from('reminder_optin_v2').insert({
    email: email.toLowerCase(),
    provider,
    token,
    schedule: ensureAnnualFloor(schedule),
    last_sent: {},
    updated_at: new Date().toISOString(),
  });
  if (error) {
    if (error.code === '23505') return null; // unique_violation on email: a row exists
    throw new Error(`reminder_optin_v2 write failed: ${error.message}`);
  }
  return token;
}

/**
 * Replace the schedule for the opt-in owning this token. Returns false if the
 * token is missing or the row is a tombstone (`schedule=[]`), so a device flips
 * its local file to cancelled instead of refilling the tombstone on every visit.
 */
export async function updateScheduleByToken(
  token: string,
  schedule: StoredScheduleItem[],
): Promise<boolean> {
  const { data, error } = await requireAdmin()
    .from('reminder_optin_v2')
    .select('schedule')
    .eq('token', token)
    .maybeSingle();
  if (error) throw new Error(`reminder_optin_v2 token lookup failed: ${error.message}`);
  if (!data || (data.schedule as StoredScheduleItem[]).length === 0) return false;
  const { error: updateError } = await requireAdmin()
    .from('reminder_optin_v2')
    .update({ schedule: ensureAnnualFloor(schedule), updated_at: new Date().toISOString() })
    .eq('token', token)
    .neq('schedule', '[]'); // re-checked at write time: an unsubscribe landing first stays (US-23 AC5)
  if (updateError) throw new Error(`reminder_optin_v2 update failed: ${updateError.message}`);
  return true;
}

/**
 * US-23 AC2: a fresh enrolment gets no reminder for its first 3 days so
 * bounce/complaint webhooks for the plan-ready email can delete a bad address
 * before the cron sends. Measured from `created_at` (never `updated_at`) so
 * refreshes and schedule pushes cannot re-arm or extend it.
 */
export function inQuietPeriod(optin: Pick<ReminderV2Optin, 'created_at'>, todayStr: string): boolean {
  const gate = new Date(optin.created_at);
  gate.setUTCDate(gate.getUTCDate() + 3);
  return todayStr < gate.toISOString().slice(0, 10);
}

/**
 * Email unsubscribe action (US-23 AC5/AC8). Tombstones the row (`schedule=[]`,
 * keeping token and `created_at`) rather than deleting it, so a replayed opt-in
 * hits refresh (`isNew=false`, no repeat plan-ready email), the device flips to
 * cancelled on next push, and repeat clicks stay valid. Returns the provider
 * for opt-out counting, or null if missing or already tombstoned.
 */
export async function unsubscribeByToken(token: string): Promise<ReminderV2Provider | null> {
  const { data, error } = await requireAdmin()
    .from('reminder_optin_v2')
    .select('provider, schedule')
    .eq('token', token)
    .maybeSingle();
  if (error) throw new Error(`reminder_optin_v2 unsubscribe lookup failed: ${error.message}`);
  if (!data || (data.schedule as StoredScheduleItem[]).length === 0) return null;
  const { error: updateError } = await requireAdmin()
    .from('reminder_optin_v2')
    .update({ schedule: [], updated_at: new Date().toISOString() })
    .eq('token', token)
    .neq('schedule', '[]');
  if (updateError) throw new Error(`reminder_optin_v2 tombstone failed: ${updateError.message}`);
  return data.provider as ReminderV2Provider;
}

/**
 * Widget toggle-off and pre-erase hook (US-17 AC1b). A token alone tombstones
 * so an opt-in/cancel/opt-in cycle cannot loop plan-ready emails. Only a caller
 * proving the inbox with a Google ID token for the row's address hard-deletes
 * the row.
 */
export async function cancelByToken(token: string, verifiedEmail: string | null): Promise<void> {
  if (verifiedEmail) {
    const { error } = await requireAdmin()
      .from('reminder_optin_v2')
      .delete()
      .eq('token', token)
      .eq('email', verifiedEmail.toLowerCase());
    if (error) throw new Error(`reminder_optin_v2 delete failed: ${error.message}`);
  }
  await unsubscribeByToken(token); // no-op when the delete above took the row
}

/**
 * Delete the opt-in for an address (US-22 AC3/AC10 — the address bounced or
 * complained). Same DELETE semantics as unsubscribing by token: the row goes,
 * nothing is retained. Safe when no row exists, which is the common case since
 * most captured addresses never enrolled.
 */
export async function deleteByEmail(email: string): Promise<boolean> {
  const { data, error } = await requireAdmin()
    .from('reminder_optin_v2')
    .delete()
    .eq('email', email)
    .select('id');
  if (error) throw new Error(`reminder_optin_v2 delete-by-email failed: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

/**
 * Cursor-page all reminder opt-ins by `id` for the cron. Rows can be deleted
 * mid-walk (bounces, complaints, erases), which would cause offset paging to
 * skip rows.
 */
export async function getOptinsBatch(
  limit: number,
  afterId: string | null,
): Promise<ReminderV2Optin[]> {
  const query = requireAdmin()
    .from('reminder_optin_v2')
    .select('id, email, provider, schedule, last_sent, token, created_at');
  const { data, error } = await (afterId === null ? query : query.gt('id', afterId))
    .order('id', { ascending: true })
    .limit(limit);
  if (error) throw new Error(`reminder_optin_v2 select failed: ${error.message}`);
  return (data ?? []) as ReminderV2Optin[];
}

/** How long a switched-off row keeps its address and token before deletion. */
export const TOMBSTONE_TTL_DAYS = 90;

// Batch deletes because PostgREST puts the IDs in the URL.
// 100 UUIDs keep the URL near 4 KB.
const TOMBSTONE_DELETE_BATCH = 100;

/**
 * Delete tombstones (`schedule=[]`) older than {@link TOMBSTONE_TTL_DAYS}
 * (US-17 AC1b) so switched-off addresses and tokens are not kept forever.
 *
 * Filters `schedule = '[]'` in SQL because PostgREST caps results at 1000 rows
 * and old live rows would otherwise crowd out tombstones; backlogs clear 1000
 * per day. The JS check is a second guard. Rows with null `updated_at` are
 * never deleted. Past TTL, a replayed opt-in becomes `isNew` again (at most
 * once per 90 days, under the capture route's 5/day limit).
 */
export async function purgeTombstones(nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - TOMBSTONE_TTL_DAYS * 86_400_000).toISOString();
  const admin = requireAdmin();
  const { data, error } = await admin
    .from('reminder_optin_v2')
    .select('id, schedule')
    .lt('updated_at', cutoff)
    .eq('schedule', '[]');
  if (error) throw new Error(`reminder_optin_v2 tombstone select failed: ${error.message}`);

  const ids = (data ?? [])
    .filter((row) => Array.isArray(row.schedule) && row.schedule.length === 0)
    .map((row) => row.id as string);
  if (ids.length === 0) return 0;

  for (let i = 0; i < ids.length; i += TOMBSTONE_DELETE_BATCH) {
    const { error: delError } = await admin
      .from('reminder_optin_v2')
      .delete()
      .in('id', ids.slice(i, i + TOMBSTONE_DELETE_BATCH));
    if (delError) throw new Error(`reminder_optin_v2 tombstone delete failed: ${delError.message}`);
  }
  return ids.length;
}

/** Record which categories were emailed today (re-send cooldown bookkeeping). */
export async function recordSent(
  id: string,
  lastSent: Record<string, string>,
): Promise<void> {
  const { error } = await requireAdmin()
    .from('reminder_optin_v2')
    .update({ last_sent: lastSent, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(`reminder_optin_v2 recordSent failed: ${error.message}`);
}
