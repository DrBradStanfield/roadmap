// US-77 AC18, US-25 AC12: the reminders door gives the same answer through health-core's recordReminderSchedule as
// through the engine's own gate it replaced, for every fixture record, with and without first-seen days.
import { describe, expect, it } from 'vitest';
import { phoneReminders, recordSchedule as oldSchedule } from './reminders';
import { newRecord } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { computeRecordPlan } from '../../packages/health-core/src/record-plan';
import { recordReminderSchedule } from '../../packages/health-core/src/record-reminders';
import { recordGoldenRecords, recordGrid } from '../../packages/health-core/src/record-plan.fixtures';
import { migrateFile } from '../../packages/health-core/src/migrate';

const NOW = '2026-10-15T08:00:00.000';
const at = new Date(NOW);

function person(sex: 'male' | 'female' | undefined, birthYear: number, screenings: Record<string, unknown>, psa?: number): RoadmapFile {
  const file = newRecord(NOW, 'phone', 'en-NZ', 'UTC');
  return {
    ...file,
    profile: { ...file.profile, sex, birthYear, birthMonth: 1, heightCm: 170 },
    screenings: { ...file.screenings, ...screenings } as RoadmapFile['screenings'],
    measurements: psa === undefined ? [] : [{ id: 'psa', metricType: 'psa', value: psa, recordedAt: '2026-04-10T00:00:00.000Z', createdAt: '2026-04-10T00:00:00.000Z', status: 'active' } as RoadmapFile['measurements'][number]],
  };
}

const SCREENINGS: Array<Record<string, unknown>> = [
  {},
  { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-01' },
  { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-09', colorectalResult: 'abnormal', colorectalFollowupStatus: 'not_organized' },
  { colorectalMethod: 'fit_annual', colorectalLastDate: '2024-01', colorectalResult: 'abnormal', colorectalFollowupStatus: 'completed', colorectalFollowupDate: '2024-03' },
  { colorectalMethod: 'colonoscopy_10yr', colorectalLastDate: '2019-03' },
  { dexaScreening: 'dexa_scan', dexaLastDate: '2021-05', dexaResult: 'normal' },
  { dexaScreening: 'dexa_scan', dexaLastDate: '2024-01', dexaResult: 'osteoporosis', dexaFollowupStatus: 'completed', dexaFollowupDate: '2024-03' },
  { breastFrequency: 'annual', breastLastDate: '2025-02', cervicalMethod: 'pap_every_3yr', cervicalLastDate: '2023-02', prostateDiscussion: 'will_screen' },
  { lungSmokingHistory: 'former_smoker', lungPackYears: 30, lungScreening: 'annual_ldct', lungLastDate: '2026-02' },
];

const RECORDS: Array<[string, RoadmapFile]> = [
  ...Object.entries(recordGoldenRecords()).map(([n, raw]): [string, RoadmapFile] => [n, migrateFile(raw, { deviceId: 'g', now: at.toISOString() })]),
  ...recordGrid(),
  ...([1986, 1971, 1966, 1958, 1954, 1940] as const).flatMap((year) => (['male', 'female', undefined] as const).flatMap((sex) =>
    SCREENINGS.flatMap((s, i) => [undefined, 1.2, 6].map((psa): [string, RoadmapFile] => [`${sex} ${year} #${i} psa ${psa}`, person(sex, year, s, psa)])))),
];

describe('the reminders door is unchanged by the health-core gate (US-77 AC18)', () => {
  it('covers routine, follow-up and left-out screening reminders', () => {
    const kept = (schedule: typeof oldSchedule) => RECORDS.flatMap(([, f]) => schedule(f, at).map((i) => i.category));
    expect(new Set(kept(oldSchedule)).size).toBeGreaterThan(5);
    expect(RECORDS.some(([, f]) => recordReminderSchedule(f, at).length > 0)).toBe(true);
  });

  it.each(RECORDS)('%s', (_name, file) => {
    for (const seen of [undefined, {}, { 'screening_colorectal:organize:2026-09-01': '2026-10-01' }]) {
      expect(phoneReminders(file, at, undefined, seen)).toEqual(phoneReminders(file, at, undefined, seen, oldSchedule));
    }
    expect(recordReminderSchedule(file, at, computeRecordPlan(file, at))).toEqual(oldSchedule(file, at));
  });
});
