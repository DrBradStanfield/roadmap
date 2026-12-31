import * as Sentry from '@sentry/react-router';
import { supabaseAdmin } from './supabase-client.server';
import { safeErrorFields } from './safe-error-fields.server';
import { ISO_DATE } from '../../packages/health-core/src/measurement-history';

// Seed each lock name in supabase/rls-policies.sql too. A missing row stops the cron.
export type CronLockName = 'reminder_v2_cron' | 'trending_cron' | 'trending_cron_edu' | 'chat_text_purge';

export interface CronLockClock {
  now: Date;
  // Oldest locked_at a live run may have, on the same clock as now.
  stuckCutoff: Date;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** PostgREST `run_state.neq.running` excludes NULL rows, so legacy rows need `run_state.is.null`.
 *  `lock_date` is TEXT YYYY-MM-DD, so `lt` compares dates. */
function takeableFilter(me: string | null, today: string, stuckCutoff: string): string {
  const branches = [
    'lock_date.is.null',
    `and(lock_date.lt.${today},or(run_state.is.null,run_state.neq.running,locked_at.lt.${stuckCutoff}))`,
    // Never acquire while this machine’s run lives. Its own running row is treated as dead.
    ...(me === null ? [] : [`and(lock_date.eq.${today},locked_by.eq.${me},run_state.in.(failed,running))`]),
    `and(lock_date.eq.${today},run_state.eq.running,locked_at.lt.${stuckCutoff})`,
  ];
  return branches.join(',');
}

/** `won`: run today now. `closed`: stop trying today. `busy`: retry on the next tick. */
export type CronLockResult = 'won' | 'closed' | 'busy';

export function notWonAnswer(
  row: { locked_by: string | null; lock_date: string | null; run_state: string | null },
  me: string | null,
  today: string,
): 'closed' | 'busy' {
  if (row.lock_date !== null && row.lock_date > today) return 'closed';
  if (row.lock_date !== today) return 'busy';
  // A legacy NULL counts as finished today. Only the owner retries a failed day.
  if (row.run_state === 'finished' || row.run_state === null) return 'closed';
  if (row.run_state === 'failed' && (me === null || row.locked_by !== me)) return 'closed';
  // Default to busy when unsure. Closing early skips a day.
  return 'busy';
}

let unsafeIdReported = false;

/** Report once per process with fixed text, never the FLY_MACHINE_ID value. */
function reportUnsafeId(): void {
  if (unsafeIdReported) return;
  unsafeIdReported = true;
  console.error('Cron lock: FLY_MACHINE_ID is not a safe id; daily crons will not run on this machine');
  Sentry.captureMessage('Cron lock: unsafe FLY_MACHINE_ID, daily crons off', { level: 'error', tags: { feature: 'cron_lock' } });
}

/** Pass the same `clock.now` as `lockedAt` to `stillHoldsLock` and `endCronLock`.
 *  Throws on DB errors so callers retry next tick instead of marking the day done. */
export async function tryAcquireCronLock(
  machineId: string | null,
  today: string,
  lockName: CronLockName,
  clock: CronLockClock,
): Promise<CronLockResult> {
  if (!supabaseAdmin) return 'closed';

  // Guard values interpolated into the PostgREST .or() filter against ',' or ')'.
  if (!ISO_DATE.test(today)) return 'closed';
  if (machineId !== null && !SAFE_ID.test(machineId)) {
    reportUnsafeId();
    return 'closed';
  }
  const lockedAt = clock.now.toISOString();

  // Do not chain .select(). PostgREST can return no rows after a committed update changes a filter field.
  const updateRes = await supabaseAdmin
    .from('cron_lock')
    .update({
      locked_by: machineId,
      locked_at: lockedAt,
      lock_date: today,
      run_state: 'running',
    })
    .eq('lock_name', lockName)
    .or(takeableFilter(machineId, today, clock.stuckCutoff.toISOString()));

  if (updateRes.error) {
    console.error(`Error acquiring cron lock (${lockName}):`, safeErrorFields(updateRes.error, updateRes.status));
    throw new Error(
      `cron lock acquire failed (${lockName}): ${updateRes.error.message}`,
      { cause: updateRes.error },
    );
  }

  const { data: verify, error: verifyErr, status: verifyStatus } = await supabaseAdmin
    .from('cron_lock')
    .select('locked_by, lock_date, run_state, locked_at')
    .eq('lock_name', lockName)
    .maybeSingle();

  if (verifyErr) {
    console.error(`Could not verify cron lock state (${lockName}):`, safeErrorFields(verifyErr, verifyStatus));
    throw new Error(
      `cron lock verify failed (${lockName}): ${verifyErr.message}`,
      { cause: verifyErr },
    );
  }
  if (!verify) {
    console.error(`Cron lock row missing (${lockName}) — check the seed in rls-policies.sql`);
    throw new Error(
      `cron lock row missing (${lockName}) — seed it in rls-policies.sql`,
    );
  }

  // Compare as instants: Postgres formats timestamptz with microseconds and offset.
  const won =
    verify.locked_by === machineId &&
    verify.lock_date === today &&
    verify.run_state === 'running' &&
    Date.parse(verify.locked_at) === clock.now.getTime();
  return won ? 'won' : notWonAnswer(verify, machineId, today);
}

// On false, send nothing more. A failed read must stop sends too.
export async function stillHoldsLock(lockName: CronLockName, me: string | null, lockedAt: Date): Promise<boolean> {
  if (!supabaseAdmin) return false;
  try {
    const { data, error } = await supabaseAdmin
      .from('cron_lock')
      .select('locked_by, locked_at')
      .eq('lock_name', lockName)
      .maybeSingle();
    if (error) throw error;
    return !!data && data.locked_by === me && Date.parse(data.locked_at) === lockedAt.getTime();
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: 'cron_lock' } });
    return false;
  }
}

// Match lockedAt so a stale run cannot overwrite a newer run.
// A failed update can leave the row running until the owner retries or the lock goes stale.
export async function endCronLock(
  machineId: string | null,
  date: string,
  lockName: CronLockName,
  lockedAt: Date,
  outcome: 'finished' | 'failed',
  now: Date,
): Promise<void> {
  if (!supabaseAdmin) return;
  const write = supabaseAdmin
    .from('cron_lock')
    .update(outcome === 'finished' ? { run_state: 'finished', finished_at: now.toISOString() } : { run_state: 'failed' })
    .eq('lock_name', lockName)
    .eq('lock_date', date)
    .eq('locked_at', lockedAt.toISOString());
  const { error, status } = await (machineId === null ? write.is('locked_by', null) : write.eq('locked_by', machineId));
  if (error) {
    console.error(`Could not mark cron lock ${outcome} (${lockName}):`, safeErrorFields(error, status));
    Sentry.captureException(error, { tags: { feature: 'cron_lock' } });
  }
}
