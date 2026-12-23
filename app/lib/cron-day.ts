import type { CronLockName } from './supabase-cron-lock.server';

const HOUR_MS = 60 * 60 * 1000;

// Report a stuck run and let another machine take its lock at the same age.
export const STUCK_AFTER_HOURS: Record<CronLockName, number> = {
  trending_cron: 1,
  trending_cron_edu: 1,
  reminder_v2_cron: 6,
  chat_text_purge: 6,
};

export const stuckLimitMs = (lockName: CronLockName): number => STUCK_AFTER_HOURS[lockName] * HOUR_MS;

// Use the tick's clock for both dates, never the database clock.
export function lockClock(lockName: CronLockName, now: Date): { now: Date; stuckCutoff: Date } {
  return { now, stuckCutoff: new Date(now.getTime() - stuckLimitMs(lockName)) };
}

// A running job blocks another run here even past midnight. Times are in milliseconds.
export type CronDay =
  | { phase: 'open' }
  | { phase: 'running'; date: string; startedAt: number; reported: boolean }
  | { phase: 'done'; date: string };

export type CronDayEvent =
  | { type: 'tick'; today: string; now: number; limitMs: number }
  | { type: 'started'; date: string; now: number }
  | { type: 'finished' }
  | { type: 'failed' }
  | { type: 'held'; date: string }
  | { type: 'busy' };

export type TickDecision = 'skip' | 'try' | 'skip-and-report-stuck';

export interface CronDayStep {
  day: CronDay;
  /** Only ticks carry a decision. */
  decision: TickDecision | null;
}

export function transition(day: CronDay, event: CronDayEvent): CronDayStep {
  const to = (next: CronDay): CronDayStep => ({ day: next, decision: null });
  switch (event.type) {
    case 'tick':
      if (day.phase === 'open') return { day, decision: 'try' };
      if (day.phase === 'done') return { day, decision: day.date === event.today ? 'skip' : 'try' };
      if (!day.reported && event.now - day.startedAt > event.limitMs) {
        return { day: { ...day, reported: true }, decision: 'skip-and-report-stuck' };
      }
      return { day, decision: 'skip' };
    case 'started':
      return to(day.phase === 'running' ? day : { phase: 'running', date: event.date, startedAt: event.now, reported: false });
    case 'finished':
      return to(day.phase === 'running' ? { phase: 'done', date: day.date } : day);
    case 'failed':
      return to({ phase: 'open' });
    case 'held':
      // The lock closed the date to this machine.
      return to({ phase: 'done', date: event.date });
    case 'busy':
      // Another machine's run is live.
      return to(day.phase === 'done' ? day : { phase: 'open' });
  }
}
