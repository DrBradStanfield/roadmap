import { addMonths, computeReminderSchedule, followupKinds, type ReminderScheduleItem } from './reminder-schedule';
import { birthInBounds } from './calc-basic';
import { fileScreeningRows } from './file-inputs';
import { computeRecordPlan, type RecordPlan } from './record-plan';
import { RECORD_SCREENING_ROWS, recordScreeningApplies } from './record-screening';
import { screeningsToInputs } from './screening-inputs';
import { screeningAge } from './screening-rules';
import { PSA_RAISED_MONTHS } from './psa-schedule';
import type { RoadmapFile } from './roadmap-file';

// A supplied plan must be for the same file and moment.
export function recordReminderSchedule(file: RoadmapFile, now: Date, plan: RecordPlan | null = computeRecordPlan(file, now)): ReminderScheduleItem[] {
  const followups = followupKinds(file, now);
  const cards = (plan?.suggestions ?? []).map((s) => s.id);
  const age = screeningAge(birthInBounds(file.profile), now);
  const sex = file.profile.sex ?? undefined;
  const answers = screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), now);
  // Dr Brad's rule: a raised PSA keeps the ordinary yearly reminder of a man who chose screening.
  const yearlyPsa = (item: ReminderScheduleItem) => item.category === 'screening_prostate' && followups.screening_prostate?.kind === 'repeat' && answers.prostateDiscussion === 'will_screen';
  return computeReminderSchedule(file, now, (item) => {
    if (!item.category.startsWith('screening_')) return true;
    if (followups[item.category] && !yearlyPsa(item)) return false;
    const id = item.category.slice('screening_'.length);
    if (cards.some((c) => c === `screening-${id}` || c.startsWith(`screening-${id}-`))) return true;
    const row = RECORD_SCREENING_ROWS.find((r) => r.id === id);
    return !!row && age !== undefined && recordScreeningApplies(row, age, sex, answers);
  }).map((item) => (yearlyPsa(item) ? { ...item, dueAt: addMonths(item.dueAt, 12 - PSA_RAISED_MONTHS) } : item));
}
