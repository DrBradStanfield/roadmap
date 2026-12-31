import * as Sentry from '@sentry/react-router';
import { GROUP_COOLDOWNS, getCategoryGroup, type ReminderCategory } from '../../packages/health-core/src/reminders';
import { buildReminderV2EmailHtml, sendReminderEmail } from './email.server';
import { dailyCron, LOCK_LOST, MACHINE_ID, MACHINE_LABEL } from './daily-cron.server';
import { stillHoldsLock } from './supabase-cron-lock.server';
import { utcNowParts } from './cron-helpers.server';
import { buildUnsubscribeUrl, getOptinsBatch, inQuietPeriod, purgeTombstones, recordSent, type ReminderV2Optin } from './reminder-v2.server';
import { stampReminderDay } from './reminder-v2-day-stamp.server';
import { recordServerEvent } from './product-events.server';

const TARGET_HOUR_UTC = 8;
const BATCH_SIZE = 50;
const CONCURRENCY_LIMIT = 5;
export const SEND_TIMEOUT_MS = 30_000;

async function processWithConcurrency<T, R>(
  items: T[],
  fn: (item: T) => Promise<R>,
  limit: number,
  stops: (result: R) => boolean,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += limit) {
    const chunk = items.slice(i, i + limit);
    const chunkResults = await Promise.allSettled(chunk.map(fn));
    results.push(...chunkResults);
    if (chunkResults.some((r) => r.status === 'fulfilled' && stops(r.value))) break;
  }
  return results;
}

// The pass and its lock checks must use the same row.
export const REMINDER_LOCK = 'reminder_v2_cron';

const cron = dailyCron({
  label: 'Reminder v2 cron',
  feature: 'reminder_v2_cron',
  lockName: REMINDER_LOCK,
  shared: true,
  targetHour: TARGET_HOUR_UTC,
  clock: utcNowParts,
  startLog: `Reminder v2 cron started (first tick ≥ ${TARGET_HOUR_UTC}:00 UTC daily, machine: ${MACHINE_LABEL})`,
  run: async (todayStr, lockedAt) => {
    const count = await processV2Reminders(todayStr, () => stillHoldsLock(REMINDER_LOCK, MACHINE_ID, lockedAt));
    return count === LOCK_LOST ? LOCK_LOST : `Reminder v2 cron: completed, sent ${count} emails`;
  },
});
export const startReminderV2Cron = cron.start;
export const stopReminderV2Cron = cron.stop;

type V2Result = 'sent' | 'none-due' | 'all-on-cooldown' | 'email-send-failed' | 'quiet-period' | 'attempted-today' | 'switched-off' | 'lock-lost';

// `anyDue` includes items still on cooldown.
export function dueItemsFor(optin: ReminderV2Optin, todayStr: string): {
  due: typeof optin.schedule;
  anyDue: boolean;
} {
  const arrived = optin.schedule.filter((item) => item.dueAt <= todayStr);
  const due = arrived.filter((item) => {
    const lastSent = optin.last_sent[item.category];
    if (!lastSent) return true;
    const next = new Date(lastSent);
    next.setUTCDate(next.getUTCDate() + GROUP_COOLDOWNS[getCategoryGroup(item.category as ReminderCategory)]);
    return next.toISOString().slice(0, 10) <= todayStr;
  });
  return { due, anyDue: arrived.length > 0 };
}

async function processOneOptin(optin: ReminderV2Optin, todayStr: string, holdsLock: () => Promise<boolean>): Promise<V2Result> {
  if (inQuietPeriod(optin, todayStr)) return 'quiet-period';
  const { due, anyDue } = dueItemsFor(optin, todayStr);
  if (due.length === 0) return anyDue ? 'all-on-cooldown' : 'none-due';

  // At most one attempt per opt-in per day, even after failure or restart.
  // The stamp alone cannot keep passes apart. The cron lock does that.
  const stamp = await stampReminderDay(optin.id, todayStr);
  if (stamp !== 'stamped') return stamp;

  const unsubscribeUrl = buildUnsubscribeUrl(optin.token);
  const html = buildReminderV2EmailHtml(due, unsubscribeUrl, { fullSchedule: optin.schedule });
  // Send only while this pass still holds the lock. A stalled pass can lose it.
  if (!(await holdsLock())) return 'lock-lost';
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), SEND_TIMEOUT_MS);
  const sent = await sendReminderEmail(optin.email, html, unsubscribeUrl, "Dr Brad's Health Reminder", deadline.signal)
    .finally(() => clearTimeout(timer));
  if (!sent) return 'email-send-failed';

  // Never include labels or addresses.
  void recordServerEvent('reminder_sent', { provider: optin.provider, count: due.length });

  // If this write fails, a later run may resend.
  const lastSent = { ...optin.last_sent };
  for (const item of due) lastSent[item.category] = todayStr;
  try {
    await recordSent(optin.id, lastSent);
  } catch (logError) {
    Sentry.captureException(logError, {
      level: 'error',
      tags: { feature: 'reminder_v2_cron' },
      extra: { optinId: optin.id },
    });
  }
  return 'sent';
}

export async function processV2Reminders(todayStr: string, holdsLock: () => Promise<boolean>): Promise<number | typeof LOCK_LOST> {
  let sent = 0;
  let errors = 0;
  let total = 0;
  let afterId: string | null = null;
  const skips: Record<Exclude<V2Result, 'sent' | 'lock-lost'>, number> = {
    'none-due': 0,
    'all-on-cooldown': 0,
    'email-send-failed': 0,
    'quiet-period': 0,
    'attempted-today': 0,
    'switched-off': 0,
  };

  while (true) {
    const batch = await getOptinsBatch(BATCH_SIZE, afterId);
    if (batch.length === 0) break;
    total += batch.length;

    const results = await processWithConcurrency(
      batch,
      (o) => processOneOptin(o, todayStr, holdsLock),
      CONCURRENCY_LIMIT,
      (result) => result === 'lock-lost',
    );
    let lost = false;
    for (let j = 0; j < results.length; j++) {
      const r = results[j];
      if (r.status === 'fulfilled') {
        if (r.value === 'lock-lost') lost = true;
        else if (r.value === 'sent') sent++;
        else skips[r.value]++;
      } else {
        errors++;
        Sentry.captureException(r.reason, {
          tags: { feature: 'reminder_v2_cron' },
          extra: { optinId: batch[j].id },
        });
      }
    }

    if (lost) {
      console.log('Reminder v2 cron: lock no longer held (or unreadable); pass stopped, nothing more sent');
      return LOCK_LOST;
    }
    afterId = batch[batch.length - 1].id;
    if (batch.length < BATCH_SIZE) break;
  }

  // A switched-off row keeps an address and a token.
  let purged = 0;
  try {
    purged = await purgeTombstones(Date.now());
  } catch (purgeError) {
    Sentry.captureException(purgeError, { tags: { feature: 'reminder_v2_cron' } });
  }

  console.log(
    `Reminder v2 cron summary: optins=${total}, sent=${sent}, errors=${errors}, ` +
      `tombstones purged=${purged}, skips=${JSON.stringify(skips)}`,
  );
  return sent;
}

startReminderV2Cron();
