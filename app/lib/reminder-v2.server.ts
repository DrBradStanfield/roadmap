import { writeAnswer } from './write-answer.server';
import { randomBytes } from 'node:crypto';
import { APP_BASE_URL } from './email.server';
import { supabaseAdmin } from './supabase-client.server';
import { safeErrorWords } from './safe-error-fields.server';

// Only upsertVerifiedOptin may write google-drive. It means a signed Google ID token proved the inbox.
// Drive without that proof enrols as typed. Never send the Drive access token here.
export type ReminderV2Provider = 'google-drive' | 'dropbox' | 'github' | 'typed';

// Store reminder labels and dates without health values or cloud credentials.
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
  last_sent: Record<string, string>; // category -> YYYY-MM-DD of last send
  token: string; // raw; embedded in cron unsubscribe links
  created_at: string; // ISO; quiet period is measured from this
}

// The token can change or cancel the schedule. Revoke and reissue a leaked token.
export function mintCapabilityToken(): string {
  return randomBytes(32).toString('base64url');
}

export function buildUnsubscribeUrl(token: string): string {
  return `${APP_BASE_URL}/reminders-v2/unsubscribe?token=${encodeURIComponent(token)}`;
}

// Anyone with the address can push far-future dates. Keep a reminder due within a year.
// Never apply to tombstones (schedule=[]) or unsubscribes will turn back on.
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

export function requireAdmin() {
  if (!supabaseAdmin) throw new Error('Supabase admin client not configured');
  return supabaseAdmin;
}

export type Enrolment = { isNew: true; token: string } | { isNew: false; token?: string };

// Anyone can submit an address. Never return its existing cancel token or rotate it and break device pushes.
// Preserve last_sent and provider. Never overwrite a Google-verified schedule.
export async function enrolByEmail(
  email: string,
  provider: Exclude<ReminderV2Provider, 'google-drive'>,
  schedule: StoredScheduleItem[],
): Promise<Enrolment> {
  const normalized = email.toLowerCase();
  const { data, error, status } = await requireAdmin()
    .from('reminder_optin_v2')
    .select('id')
    .eq('email', normalized)
    .maybeSingle();
  if (error) throw new Error(`reminder_optin_v2 lookup failed: ${safeErrorWords(error, status)}`);

  if (data) {
    // Anyone knowing the address can refill a non-Google tombstone.
    // Filter in the UPDATE so existing rows get the same reply and database round trips.
    const { error: updateError, status: updateStatus } = await requireAdmin()
      .from('reminder_optin_v2')
      .update({ schedule: ensureAnnualFloor(schedule), updated_at: new Date().toISOString() })
      .eq('email', normalized)
      .neq('provider', 'google-drive');
    if (updateError) throw new Error(`reminder_optin_v2 refresh failed: ${safeErrorWords(updateError, updateStatus)}`);
    return { isNew: false };
  }
  const token = await writeOptinRow(normalized, provider, schedule);
  return token ? { isNew: true, token } : { isNew: false };
}

// Verify the inbox with a signed Google ID token first. Rotate any squatter’s token without resetting last_sent.
// Concurrent callers must get the same winning token. Only the creator gets isNew.
export async function upsertVerifiedOptin(
  email: string,
  schedule: StoredScheduleItem[],
): Promise<Enrolment> {
  const normalized = email.toLowerCase();
  for (let attempt = 0; attempt < 2; attempt++) {
    const inserted = await writeOptinRow(normalized, 'google-drive', schedule);
    if (inserted) return { isNew: true, token: inserted };
    // Never chain .select() on the rotating UPDATE. It changes the provider used in the filter.
    const { error: rotateError, status: rotateStatus } = await requireAdmin()
      .from('reminder_optin_v2')
      .update({ provider: 'google-drive', token: mintCapabilityToken(), updated_at: new Date().toISOString() })
      .eq('email', normalized)
      .neq('provider', 'google-drive');
    if (rotateError) throw new Error(`reminder_optin_v2 rotate failed: ${safeErrorWords(rotateError, rotateStatus)}`);
    const { error: refreshError, status: refreshStatus } = await requireAdmin()
      .from('reminder_optin_v2')
      .update({ schedule: ensureAnnualFloor(schedule), updated_at: new Date().toISOString() })
      .eq('email', normalized)
      .eq('provider', 'google-drive');
    if (refreshError) throw new Error(`reminder_optin_v2 refresh failed: ${safeErrorWords(refreshError, refreshStatus)}`);
    const { data, error, status } = await requireAdmin()
      .from('reminder_optin_v2')
      .select('token, provider')
      .eq('email', normalized)
      .maybeSingle();
    if (error) throw new Error(`reminder_optin_v2 lookup failed: ${safeErrorWords(error, status)}`);
    if (data?.provider === 'google-drive') return { isNew: false, token: data.token as string };
  }
  throw new Error('reminder_optin_v2 verified opt-in did not settle');
}

// Plain INSERT only. A 23505 email conflict must never overwrite a concurrent verified write.
async function writeOptinRow(
  email: string,
  provider: ReminderV2Provider,
  schedule: StoredScheduleItem[],
): Promise<string | null> {
  const token = mintCapabilityToken();
  const { error, status } = await requireAdmin().from('reminder_optin_v2').insert({
    email: email.toLowerCase(),
    provider,
    token,
    schedule: ensureAnnualFloor(schedule),
    last_sent: {},
    updated_at: new Date().toISOString(),
  });
  if (error) {
    if (error.code === '23505') return null;
    throw new Error(`reminder_optin_v2 write failed: ${safeErrorWords(error, status)}`);
  }
  return token;
}

// A missing token or tombstone at lookup tells the device to stay cancelled.
export async function updateScheduleByToken(
  token: string,
  schedule: StoredScheduleItem[],
): Promise<boolean> {
  const { data, error, status } = await requireAdmin()
    .from('reminder_optin_v2')
    .select('schedule')
    .eq('token', token)
    .maybeSingle();
  if (error) throw new Error(`reminder_optin_v2 token lookup failed: ${safeErrorWords(error, status)}`);
  if (!data || (data.schedule as StoredScheduleItem[]).length === 0) return false;
  const { error: updateError, status: updateStatus } = await requireAdmin()
    .from('reminder_optin_v2')
    .update({ schedule: ensureAnnualFloor(schedule), updated_at: new Date().toISOString() })
    .eq('token', token)
    .neq('schedule', '[]'); // Guard against a concurrent unsubscribe.
  if (updateError) throw new Error(`reminder_optin_v2 update failed: ${safeErrorWords(updateError, updateStatus)}`);
  return true;
}

/** Measure the 3-day bounce window from `created_at`, never `updated_at`, so refreshes cannot extend it. */
export function inQuietPeriod(optin: Pick<ReminderV2Optin, 'created_at'>, todayStr: string): boolean {
  const gate = new Date(optin.created_at);
  gate.setUTCDate(gate.getUTCDate() + 3);
  return todayStr < gate.toISOString().slice(0, 10);
}

/** Tombstones (`schedule=[]`) instead of deleting so replayed opt-ins do not resend plan-ready emails. */
export async function unsubscribeByToken(token: string): Promise<ReminderV2Provider | null> {
  const { data, error, status } = await writeAnswer(requireAdmin()
    .from('reminder_optin_v2')
    .select('provider, schedule')
    .eq('token', token)
    .maybeSingle(), 'Reminder unsubscribe lookup failed');
  if (error) throw new Error(`reminder_optin_v2 unsubscribe lookup failed: ${safeErrorWords(error, status)}`);
  if (!data || (data.schedule as StoredScheduleItem[]).length === 0) return null;
  const { error: updateError, status: updateStatus } = await writeAnswer(requireAdmin()
    .from('reminder_optin_v2')
    .update({ schedule: [], updated_at: new Date().toISOString() })
    .eq('token', token)
    .neq('schedule', '[]'));
  if (updateError) throw new Error(`reminder_optin_v2 tombstone failed: ${safeErrorWords(updateError, updateStatus)}`);
  return data.provider as ReminderV2Provider;
}

// Hard-delete only with Google ID token proof for the matching address.
// A token alone tombstones to prevent plan-ready email loops.
export async function cancelByToken(token: string, verifiedEmail: string | null): Promise<void> {
  if (verifiedEmail) {
    const { error, status } = await requireAdmin()
      .from('reminder_optin_v2')
      .delete()
      .eq('token', token)
      .eq('email', verifiedEmail.toLowerCase());
    if (error) throw new Error(`reminder_optin_v2 delete failed: ${safeErrorWords(error, status)}`);
  }
  await unsubscribeByToken(token);
}

export async function deleteByEmail(email: string): Promise<boolean> {
  const { data, error, status } = await requireAdmin()
    .from('reminder_optin_v2')
    .delete()
    .eq('email', email)
    .select('id');
  if (error) throw new Error(`reminder_optin_v2 delete-by-email failed: ${safeErrorWords(error, status)}`);
  return (data?.length ?? 0) > 0;
}

/** Cursor-page by `id`, not offset: rows can be deleted mid-walk. */
export async function getOptinsBatch(
  limit: number,
  afterId: string | null,
): Promise<ReminderV2Optin[]> {
  const query = requireAdmin()
    .from('reminder_optin_v2')
    .select('id, email, provider, schedule, last_sent, token, created_at');
  const { data, error, status } = await (afterId === null ? query : query.gt('id', afterId))
    .order('id', { ascending: true })
    .limit(limit);
  if (error) throw new Error(`reminder_optin_v2 select failed: ${safeErrorWords(error, status)}`);
  return (data ?? []) as ReminderV2Optin[];
}

// After purge a replayed opt-in counts as new and can send another plan-ready email.
export const TOMBSTONE_TTL_DAYS = 90;

// PostgREST puts .in() IDs in the URL; 100 UUIDs keep it near 4 KB.
const TOMBSTONE_DELETE_BATCH = 100;

// Filter tombstones in SQL or live rows can fill PostgREST’s 1000-row limit.
export async function purgeTombstones(nowMs: number): Promise<number> {
  const cutoff = new Date(nowMs - TOMBSTONE_TTL_DAYS * 86_400_000).toISOString();
  const admin = requireAdmin();
  const { data, error, status } = await admin
    .from('reminder_optin_v2')
    .select('id, schedule')
    .lt('updated_at', cutoff)
    .eq('schedule', '[]');
  if (error) throw new Error(`reminder_optin_v2 tombstone select failed: ${safeErrorWords(error, status)}`);

  const ids = (data ?? [])
    .filter((row) => Array.isArray(row.schedule) && row.schedule.length === 0)
    .map((row) => row.id as string);
  if (ids.length === 0) return 0;

  // Repeat the select's filters. A row switched on again since then must stay.
  for (let i = 0; i < ids.length; i += TOMBSTONE_DELETE_BATCH) {
    const { error: delError, status: delStatus } = await admin
      .from('reminder_optin_v2')
      .delete()
      .in('id', ids.slice(i, i + TOMBSTONE_DELETE_BATCH))
      .lt('updated_at', cutoff)
      .eq('schedule', '[]');
    if (delError) throw new Error(`reminder_optin_v2 tombstone delete failed: ${safeErrorWords(delError, delStatus)}`);
  }
  return ids.length;
}

export async function recordSent(
  id: string,
  lastSent: Record<string, string>,
): Promise<void> {
  const { error, status } = await requireAdmin()
    .from('reminder_optin_v2')
    .update({ last_sent: lastSent, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(`reminder_optin_v2 recordSent failed: ${safeErrorWords(error, status)}`);
}
