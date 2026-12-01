// US-25 AC32: the engine alone decides how many reminders the phone schedules and at
// what hour. Swift schedules what it is handed: each notification carries its hour, and
// the list is already cut to iOS's 64, soonest first. The schedule is stubbed here so
// each row makes an exact number of notification days.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReminderScheduleItem } from '../../packages/health-core/src/reminder-schedule';
import { localDay } from '../../packages/health-core/src/merge';
import { newRecord } from './my-data';

let schedule: ReminderScheduleItem[] = [];
vi.mock('../../packages/health-core/src/reminder-schedule', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../packages/health-core/src/reminder-schedule')>(),
  computeReminderSchedule: () => schedule.map((item) => ({ ...item })),
}));
const { NOTIFY_HOUR, phoneReminders, PHONE_REMINDER_LIMIT } = await import('./reminders');

const savedTz = process.env.TZ;
afterEach(() => { process.env.TZ = savedTz; });

function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** `count` annual items due on distinct days 400 days on and later: inside the 730-day horizon,
 *  and a year's repeat falls past it, so each makes exactly one notification day. `perDay`
 *  items share each day. */
function items(today: string, count: number, perDay = 1): ReminderScheduleItem[] {
  return Array.from({ length: count * perDay }, (_, i) => ({
    category: (i % perDay === 0 ? 'annual_checkin' : 'blood_test_lipids') as ReminderScheduleItem['category'],
    group: 'annual',
    label: 'Annual health check-in',
    dueAt: addDays(today, 400 + Math.floor(i / perDay)),
  }));
}

// Wall-clock instants: a zone west and east of UTC, each on its daylight-saving change day.
const ZONES = [
  { tz: 'America/Los_Angeles', now: '2026-11-01T08:00:00.000' }, // clocks fall back at 02:00
  { tz: 'Pacific/Auckland', now: '2026-09-27T08:00:00.000' },    // clocks spring forward at 02:00
  { tz: 'UTC', now: '2026-10-21T08:00:00.000' },
];
const ROWS = [
  { days: 0, kept: 0 },
  { days: 1, kept: 1 },
  { days: 64, kept: 64 },
  { days: 65, kept: 64 },
];

describe('US-25 AC32: the phone schedules the engine\'s list, cut and timed by the engine', () => {
  for (const { tz, now: wall } of ZONES) {
    for (const { days, kept } of ROWS) {
      it(`${days} notification days in ${tz}${tz === 'UTC' ? '' : ' on its clock-change day'}: the soonest ${kept}, each at 9:00`, () => {
        process.env.TZ = tz;
        const now = new Date(wall);
        const today = localDay(now);
        expect(today).toBe(wall.slice(0, 10));
        schedule = items(today, days);
        const out = phoneReminders(newRecord(wall, 'phone', 'en-NZ', tz), now);
        const all = items(today, days).map((item) => item.dueAt);
        expect(out.notifications.map((n) => n.fireDay)).toEqual(all.slice(0, kept));
        expect(out.notifications.every((n) => n.hour === 9)).toBe(true);
        expect(out.notifications.map((n) => n.id)).toEqual(all.slice(0, kept).map((day) => `reminder.${day}`));
      });
    }
  }

  it('items on the same day make one notification, and the 64 counts days, not items', () => {
    process.env.TZ = 'UTC';
    const now = new Date('2026-10-21T08:00:00.000');
    schedule = items('2026-10-21', 65, 2);
    const out = phoneReminders(newRecord('2026-10-21T08:00:00.000', 'phone', 'en-NZ', 'UTC'), now);
    expect(out.notifications).toHaveLength(64);
    expect(out.notifications[0]).toEqual({ id: 'reminder.2027-11-25', fireDay: '2027-11-25', categories: ['annual_checkin', 'blood_test_lipids'], hour: 9 });
    expect(out.notifications[63].fireDay).toBe(addDays('2027-11-25', 63));
  });

  it('the cut keeps the soonest, whatever order the schedule gives them in', () => {
    process.env.TZ = 'UTC';
    schedule = items('2026-10-21', 65).reverse();
    const out = phoneReminders(newRecord('2026-10-21T08:00:00.000', 'phone', 'en-NZ', 'UTC'), new Date('2026-10-21T08:00:00.000'));
    expect(out.notifications.map((n) => n.fireDay)).toEqual(items('2026-10-21', 64).map((item) => item.dueAt));
  });

  it('the numbers are iOS\'s 64 and 9:00, written once, here', () => {
    expect(PHONE_REMINDER_LIMIT).toBe(64);
    expect(NOTIFY_HOUR).toBe(9);
    const swift = readFileSync(join(__dirname, '../HealthRoadmap/Reminders/ReminderScheduler.swift'), 'utf8');
    expect(swift, 'Swift holds no copy of the hour').not.toMatch(/static let hour\b/);
    expect(swift, 'Swift holds no copy of the limit').not.toMatch(/static let limit\b|\.prefix\(\s*64\s*\)/);
  });
});
