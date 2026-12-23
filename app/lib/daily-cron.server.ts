// A restart can shift the first tick past the target hour. Later ticks must still run today's job.
import * as Sentry from '@sentry/react-router';
import { endCronLock, tryAcquireCronLock, type CronLockName } from './supabase-cron-lock.server';
import { safeErrorFields } from './safe-error-fields.server';
import { lockClock, stuckLimitMs, transition, type CronDay } from './cron-day';

// Without FLY_MACHINE_ID there is no owner. Null never wins a day by ownership.
export const MACHINE_ID: string | null = process.env.FLY_MACHINE_ID || null;
export const MACHINE_LABEL = MACHINE_ID ?? 'none';

const CRON_INTERVAL_MS = 60 * 60 * 1000;

// The row belongs to another run. Never write an end state after losing the lock.
export const LOCK_LOST = Symbol('lock lost');

let sharedLineLogged = false;

// Both Fly apps share one lock row and use the winning app's environment.
// Run reminders and the chat purge only on health-tool-app.
function sharedCronsOn(): boolean {
  const on = process.env.RUN_SHARED_CRONS === 'true';
  if (!sharedLineLogged) {
    sharedLineLogged = true;
    console.log(on ? 'Shared crons (reminders, chat purge): on' : "Shared crons (reminders, chat purge): off (RUN_SHARED_CRONS is not 'true')");
  }
  return on;
}

// Fixed text and tags only. No ids or error text.
function reportStuckRun(label: string, feature: string, startedAt: number, now: number): void {
  const hours = Math.round((now - startedAt) / CRON_INTERVAL_MS);
  console.error(`${label} run still going after ${hours} h`);
  Sentry.captureMessage('Daily cron run still going', { level: 'warning', tags: { feature, hours } });
}

export interface DailyCron {
  label: string;
  /** Sentry `feature` tag on a tick's error. */
  feature: string;
  lockName: CronLockName;
  // Both Fly apps share this lock row.
  shared?: boolean;
  targetHour: number;
  // The hour and lock_date on this cron's own clock.
  clock: (now: Date) => { hour: number; dateStr: string };
  startLog: string;
  // A throw leaves the day open for the next tick.
  // Pass the acquired locked_at to stillHoldsLock. The returned line is logged.
  run: (todayStr: string, lockedAt: Date) => Promise<string | void | typeof LOCK_LOST>;
}

export function dailyCron(cron: DailyCron): { start: () => void; stop: () => void } {
  let day: CronDay = { phase: 'open' };
  let intervalId: ReturnType<typeof setInterval> | null = null;

  async function tick(): Promise<void> {
    try {
      const now = new Date();
      const { hour, dateStr: todayStr } = cron.clock(now);
      const step = transition(day, { type: 'tick', today: todayStr, now: now.getTime(), limitMs: stuckLimitMs(cron.lockName) });
      day = step.day;
      if (step.decision === 'skip-and-report-stuck' && day.phase === 'running') {
        reportStuckRun(cron.label, cron.feature, day.startedAt, now.getTime());
      }
      if (step.decision !== 'try' || hour < cron.targetHour) return;

      // Mark running before acquiring the lock so a run outlasting the hour or midnight cannot start twice.
      day = transition(day, { type: 'started', date: todayStr, now: now.getTime() }).day;
      const fail = (error: unknown): never => {
        day = transition(day, { type: 'failed' }).day;
        throw error;
      };
      const lock = await tryAcquireCronLock(MACHINE_ID, todayStr, cron.lockName, lockClock(cron.lockName, now)).catch(fail);
      if (lock !== 'won') {
        // Busy reopens the day for the next tick. Closed ends it.
        day = transition(day, lock === 'busy' ? { type: 'busy' } : { type: 'held', date: todayStr }).day;
        return;
      }
      // The end writes and the lock check must match the acquired locked_at.
      const completed = await cron.run(todayStr, now).catch(async (runError: unknown) => {
        await endCronLock(MACHINE_ID, todayStr, cron.lockName, now, 'failed', new Date());
        return fail(runError);
      });
      if (completed === LOCK_LOST) {
        day = transition(day, { type: 'busy' }).day;
        return;
      }
      day = transition(day, { type: 'finished' }).day;
      // A finished day stays closed to every machine, even after a restart.
      await endCronLock(MACHINE_ID, todayStr, cron.lockName, now, 'finished', new Date());
      if (completed) console.log(completed);
    } catch (error) {
      console.error(`${cron.label} error:`, safeErrorFields(error));
      Sentry.captureException(error, { tags: { feature: cron.feature } });
    }
  }

  return {
    start() {
      // These modules self-start on import. Tests would spawn real hourly intervals.
      if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') {
        console.log(`${cron.label} disabled in ${process.env.NODE_ENV}`);
        return;
      }
      if (cron.shared && !sharedCronsOn()) return;
      console.log(cron.startLog);
      intervalId = setInterval(tick, CRON_INTERVAL_MS);
    },
    stop() {
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
        console.log(`${cron.label} stopped`);
      }
    },
  };
}
