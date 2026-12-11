// The record's reminder schedule (US-77, Brad 2026-12-10): the iPhone's. The rule lives here, once, so no client
// matches plan cards by id. Read by ios/engine/reminders.ts; the web keeps computeReminderSchedule's default.
import { computeReminderSchedule, followupKinds, type ReminderScheduleItem } from './reminder-schedule';
import { birthInBounds } from './calc-basic';
import { fileScreeningRows } from './file-inputs';
import { computeRecordPlan, type RecordPlan } from './record-plan';
import { RECORD_SCREENING_ROWS, recordScreeningApplies } from './record-screening';
import { screeningsToInputs } from './screening-inputs';
import { screeningAge } from './screening-rules';
import type { RoadmapFile } from './roadmap-file';

/** Whether a plan card belongs to the screening `id`: its routine card (`screening-<id>`) or one of its own
 *  (`screening-<id>-followup`, `-overdue`, `-upcoming`, `-bleeding`). */
function cardOf(cardId: string, id: string): boolean {
  return cardId === `screening-${id}` || cardId.startsWith(`screening-${id}-`);
}

/**
 * health-core's schedule, but a screening reminder is kept only when it is a follow-up (followupKinds), or the record
 * plan shows a card for that screening (its routine, follow-up or raised-PSA card), or the screening is inside the
 * record's ages by its named authority (record-screening.ts). Every other reminder is untouched. `plan`: the record
 * plan for the same file and moment, when the caller already has it; worked out here otherwise.
 */
export function recordReminderSchedule(file: RoadmapFile, now: Date, plan: RecordPlan | null = computeRecordPlan(file, now)): ReminderScheduleItem[] {
  const followups = followupKinds(file, now);
  const cards = (plan?.suggestions ?? []).map((s) => s.id);
  const age = screeningAge(birthInBounds(file.profile), now);
  const sex = file.profile.sex ?? undefined;
  const answers = screeningsToInputs(fileScreeningRows(file.screenings), now);
  return computeReminderSchedule(file, now, (item) => {
    if (!item.category.startsWith('screening_') || followups[item.category]) return true;
    const id = item.category.slice('screening_'.length);
    if (cards.some((c) => cardOf(c, id))) return true;
    const row = RECORD_SCREENING_ROWS.find((r) => r.id === id);
    return !!row && age !== undefined && recordScreeningApplies(row, age, sex, answers);
  });
}
