// US-07 AC1p: the website's card for an abnormal result with no follow-up answer is not in the iPhone's My health or reminders.
import { expect, it } from 'vitest';
import { createEmptyFile, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { saveRecordScreening } from '../../packages/health-core/src/record-writes';
import { screenJson } from './entry';
import { phoneReminders } from './reminders';

it('US-07 AC1p: the iPhone shows no card for it', () => {
  const now = '2026-12-29T12:00:00.000Z', empty = createEmptyFile({ deviceId: 'd', now });
  const file = [['breast_frequency', 'annual'], ['breast_last_date', '2026-06'], ['breast_result', 'abnormal'], ['dexa_screening', 'dexa_scan'], ['dexa_last_date', '2026-06'], ['dexa_result', 'osteoporosis']]
    .reduce<RoadmapFile>((f, [key, value]) => saveRecordScreening(f, key, value, now), { ...empty, profile: { ...empty.profile, sex: 'female', birthYear: 1960, birthMonth: 1, heightCm: 165 } });
  const screen = JSON.parse(screenJson(JSON.stringify(file), now, 'd'));
  expect(screen.plan.topics.sections.length).toBeGreaterThan(0);
  expect(screen.plan.topics.screenings.filter((g: { group: string }) => ['breast', 'dexa'].includes(g.group))).toEqual([]);
  expect(JSON.stringify([screen, phoneReminders(file, new Date(now))])).not.toMatch(/Add what happened after|booked or done/);
});
