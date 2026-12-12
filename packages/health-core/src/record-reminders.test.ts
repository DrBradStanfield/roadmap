// US-77 AC18: the record's reminder gate, stated once in health-core. A screening reminder outside the record's ages
// stays only where the record plan shows that screening's card; a caller that has the plan passes it in. A reminder an
// abnormal or raised result drives is left out (US-77 AC17).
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
    const file = man40({ colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01' });
    const plan = computeRecordPlan(file, NOW)!;
    const carded = { ...plan, suggestions: [...plan.suggestions, { ...plan.suggestions[0], id: 'screening-colorectal-upcoming' }] };
    expect(categories(recordReminderSchedule(file, NOW, carded))).toContain('screening_colorectal');
    expect(categories(recordReminderSchedule(file, NOW, plan))).not.toContain('screening_colorectal');
    expect(categories(recordReminderSchedule(file, NOW, null))).not.toContain('screening_colorectal');
  });

  it('US-77 AC17: leaves out an open follow-up and a raised PSA\'s repeat, inside the record\'s ages too; the web keeps both', () => {
    const man60 = (screenings: Record<string, unknown>, psa?: number): RoadmapFile => {
      const file = baseRecord({ birthYear: 1966, birthMonth: 1 });
      return { ...file, screenings: { ...file.screenings, ...screenings } as RoadmapFile['screenings'],
        measurements: psa === undefined ? file.measurements : [...file.measurements, { ...file.measurements[0], id: 'psa', metricType: 'psa', value: psa, recordedAt: '2026-04-10', createdAt: '2026-04-10T08:00:00Z' }] };
    };
    const followup = man60({ colorectalMethod: 'fit_annual', colorectalLastDate: '2026-09', colorectalResult: 'abnormal', colorectalFollowupStatus: 'not_organized' });
    const raised = man60({ prostateDiscussion: 'will_screen', prostateLastDate: '2026-04' }, 6);
    for (const [file, category] of [[followup, 'screening_colorectal'], [raised, 'screening_prostate']] as const) {
      expect(categories(computeReminderSchedule(file, NOW))).toContain(category);
      expect(categories(recordReminderSchedule(file, NOW))).not.toContain(category);
    }
    // Below 4.0 the routine PSA reminder stays.
    expect(categories(recordReminderSchedule(man60({ prostateDiscussion: 'will_screen', prostateLastDate: '2026-04' }, 1.2), NOW))).toContain('screening_prostate');
  });
});
