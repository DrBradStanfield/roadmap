// US-77 AC18: the record's reminder gate, stated once in health-core. A screening reminder outside the record's ages
// stays only where the record plan shows that screening's card; a caller that has the plan passes it in.
import { describe, expect, it } from 'vitest';
import { baseRecord } from './record-plan.fixtures';
import { computeRecordPlan } from './record-plan';
import { recordReminderSchedule } from './record-reminders';
import { computeReminderSchedule } from './reminder-schedule';
import type { RoadmapFile } from './roadmap-file';

const NOW = new Date('2026-10-15T08:00:00.000');
const man40 = (screenings: Record<string, unknown>): RoadmapFile => {
  const file = baseRecord({ birthYear: 1986, birthMonth: 1 });
  return { ...file, screenings: { ...file.screenings, ...screenings } as RoadmapFile['screenings'] };
};
const categories = (items: Array<{ category: string }>) => items.map((i) => i.category);

describe('recordReminderSchedule (US-77 AC18)', () => {
  it('leaves out a routine screening reminder outside the record\'s ages that the web schedule keeps', () => {
    const file = man40({ colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01' });
    expect(categories(computeReminderSchedule(file, NOW))).toContain('screening_colorectal');
    expect(categories(recordReminderSchedule(file, NOW))).not.toContain('screening_colorectal');
    expect(categories(recordReminderSchedule(file, NOW))).toContain('annual_checkin');
  });

  it('keeps it where the plan passed in shows that screening\'s card, and only then', () => {
    const file = man40({ colorectalMethod: 'fit_annual', colorectalLastDate: '2024-01', colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2024-03' });
    const plan = computeRecordPlan(file, NOW);
    expect(plan?.suggestions.map((s) => s.id)).toContain('screening-colorectal-followup');
    expect(categories(recordReminderSchedule(file, NOW, plan))).toContain('screening_colorectal');
    expect(categories(recordReminderSchedule(file, NOW))).toContain('screening_colorectal');
    expect(categories(recordReminderSchedule(file, NOW, null))).not.toContain('screening_colorectal');
  });

  it('keeps an open follow-up whatever the plan', () => {
    const file = man40({ colorectalMethod: 'fit_annual', colorectalLastDate: '2026-09', colorectalResult: 'abnormal', colorectalFollowupStatus: 'not_organized' });
    expect(categories(recordReminderSchedule(file, NOW, null))).toContain('screening_colorectal');
  });
});
