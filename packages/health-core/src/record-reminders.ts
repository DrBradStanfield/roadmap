import { computeReminderSchedule, followupKinds, type ReminderScheduleItem } from './reminder-schedule';
import { birthInBounds } from './calc-basic';
import { fileScreeningRows } from './file-inputs';
import { computeRecordPlan, type RecordPlan } from './record-plan';
import { RECORD_SCREENING_ROWS, recordScreeningApplies } from './record-screening';
import { screeningsToInputs } from './screening-inputs';
import { screeningAge } from './screening-rules';
import type { RoadmapFile } from './roadmap-file';

// A supplied plan must be for the same file and moment.
export function recordReminderSchedule(file: RoadmapFile, now: Date, plan: RecordPlan | null = computeRecordPlan(file, now)): ReminderScheduleItem[] {
  const followups = followupKinds(file, now);
  const cards = (plan?.suggestions ?? []).map((s) => s.id);
  const age = screeningAge(birthInBounds(file.profile), now);
  const sex = file.profile.sex ?? undefined;
  const answers = screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), now);
  return computeReminderSchedule(file, now, (item) => {
    if (!item.category.startsWith('screening_')) return true;
    if (followups[item.category]) return false;
    const id = item.category.slice('screening_'.length);
    if (cards.some((c) => c === `screening-${id}` || c.startsWith(`screening-${id}-`))) return true;
    const row = RECORD_SCREENING_ROWS.find((r) => r.id === id);
    return !!row && age !== undefined && recordScreeningApplies(row, age, sex, answers);
  });
}
