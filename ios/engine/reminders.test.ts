// US-25 AC12: the app's on-device reminders (ios/architecture.md D7). What is
// due comes from health-core's computeReminderSchedule, the schedule the web
// pushes for its emails; this file pins the phone's notification days on top.
import { describe, expect, it } from 'vitest';
import { phoneReminders, PHONE_REMINDER_LIMIT } from './reminders';
import { remindersJson } from './entry';
import { newRecord } from './my-data';
import { computeReminderSchedule, followupKinds } from '../../packages/health-core/src/reminder-schedule';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { localDay } from '../../packages/health-core/src/merge';

// Phone wall-clock times, no zone: the engine reads the phone's own calendar and hour.
const NOW = '2026-10-21T08:00:00.000';

/** A 60-year-old woman with a colonoscopy, a mammogram and lipids on file. */
function record(): RoadmapFile {
  const file = newRecord(NOW, 'phone', 'en-NZ', 'UTC');
  return {
    ...file,
    profile: { ...file.profile, sex: 'female', birthYear: 1966, birthMonth: 1 },
    screenings: {
      ...file.screenings,
      colorectalMethod: 'colonoscopy_10yr', colorectalLastDate: '2020-03',
      breastFrequency: 'biennial', breastLastDate: '2023-06',
    },
    measurements: [{
      id: 'm1', metricType: 'ldl', value: 3, recordedAt: '2026-01-15T00:00:00.000Z',
      createdAt: '2026-01-15T00:00:00.000Z', status: 'active',
    } as RoadmapFile['measurements'][number]],
  };
}

describe('phoneReminders (US-25 AC12)', () => {
  it('lists exactly health-core\'s schedule, soonest first', () => {
    const file = record();
    const out = phoneReminders(file, new Date(NOW));
    const fromCore = computeReminderSchedule(file, new Date(NOW));
    expect(out.upcoming).toHaveLength(fromCore.length);
    expect(new Set(out.upcoming.map((i) => `${i.category}@${i.dueAt}`)))
      .toEqual(new Set(fromCore.map((i) => `${i.category}@${i.dueAt}`)));
    const days = out.upcoming.map((i) => i.dueAt);
    expect(days).toEqual([...days].sort());
  });

  it('marks what is already due on the phone\'s own day, so the app compares no dates', () => {
    const out = phoneReminders(record(), new Date(NOW));
    expect(out.upcoming.find((i) => i.category === 'screening_breast')?.overdue).toBe(true);
    expect(out.upcoming.find((i) => i.category === 'blood_test_lipids')?.overdue).toBe(false);
  });

  it('notifies on the due day, then again each group cooldown while it stays due', () => {
    const out = phoneReminders(record(), new Date(NOW));
    const lipids = out.notifications.filter((n) => n.categories.includes('blood_test_lipids')).map((n) => n.fireDay);
    // Lipids last 2026-01-15, due 12 months on; blood tests repeat every 180 days.
    expect(lipids.slice(0, 2)).toEqual(['2027-01-15', '2027-07-14']);
  });

  it('keeps a notification due today, on the phone\'s own day, so opening the app that morning does not drop it', () => {
    // A late-evening instant: in Pacific/Auckland its local day is a day past UTC's.
    const now = new Date('2026-10-21T13:00:00.000');
    const today = localDay(now);
    const yearAgo = `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`;
    const file = record();
    file.measurements = [{ ...file.measurements[0], recordedAt: `${yearAgo}T00:00:00.000Z` }];
    const out = phoneReminders(file, now);
    expect(out.upcoming.find((i) => i.category === 'blood_test_lipids')).toMatchObject({ dueAt: today, overdue: true });
    expect(out.notifications[0]).toMatchObject({ fireDay: today, categories: ['blood_test_lipids'] });
    expect(out.notifications.every((n) => n.fireDay >= today)).toBe(true);
  });

  it('writes each date as the web\'s reminder emails do', () => {
    const out = phoneReminders(record(), new Date(NOW));
    expect(out.upcoming.find((i) => i.category === 'blood_test_lipids')?.dueText).toBe('Jan 2027');
  });

  it('never notifies for the past: an overdue item waits for its next cooldown step', () => {
    // The mammogram was due 2025-06-01, past; screening repeats every 90 days,
    // so its steps run 2025-08-30, 2025-11-28 ... 2026-08-25, then 2026-11-23.
    const out = phoneReminders(record(), new Date(NOW));
    const mammogram = out.notifications.filter((n) => n.categories.includes('screening_breast')).map((n) => n.fireDay);
    expect(mammogram.slice(0, 2)).toEqual(['2026-11-23', '2027-02-21']);
    expect(out.notifications.every((n) => n.fireDay >= '2026-10-21')).toBe(true);
  });

  it('caps the batch, soonest first, with stable ids (iOS holds 64 pending)', () => {
    expect(PHONE_REMINDER_LIMIT).toBe(64);
    const all = phoneReminders(record(), new Date(NOW)).notifications;
    const out = phoneReminders(record(), new Date(NOW), 5);
    expect(out.notifications).toEqual(all.slice(0, 5));
    const days = out.notifications.map((n) => n.fireDay);
    expect(days).toEqual([...days].sort());
    expect(new Set(out.notifications.map((n) => n.id)).size).toBe(out.notifications.length);
    expect(out.notifications[0].id).toBe(`reminder.${out.notifications[0].fireDay}`);
    expect(phoneReminders(record(), new Date(NOW), 5).notifications).toEqual(out.notifications);
  });

  it('sends one notification a day, however many things fall due on it', () => {
    const file = record();
    // HbA1c on the lipids' day: both due 2027-01-15.
    file.measurements.push({ ...file.measurements[0], id: 'm2', metricType: 'hba1c', value: 40 });
    const out = phoneReminders(file, new Date(NOW));
    const days = out.notifications.map((n) => n.fireDay);
    expect(new Set(days).size).toBe(days.length);
    expect(out.notifications.find((n) => n.fireDay === '2027-01-15')?.categories).toEqual(['blood_test_hba1c', 'blood_test_lipids']);
  });

  it('honours the record\'s per-category preferences, as the web\'s schedule does', () => {
    const file = record();
    file.reminderPreferences = [{ category: 'screening_breast', enabled: false, updatedAt: NOW, lamport: 1 }];
    const out = phoneReminders(file, new Date(NOW));
    expect(out.upcoming.some((i) => i.category === 'screening_breast')).toBe(false);
    expect(out.notifications.some((n) => n.categories.includes('screening_breast'))).toBe(false);
  });

  it('reports the record\'s erase epoch, so the app can drop reminders made before an erase', () => {
    const file = record();
    expect(phoneReminders(file, new Date(NOW)).eraseEpoch).toBe(0);
    expect(phoneReminders({ ...file, meta: { ...file.meta, eraseEpoch: 3 } }, new Date(NOW)).eraseEpoch).toBe(3);
  });

  it('gives a known minor nothing, as the web does', () => {
    const file = record();
    file.profile = { ...file.profile, birthYear: 2015 };
    expect(phoneReminders(file, new Date(NOW))).toMatchObject({ upcoming: [], notifications: [] });
  });
});

// US-77 AC17: the iPhone keeps no reminder an abnormal or raised result drives: no follow-up to organize or check in
// on, no raised PSA's 3-month repeat. Its routine reminders stay. The web's schedule (computeReminderSchedule, what it
// pushes for its emails) keeps them, unchanged.
describe('the iPhone keeps no result-driven reminder (US-77 AC17)', () => {
  function abnormal(status?: 'not_organized' | 'scheduled' | 'completed', method = 'colonoscopy_10yr'): RoadmapFile {
    const file = record();
    file.screenings = {
      ...file.screenings, colorectalMethod: method, colorectalLastDate: '2026-09', colorectalResult: 'abnormal',
      colorectalFollowupStatus: status, colorectalFollowupDate: status === 'completed' ? '2026-10' : undefined,
    } as RoadmapFile['screenings'];
    return file;
  }
  /** A 60-year-old man whose newest PSA is `value`, from 10 Apr 2026. */
  function psa(value: number, discussion?: string): RoadmapFile {
    const file = record();
    return {
      ...file,
      profile: { ...file.profile, sex: 'male' },
      screenings: { ...file.screenings, ...(discussion ? { prostateDiscussion: discussion } : {}) } as RoadmapFile['screenings'],
      measurements: [...file.measurements, {
        id: 'psa1', metricType: 'psa', value, recordedAt: '2026-04-10T00:00:00.000Z',
        createdAt: '2026-04-10T00:00:00.000Z', status: 'active',
      } as RoadmapFile['measurements'][number]],
    };
  }
  const item = (file: RoadmapFile, category: string) => phoneReminders(file, new Date(NOW)).upcoming.find((i) => i.category === category);
  const web = (file: RoadmapFile, category: string) => computeReminderSchedule(file, new Date(NOW)).find((i) => i.category === category);

  it('an open follow-up leaves no colorectal reminder on the iPhone; the web keeps it', () => {
    for (const status of [undefined, 'not_organized', 'scheduled'] as const) {
      expect(followupKinds(abnormal(status), new Date(NOW)).screening_colorectal, String(status)).toBeDefined();
      expect(item(abnormal(status), 'screening_colorectal'), String(status)).toBeUndefined();
      expect(web(abnormal(status), 'screening_colorectal'), String(status)).toMatchObject({ label: 'Colonoscopy' });
    }
    expect(web(abnormal(), 'screening_colorectal')).toEqual({ category: 'screening_colorectal', group: 'screening', label: 'Colonoscopy', dueAt: '2026-09-01' });
  });

  it('a completed follow-up and a routine record keep their plain reminder', () => {
    expect(item(abnormal('completed'), 'screening_colorectal')?.label).toBe('Colonoscopy');
    expect(item(record(), 'screening_colorectal')?.label).toBe('Colonoscopy');
  });

  it('a PSA of 4.0 or more, or a vague newer one after it, leaves no prostate reminder on the iPhone; the web keeps it', () => {
    const vague = psa(4.5, 'will_screen');
    vague.measurements = [...vague.measurements, { ...vague.measurements.at(-1)!, id: 'psa2', value: 5, comparator: '<',
      recordedAt: '2026-06-01T00:00:00.000Z', createdAt: '2026-06-01T00:00:00.000Z' } as RoadmapFile['measurements'][number]];
    for (const file of [psa(4.5), psa(4.5, 'elected_not_to'), psa(4.5, 'will_screen'), psa(6.0, 'will_screen'), vague]) {
      expect(item(file, 'screening_prostate')).toBeUndefined();
      expect(web(file, 'screening_prostate')).toBeDefined();
    }
    expect(web(psa(4.5, 'elected_not_to'), 'screening_prostate')).toEqual({ category: 'screening_prostate', group: 'screening', label: 'PSA test', dueAt: '2026-07-01' });
    expect(JSON.stringify(phoneReminders(psa(6.0, 'will_screen'), new Date(NOW), undefined, true))).not.toContain('Repeat PSA');
  });

  it('below 4.0 a man who will screen keeps his routine PSA reminder; one who declined has none', () => {
    expect(item(psa(3.0, 'will_screen'), 'screening_prostate')).toMatchObject({ label: 'PSA test', dueAt: '2027-04-01' });
    expect(item(psa(3.0, 'elected_not_to'), 'screening_prostate')).toBeUndefined();
  });

  it('the door answers an empty firstSeen when the app sends its days, so every kept entry clears; none when it sends none', () => {
    const json = JSON.stringify(abnormal());
    expect(JSON.parse(remindersJson(json, '2026-11-05T08:00:00.000', 'phone', JSON.stringify({ 'screening_colorectal:organize:2026-09-01': '2026-11-05' }))).firstSeen).toEqual({});
    expect(JSON.parse(remindersJson(json, '2026-11-05T08:00:00.000', 'phone')).firstSeen).toBeUndefined();
  });

  it('puts no words in the notifications: the lock screen\'s text is Swift\'s generic one', () => {
    expect(JSON.stringify(phoneReminders(abnormal('completed'), new Date(NOW), undefined, true).notifications)).not.toContain('Colonoscopy');
  });
});

// US-77 AC17: for a record with no result-driven reminder, the door the app calls answers exactly health-core's
// schedule, routine items included.
describe('the record build\'s reminders door keeps the routine reminders', () => {
  it('answers health-core\'s schedule, routine items included, with the phone\'s notification days', () => {
    const out = JSON.parse(remindersJson(JSON.stringify(record()), NOW, 'phone', '{}'));
    const due = computeReminderSchedule(record(), new Date(NOW));
    expect(due.length).toBeGreaterThan(0);
    expect(out.upcoming.map((i: { category: string; dueAt: string }) => [i.category, i.dueAt]).sort())
      .toEqual(due.map((i) => [i.category, i.dueAt]).sort());
    expect(out.notifications.length).toBeGreaterThan(0);
    expect(out).toEqual(JSON.parse(JSON.stringify(phoneReminders(record(), new Date(NOW), PHONE_REMINDER_LIMIT, true))));
  });

});
