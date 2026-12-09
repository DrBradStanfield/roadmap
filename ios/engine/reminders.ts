// The iPhone app's on-device reminders (US-25 AC12, ios/architecture.md D7).
// What is due, and when, is health-core's computeReminderSchedule: the same
// schedule the web pushes for its reminder emails, with the record's own
// per-category preferences and the annual floor; the record profile keeps it
// (US-77, Brad 2026-12-10, "restore all"). This file adds only the
// phone's notification days, so Swift schedules and never decides.
import { computeReminderSchedule, followupKinds, type FollowupKind, type ReminderScheduleItem } from '../../packages/health-core/src/reminder-schedule';
import { birthInBounds } from '../../packages/health-core/src/calc-basic';
import { fileScreeningRows } from '../../packages/health-core/src/file-inputs';
import { RECORD_SCREENING_ROWS, recordScreeningApplies } from '../../packages/health-core/src/record-screening';
import { computeRecordPlan } from '../../packages/health-core/src/record-plan';
import { screeningsToInputs } from '../../packages/health-core/src/screening-inputs';
import { screeningAge } from '../../packages/health-core/src/screening-rules';
import { GROUP_COOLDOWNS, formatReminderDate } from '../../packages/health-core/src/reminders';
import { localDay } from '../../packages/health-core/src/merge';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { isCalendarDay } from '../../packages/health-core/src/measurement-history';

/** iOS keeps at most 64 pending notifications per app. The engine cuts the list to it;
 *  Swift schedules what it is handed and keeps no copy (US-25 AC32). */
export const PHONE_REMINDER_LIMIT = 64;

/** US-17 AC15: the app's own list names a follow-up as its plan card does (DRAFT
 *  words for Brad). Made here from the record on the phone, never sent anywhere. */
const FOLLOWUP_LABEL: Record<FollowupKind, (name: string) => string> = {
  organize: (name) => `Follow-up to organize: ${name}`,
  checkin: (name) => `Follow-up check-in: ${name}`,
  repeat: (name) => name, // "Repeat PSA (your last result)" (US-06 AC21, Brad 2026-11-12)
};

/** The hour, on the phone's clock, a notification shows on its day. Sent in each
 *  notification, so Swift keeps no copy (US-25 AC32). */
export const NOTIFY_HOUR = 9;

/** How far ahead the phone schedules. Every launch refills, so two years is plenty. */
const HORIZON_DAYS = 730;

/** One notification for the phone to schedule, at a fixed hour of its local `fireDay`.
 *  One a day: its words are generic, so two on one day would be the same banner twice. */
export interface PhoneNotification {
  /** `reminder.<day>`: stable, so a refill replaces rather than doubles. */
  id: string;
  fireDay: string;
  /** What falls due that day, for the app's own use; never shown on the lock screen. */
  categories: Array<ReminderScheduleItem['category']>;
  /** NOTIFY_HOUR: the hour on the phone's clock it shows (US-25 AC32). */
  hour: number;
}

export interface PhoneReminders {
  /** The record's erase epoch: an erase moves it, and the phone then drops every reminder. */
  eraseEpoch: number;
  /** What is due, soonest first: the in-app list. Labels and dates stay inside the app.
   *  `overdue`: due today or earlier, on the phone's own calendar day. `dueText`:
   *  "Mar 2027", as the web's reminder emails write it. */
  upcoming: Array<ReminderScheduleItem & { overdue: boolean; dueText: string }>;
  /** The soonest notifications, at most `limit` (iOS's 64 by default). */
  notifications: PhoneNotification[];
  /** Only when the app sent first-seen days: the day each current follow-up item
   *  and due date (`<category>:<organize|checkin|repeat>:<due day>`) was first seen, for the app to keep and send
   *  back. An item that is no longer a follow-up is left out, so its entry clears. */
  firstSeen?: Record<string, string>;
}

/** Each category's open follow-up, by kind and name. */
type Followups = Partial<Record<ReminderScheduleItem['category'], { kind: FollowupKind; name: string }>>;

/**
 * The iPhone's schedule (US-77, Brad 2026-12-10): health-core's, but a screening reminder is kept only when it is a
 * follow-up (followupKinds), or the record plan shows a card for that screening (its routine, follow-up or raised-PSA
 * card: the record plan's own cards for the same file and moment), or the screening is inside the record's ages by its
 * named authority (record-screening.ts). Every other reminder is untouched.
 */
export function recordSchedule(file: RoadmapFile, now: Date): ReminderScheduleItem[] {
  const followups = followupKinds(file, now);
  const cards = (computeRecordPlan(file, now)?.suggestions ?? []).map((s) => s.id);
  const age = screeningAge(birthInBounds(file.profile), now);
  const sex = file.profile.sex ?? undefined;
  const answers = screeningsToInputs(fileScreeningRows(file.screenings), now);
  return computeReminderSchedule(file, now, (item) => {
    if (!item.category.startsWith('screening_') || followups[item.category]) return true;
    const id = item.category.slice('screening_'.length);
    if (cards.some((c) => c === `screening-${id}` || c.startsWith(`screening-${id}-`))) return true;
    const row = RECORD_SCREENING_ROWS.find((r) => r.id === id);
    return !!row && age !== undefined && recordScreeningApplies(row, age, sex, answers);
  });
}

/**
 * The phone's reminders for a record at `now`. Each item notifies on its due
 * day, then again every cooldown of its group (the email cron's GROUP_COOLDOWNS:
 * screenings 90 days, blood tests 180, reviews 365) for as long as it stays due.
 * The phone keeps no "last sent", so the repeats are counted from the due day:
 * the same record gives the same days on every refill, and an item already
 * overdue waits for its next step instead of firing on every launch. Today is
 * kept, on the phone's own calendar: a refresh that morning must not drop the
 * reminder, and iOS never fires a one-off trigger whose hour has passed.
 */
export function phoneReminders(
  file: RoadmapFile,
  now: Date,
  limit = PHONE_REMINDER_LIMIT,
  seenBefore?: Record<string, string>,
  schedule: (file: RoadmapFile, now: Date) => ReminderScheduleItem[] = recordSchedule,
  followupsOf: (file: RoadmapFile, now: Date) => Followups = followupKinds,
): PhoneReminders {
  const today = localDay(now);
  const followups = followupsOf(file, now);
  // A follow-up's due day is already past (US-17 AC15), so counting from it would
  // wait up to 90 days. With the app's first-seen days it fires the first morning
  // the phone sees it (this one, or tomorrow's after the hour), then every step
  // from there. A lost entry fires once more and is kept from then on; a kept day
  // after this start (a clock that was set ahead) heals to it. The key holds the due
  // date, so a moved due date is a new item (lead M19): kept by item alone, an old
  // first-seen day outlived the move, and a new due date already past waited up to
  // a cooldown. A key from before (no due date) reads as unseen and fires once.
  const firstSeen: Record<string, string> = {};
  const startOf = (item: ReminderScheduleItem): string => {
    const followup = followups[item.category];
    if (!followup || !seenBefore) return item.dueAt;
    const key = `${item.category}:${followup.kind}:${item.dueAt}`;
    const slot = now.getHours() < NOTIFY_HOUR ? today : addDays(today, 1);
    const kept = seenBefore[key];
    const seen = firstSeen[key] = kept && kept <= slot ? kept : slot;
    return seen > item.dueAt ? seen : item.dueAt;
  };
  const upcoming = schedule(file, now)
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt) || a.category.localeCompare(b.category))
    .map((item) => {
      const followup = followups[item.category];
      const label = followup ? FOLLOWUP_LABEL[followup.kind](followup.name) : item.label;
      return { ...item, label, overdue: item.dueAt <= today, dueText: formatReminderDate(item.dueAt) };
    });
  const horizon = addDays(today, HORIZON_DAYS);
  const byDay = new Map<string, PhoneNotification>();
  for (const item of upcoming) {
    const step = GROUP_COOLDOWNS[item.group];
    for (let day = startOf(item); day <= horizon; day = addDays(day, step)) {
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
    ...(seenBefore && { firstSeen }),
  };
}

/** A calendar day plus whole days, in UTC so no zone shift moves it. */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The first-seen days the app keeps, read defensively: anything but an object of calendar days counts as none. */
export function readFirstSeen(text: string): Record<string, string> {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return {}; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return Object.fromEntries(Object.entries(parsed).filter(([, day]) => typeof day === 'string' && isCalendarDay(day)));
}
