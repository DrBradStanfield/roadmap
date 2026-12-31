import { expect, it } from 'vitest';
import { computePlan } from './plan';
import { computeRecordPlan } from './record-plan';
import { reminderRows } from './record-reminders';
import { computeReminderSchedule } from './reminder-schedule';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';

const now = new Date('2026-12-15T12:00:00Z');
const choices = {
  breast: { breastFrequency: 'annual' },
  lung: { lungScreening: 'annual_ldct', lungSmokingHistory: 'former_smoker', lungPackYears: 30 },
  dexa: { dexaScreening: 'dexa_scan' },
} as const;

it.each([
  // Screening, last scan, completed month (null for no follow-up), result, card month, reminder month.
  ['breast', '2024-06', '2026-06', 'abnormal', 'Jun 2027', '2027-06'],
  ['lung', '2024-06', '2026-06', 'abnormal', 'Jun 2027', '2027-06'],
  ['dexa', '2024-06', '2026-06', 'osteoporosis', 'Jun 2027', '2027-06'],
  ['breast', '2026-09', '2026-06', 'normal', 'Sep 2027', '2027-09'],
  ['lung', '2026-09', '2026-06', 'normal', 'Sep 2027', '2027-09'],
  ['dexa', '2026-09', '2026-06', 'osteoporosis', 'Sep 2028', '2028-09'],
  ['dexa', '2026-09-20', '2026-09', 'osteoporosis', 'Sep 2027', '2027-09'],
  ['breast', '2026-09', '2026-06', 'abnormal', null, '2026-09'],
  ['lung', '2026-09', '2026-06', 'abnormal', null, '2026-09'],
  ['breast', '2026-09', '', 'abnormal', null, null],
  ['lung', '2026-09', '', 'abnormal', null, '2027-09'],
  ['dexa', '2026-09', '', 'osteoporosis', 'Sep 2028', '2028-09'],
  ['breast', '2026-10', null, 'normal', 'Oct 2027', '2027-10'],
  ['lung', '2026-10', null, 'normal', 'Oct 2027', '2027-10'],
  ['dexa', '2026-10', null, 'normal', 'Oct 2031', '2031-10'],
] as const)('US-07 AC1n, US-77 AC9, US-73 AC30, US-17 AC15: %s scan %s, completion %s, %s', (id, last, done, result, month, reminder) => {
  const empty = createEmptyFile({ deviceId: 'synthetic', now: now.toISOString() });
  const file: RoadmapFile = {
    ...empty, profile: { ...empty.profile, sex: 'female', birthYear: 1958, birthMonth: 1, heightCm: 170 },
    screenings: { ...empty.screenings, ...choices[id], [`${id}LastDate`]: last, [`${id}Result`]: result,
      ...(done !== null && { [`${id}FollowupStatus`]: 'completed', [`${id}FollowupDate`]: done }) },
  };
  const mine = computeRecordPlan(file, now)!;
  const own = (c: { id: string }) => c.id.startsWith(`screening-${id}-`);
  const full = computePlan(file, now).results.suggestions.find(own);
  const row = mine.suggestions.find(own);
  if (month) {
    expect.soft(full?.description).toContain(month);
    expect.soft(id === 'dexa' ? reminderRows(file, now, mine, []).testDates.dexa : row?.description).toContain(month);
  } else if (done) {
    // US-07 AC1j (viii): a later abnormal scan reopens follow-up.
    expect(full?.title).toMatch(/^Organize /);
    expect(row).toBeUndefined();
  } else {
    const title = id === 'breast' ? 'Add your breast follow-up date' : 'Add your follow-up scan date';
    expect([full?.title, row?.title]).toEqual([title, title]);
  }
  expect(computeReminderSchedule(file, now).filter(i => i.category === `screening_${id}`).map(i => i.dueAt))
    .toEqual(reminder ? [`${reminder}-01`] : []);
});
