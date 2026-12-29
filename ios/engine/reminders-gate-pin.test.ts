// US-77 AC18, US-25 AC12: the reminders door gives the same answer through health-core's recordReminderSchedule as
// through the engine's own gate it replaced, for every fixture record, with and without first-seen days. The old gate
// is kept below as it stood in ios/engine/reminders.ts (recordSchedule), as the reference, but for US-77 AC17: an open
// follow-up or a raised PSA's repeat is left out, no longer kept. A man who will screen gets, after a raised PSA, the
// reminder the same record gives with a PSA of 2.9 (Brad 2026-12-30).
import { describe, expect, it } from 'vitest';
import { phoneReminders } from './reminders';
import { newRecord } from './my-data';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { computeRecordPlan } from '../../packages/health-core/src/record-plan';
import { recordReminderSchedule } from '../../packages/health-core/src/record-reminders';
import { recordGoldenRecords, recordGrid } from '../../packages/health-core/src/record-plan.fixtures';
import { migrateFile } from '../../packages/health-core/src/migrate';
import { computeReminderSchedule, followupKinds, type ReminderScheduleItem } from '../../packages/health-core/src/reminder-schedule';
import { birthInBounds } from '../../packages/health-core/src/calc-basic';
import { fileScreeningRows } from '../../packages/health-core/src/file-inputs';
import { RECORD_SCREENING_ROWS, recordScreeningApplies } from '../../packages/health-core/src/record-screening';
import { screeningsToInputs } from '../../packages/health-core/src/screening-inputs';
import { screeningAge } from '../../packages/health-core/src/screening-rules';

/** The engine's gate before it moved to health-core, verbatim but for US-77 AC17's follow-up line. */
function oldSchedule(record: RoadmapFile, now: Date): ReminderScheduleItem[] {
  const file = record.screenings.prostateDiscussion !== 'will_screen' ? record
    : { ...record, measurements: record.measurements.map((m) => (m.metricType === 'psa' && m.value >= 3 ? { ...m, value: 2.9 } : m)) };
  const followups = followupKinds(file, now);
  const cards = (computeRecordPlan(file, now)?.suggestions ?? []).map((s) => s.id);
  const age = screeningAge(birthInBounds(file.profile), now);
  const sex = file.profile.sex ?? undefined;
  const answers = screeningsToInputs(fileScreeningRows(file.screenings), now);
  return computeReminderSchedule(file, now, (item) => {
    if (!item.category.startsWith('screening_')) return true;
    if (followups[item.category]) return false;
    const id = item.category.slice('screening_'.length);
    if (cards.some((c) => c === `screening-${id}` || c.startsWith(`screening-${id}-`))) return true;
    const row = RECORD_SCREENING_ROWS.find((r) => r.id === id);
    return !!row && age !== undefined && recordScreeningApplies(row, age, sex, answers);
  });
}

const NOW = '2026-10-15T08:00:00.000';
const at = new Date(NOW);

function person(sex: 'male' | 'female' | undefined, birthYear: number, screenings: Record<string, unknown>, psa?: number, birthMonth = 1): RoadmapFile {
  const file = newRecord(NOW, 'phone', 'en-NZ', 'UTC');
  return {
    ...file,
    profile: { ...file.profile, sex, birthYear, birthMonth, heightCm: 170 },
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
  // The authorities' boundary ages (45, 50, 65, 69/70, 75, 80) and a year either side, each born the month before
  // `now`'s (birthday passed), its month (birthday this month, counted as reached) and the month after (not yet).
  ...[44, 45, 46, 49, 50, 51, 64, 65, 66, 69, 70, 71, 74, 75, 76, 79, 80, 81].flatMap((age) => [9, 10, 11].flatMap((month) =>
    (['male', 'female', undefined] as const).flatMap((sex) => SCREENINGS.map((s, i): [string, RoadmapFile] =>
      [`${sex} ${age} in ${month}/${2026 - age} #${i}`, person(sex, 2026 - age, s, undefined, month)])))),
];

describe('the reminders door is unchanged by the health-core gate (US-77 AC18)', () => {
  it('the records hold an open follow-up left out (US-77 AC17), a routine screening reminder kept and one left out', () => {
    const screening = (items: Array<{ category: string }>) => items.map((i) => i.category).filter((c) => c.startsWith('screening_'));
    const followupOpen = RECORDS.some(([, f]) => Object.keys(followupKinds(f, at)).length > 0);
    const followupKept = RECORDS.some(([, f]) => {
      const open = Object.keys(followupKinds(f, at));
      return open.length > 0 && screening(recordReminderSchedule(f, at)).some((c) => open.includes(c) && !(c === 'screening_prostate' && f.screenings.prostateDiscussion === 'will_screen'));
    });
    const routineKept = RECORDS.some(([, f]) => screening(recordReminderSchedule(f, at)).some((c) => !(c in followupKinds(f, at))));
    const leftOut = RECORDS.some(([, f]) => screening(computeReminderSchedule(f, at)).some((c) => !screening(recordReminderSchedule(f, at)).includes(c)));
    expect({ followupOpen, followupKept, routineKept, leftOut }).toEqual({ followupOpen: true, followupKept: false, routineKept: true, leftOut: true });
  });

  it.each(RECORDS)('%s', (_name, file) => {
    for (const seen of [false, true]) {
      expect(phoneReminders(file, at, undefined, seen)).toEqual(phoneReminders(file, at, undefined, seen, oldSchedule));
    }
    expect(recordReminderSchedule(file, at)).toEqual(oldSchedule(file, at));
    expect(recordReminderSchedule(file, at, computeRecordPlan(file, at))).toEqual(oldSchedule(file, at));
  });
});
