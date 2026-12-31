import { screeningForm } from './input-form';
import { screeningBox, writeScreeningDates } from './upload-screening';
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
  // Screening, last scan, completed month (null for no follow-up), result, card month, reminder month, optional variant.
  ['breast', '2025-10', '2026-09', 'abnormal', 'Oct 2026', '2026-10'],
  ['breast', '2025-10', '2026-09', 'abnormal', 'Oct 2027', '2027-10', 'biennial'],
  ['lung', '2025-10', '2026-09', 'abnormal', 'Sep 2027', '2027-09', 'outside'],
  ['lung', '2025-11', '2026-05', 'abnormal', 'May 2027', '2027-05'],
  ['dexa', '2024-06', '2026-06', 'osteoporosis', 'Jun 2027', '2027-06'],
  ['breast', '2026-09', '2026-06', 'normal', 'Sep 2027', '2027-09'],
  ['lung', '2026-09', '2026-06', 'normal', 'Sep 2027', '2027-09'],
  ['dexa', '2026-09', '2026-06', 'osteoporosis', 'Sep 2028', '2028-09'],
  ['dexa', '2026-09-20', '2026-09', 'osteoporosis', 'Sep 2027', '2027-09'],
  ['breast', '2026-09', '2026-06', 'abnormal', null, '2026-09'],
  ['lung', '2026-09', '2026-06', 'abnormal', null, '2026-09'],
  ['breast', '2026-09', '', 'abnormal', null, '2027-09', 'biennial'],
  ['lung', '2026-09', '', 'abnormal', null, '2027-09'],
  ['dexa', '2026-09', '', 'osteoporosis', 'Sep 2028', '2028-09'],
  ['breast', '2026-10', null, 'normal', 'Oct 2027', '2027-10'],
  ['lung', '2026-10', null, 'normal', 'Oct 2027', '2027-10'],
  ['dexa', '2026-10', null, 'normal', 'Oct 2031', '2031-10'],
] as const)('US-07 AC1j (viii), AC1g, AC1n, US-77 AC9, US-73 AC30, US-17 AC15: %s scan %s, completion %s, %s, due %s', (...[id, last, done, result, month, reminder, variant]) => {
  const empty = createEmptyFile({ deviceId: 'synthetic', now: now.toISOString() });
  const file: RoadmapFile = {
    ...empty, profile: { ...empty.profile, sex: 'female', birthYear: 1958, birthMonth: 1, heightCm: 170 },
    screenings: { ...empty.screenings, ...choices[id],
      ...(variant === 'biennial' && { breastFrequency: 'biennial' }),
      ...(variant === 'outside' && { lungPackYears: 19 }), [`${id}LastDate`]: last, [`${id}Result`]: result,
      ...(done !== null && { [`${id}FollowupStatus`]: 'completed', [`${id}FollowupDate`]: done }) },
  };
  const mine = computeRecordPlan(file, now)!;
  const own = (c: { id: string }) => c.id.startsWith(`screening-${id}-`);
  const full = computePlan(file, now).results.suggestions.find(own);
  const row = mine.suggestions.find(own);
  if (id === 'lung' && done === '2026-05') {
    const sections = screeningForm(68, 'female', choices.lung, 'record');
    const line = (at: Date) => reminderRows(file, at, computeRecordPlan(file, at), sections).firstDue;
    expect.soft(line(now)).toBeUndefined();
    expect.soft(line(new Date(2027, 4, 2))?.id).toBe('lung');
  }
  if (month) {
    expect.soft(full?.description).toContain(month);
    if (variant === 'outside') expect(row).toBeUndefined();
    else expect.soft(id === 'dexa' ? reminderRows(file, now, mine, []).testDates.dexa : row?.description).toContain(month);
  } else if (done) {
    // US-07 AC1j (viii): a later abnormal scan reopens follow-up.
    expect(full?.title).toMatch(/^Organize /);
    expect(row).toBeUndefined();
  } else {
    const title = id === 'breast' ? 'Add your breast follow-up date' : 'Add your follow-up scan date';
    expect([full?.title, row?.title]).toEqual([title, title]);
  }
  expect(computeReminderSchedule(file, now).filter(i => i.category === `screening_${id}`).map(i => i.dueAt))
    .toEqual([`${reminder}-01`]);
});

it.each([
  ['breast', 'mammogram', 68, 30, true],
  ['lung', 'ct', 68, 30, false],
  ['lung', 'ct', 81, 30, false],
  ['lung', 'ct', 68, 19, false],
] as const)('US-13 AC6a (Brad, 2027-01-01): %s %s letter at age %i and %i pack-years follows the card', (id, scanType, age, lungPackYears, offered) => {
  const stamp = now.toISOString();
  const empty = createEmptyFile({ deviceId: 'synthetic', now: stamp });
  const file: RoadmapFile = {
    ...empty, profile: { ...empty.profile, sex: 'female', birthYear: 2026 - age, birthMonth: 1, heightCm: 170 },
    screenings: { ...empty.screenings, ...choices[id], lungPackYears, [`${id}LastDate`]: '2025-10',
      [`${id}Result`]: 'abnormal', [`${id}FollowupStatus`]: 'completed', [`${id}FollowupDate`]: '2026-09' },
  };
  const letter = (day: string) => screeningBox({ screeningType: id, scanType }, { title: 'Scan', day, month: null },
    undefined, undefined, { age, sex: 'female' }, file, stamp, 'normal');
  expect(letter('2026-09-30')).toHaveProperty('line');
  const box = letter('2026-12-10');
  if (!offered) return expect(box).toHaveProperty('line');
  expect(box).toMatchObject({ ticked: true, date: '2026-12-10', result: 'normal' });
  if (box && 'key' in box) expect(writeScreeningDates(file, [box], stamp).written).toBe(1);
});

it.each([
  ['2025-09', '2026-09', '2026-09-05', false],
  ['2025-06', '2026-10', '2026-07-05', false],
  ['2025-09', '2026-09', '2026-10-05', true],
] as const)('US-13 AC6a: mammogram %s, follow-up %s: a letter from %s updates the screening: %s', (last, done, day, offered) => {
  const stamp = now.toISOString();
  const empty = createEmptyFile({ deviceId: 'synthetic', now: stamp });
  const file: RoadmapFile = {
    ...empty, profile: { ...empty.profile, sex: 'female', birthYear: 1964, birthMonth: 1, heightCm: 170 },
    screenings: { ...empty.screenings, ...choices.breast, breastLastDate: last, breastResult: 'abnormal', breastFollowupStatus: 'completed', breastFollowupDate: done },
  };
  for (const result of ['normal', 'abnormal'] as const) {
    const box = screeningBox({ screeningType: 'breast', scanType: 'mammogram' }, { title: 'Scan', day, month: null }, undefined, undefined, { age: 62, sex: 'female' }, file, stamp, result);
    if (offered) expect(box).toMatchObject({ date: day });
    else expect(box).toHaveProperty('line');
  }
});
