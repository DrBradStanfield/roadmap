import { addMonths, computeReminderSchedule, followupKinds, type ReminderScheduleItem } from './reminder-schedule';
import { birthInBounds } from './calc-basic';
import { fileScreeningRows } from './file-inputs';
import { getPostFollowupDueDate, getScreeningNextDueDate } from './followup-due';
import { computeRecordPlan, type RecordPlan } from './record-plan';
import { RECORD_SCREENING_ROWS, recordScreeningApplies } from './record-screening';
import { screeningsToInputs } from './screening-inputs';
import { PSA_RAISED_MONTHS } from './psa-schedule';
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

function scheduledRow(category: string) {
  if (category === 'screening_prostate') return 'prostate';
  if (category === 'screening_dexa') return 'dexa';
  return undefined;
}

function firstDue(suggestions: RecordPlan['suggestions'], sections: FormSection[], schedule: ReminderScheduleItem[], today: string) {
  const shown = new Set(sections.flatMap(s => s.groups.map(g => g.id)));
  const due = suggestions.flatMap(({ overdueScreening: d }) => d ? [{ id: d.id, date: localDay(new Date(d.date)) }] : []);
  for (const { category, dueAt } of schedule) {
    const id = scheduledRow(category);
    if (id && dueAt <= today) due.push({ id, date: dueAt });
  }
  const visible = due.filter(d => shown.has(d.id)).sort((a, b) => a.date.localeCompare(b.date));
  const id = visible[0]?.id;
  const name = SCREENING_RULES.find(r => r.id === id)?.reminder?.label;
  return name ? { id, text: `${name} is due${visible.length > 1 ? ` and ${visible.length - 1} more` : ''}` } : undefined;
}

export function reminderTiming(dueAt: string, today: string) {
  const overdue = dueAt <= today;
  return { overdue, dueText: overdue ? 'Due now' : formatReminderDate(dueAt) };
}

export function reminderRows(file: RoadmapFile, now: Date, plan: RecordPlan | null, sections: FormSection[]) {
  // After a raised PSA the full plan asks for a repeat in 3 months, so a yearly date here would contradict it.
  const followups = followupKinds(file, now);
  const { dexaResult, dexaFollowupStatus, dexaFollowupDate, dexaLastDate } = screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), now);
  const reviewed = getPostFollowupDueDate('dexa', 'dexa_scan', dexaResult, dexaFollowupStatus, dexaFollowupDate);
  const nextScan = reviewed && dexaLastDate && dexaFollowupDate!.slice(0, 7) < dexaLastDate.slice(0, 7) ? getScreeningNextDueDate(dexaLastDate, 'dexa_scan') : null;
  const schedule = recordReminderSchedule(file, now, plan).filter(({ category }) => !followups[category])
    .map((item) => (item.category === 'screening_dexa' && nextScan ? { ...item, dueAt: localDay(nextScan) } : item));
  const today = localDay(now);
  const dates: Record<string, string> = {};
  const metrics: Record<string, string[]> = {
    screening_prostate: ['psa'], blood_test_lipids: LIPID_METRICS,
    blood_test_hba1c: ['hba1c'], blood_test_creatinine: ['creatinine'],
  };
  for (const { category, label, dueAt } of schedule) {
    const id = scheduledRow(category);
    const text = `${label} · ${reminderTiming(dueAt, today).dueText}`;
    if (id) dates[id] = text;
    for (const key of metrics[category] ?? []) dates[key] = text;
  }
  return { firstDue: firstDue(plan?.suggestions ?? [], sections, schedule, today), testDates: dates };
}
