import type { ReminderScheduleItem } from '../../packages/health-core/src/reminder-schedule';
import { recordReminderSchedule } from '../../packages/health-core/src/record-reminders';
import { GROUP_COOLDOWNS, formatReminderDate } from '../../packages/health-core/src/reminders';
import { localDay } from '../../packages/health-core/src/merge';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';

/** iOS keeps at most 64 pending notifications per app. */
export const PHONE_REMINDER_LIMIT = 64;

/** Local hour on the phone's clock. */
export const NOTIFY_HOUR = 9;

const HORIZON_DAYS = 730;

/** One per local day. Two would show the same generic banner twice. */
export interface PhoneNotification {
  /** `reminder.<day>`, stable so refills replace rather than duplicate. */
  id: string;
  fireDay: string;
  /** What falls due that day. Never show categories on the lock screen. */
  categories: Array<ReminderScheduleItem['category']>;
  /** Hour on the phone's clock. */
  hour: number;
}

export interface PhoneReminders {
  /** When this changes after an erase, the phone must drop every reminder. */
  eraseEpoch: number;
  /** Keep labels and due dates inside the app.
   * `overdue` includes today on the phone's calendar. `dueText` is month and year. */
  upcoming: Array<ReminderScheduleItem & { overdue: boolean; dueText: string }>;
  notifications: PhoneNotification[];
  /** Present and empty when `firstSeenSent` is true, to clear entries the app kept. */
  firstSeen?: Record<string, string>;
}

/** Keep today so a morning refresh does not drop its reminder.
 * iOS ignores one-off triggers whose hour has passed. */
export function phoneReminders(
  file: RoadmapFile,
  now: Date,
  limit = PHONE_REMINDER_LIMIT,
  firstSeenSent = false,
  schedule: (file: RoadmapFile, now: Date) => ReminderScheduleItem[] = recordReminderSchedule,
): PhoneReminders {
  const today = localDay(now);
  const upcoming = schedule(file, now)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.category.localeCompare(b.category))
    .map((item) => ({ ...item, overdue: item.dueAt <= today, dueText: formatReminderDate(item.dueAt) }));
  const horizon = addDays(today, HORIZON_DAYS);
  const byDay = new Map<string, PhoneNotification>();
  for (const item of upcoming) {
    const step = GROUP_COOLDOWNS[item.group];
    // The phone keeps no last-sent day. Count repeats from the due day to avoid firing on every launch.
    for (let day = item.dueAt; day <= horizon; day = addDays(day, step)) {
      if (day < today) continue;
      const notification = byDay.get(day) ?? { id: `reminder.${day}`, fireDay: day, categories: [], hour: NOTIFY_HOUR };
      notification.categories.push(item.category);
      byDay.set(day, notification);
    }
  }
  const notifications = [...byDay.values()].sort((a, b) => a.fireDay.localeCompare(b.fireDay));
  for (const n of notifications) n.categories.sort();
  return {
    eraseEpoch: file.meta.eraseEpoch ?? 0,
    upcoming,
    notifications: notifications.slice(0, limit),
    ...(firstSeenSent && { firstSeen: {} }),
  };
}

// Use UTC so a time zone shift cannot move the calendar day.
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
