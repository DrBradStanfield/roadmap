import { computeReminderSchedule, followupKinds, type ReminderScheduleItem } from './reminder-schedule';
import { birthInBounds } from './calc-basic';
import { fileScreeningRows } from './file-inputs';
import { computeRecordPlan, type RecordPlan } from './record-plan';
import { RECORD_SCREENING_ROWS, recordScreeningApplies } from './record-screening';
import { screeningsToInputs } from './screening-inputs';
import { SCREENING_RULES, screeningAge } from './screening-rules';
import { formatReminderDate, LIPID_METRICS } from './reminders';
import { localDay } from './merge';
import type { FormSection } from './input-form';
import type { RoadmapFile } from './roadmap-file';

// A supplied plan must be for the same file and moment.
export function recordReminderSchedule(file: RoadmapFile, now: Date, plan: RecordPlan | null = computeRecordPlan(file, now)): ReminderScheduleItem[] {
  const followups = followupKinds(file, now);
  const cards = (plan?.suggestions ?? []).map((s) => s.id);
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

export function firstDue(suggestions: RecordPlan['suggestions'], sections: FormSection[]) {
  const shown = new Set(sections.flatMap(s => s.groups.map(g => g.id)));
  const due = suggestions.flatMap(({ overdueScreening: d }) => d && shown.has(d.id) ? [d] : [])
    .sort((a, b) => a.date - b.date);
  const id = due[0]?.id;
  const name = SCREENING_RULES.find(r => r.id === id)?.reminder?.label;
  return name ? { id, text: `${name} is due${due.length > 1 ? ` and ${due.length - 1} more` : ''}` } : undefined;
}

export function reminderTiming(dueAt: string, today: string) {
  const overdue = dueAt <= today;
  return { overdue, dueText: overdue ? 'Due now' : formatReminderDate(dueAt) };
}

export function testDates(file: RoadmapFile, now: Date, plan: RecordPlan | null) {
  const today = localDay(now);
  const dates: Record<string, string> = {};
  const metrics: Record<string, string[]> = {
    screening_prostate: ['psa'], blood_test_lipids: LIPID_METRICS,
    blood_test_hba1c: ['hba1c'], blood_test_creatinine: ['creatinine'],
  };
  for (const { category, label, dueAt } of recordReminderSchedule(file, now, plan)) {
    for (const key of metrics[category] ?? []) dates[key] = `${label} · ${reminderTiming(dueAt, today).dueText}`;
  }
  return dates;
}
