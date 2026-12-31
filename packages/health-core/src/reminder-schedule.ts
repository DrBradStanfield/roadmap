/**
 * Send only the reminder label and due date as health information.
 * Labels must never carry results, values or reasoning.
 */
import type { ScreeningInputs } from './types';
import { getPostFollowupDueDate, getScreeningNextDueDate, isSex, SCREENING_FOLLOWUP_INFO } from './types';
import { completedFollowupDue } from './followup-due';
import { AGREED_NOT_HAVING, SCREENING_REFS, followupRuns, opensFollowup, ruleOf, ruleTakes, screeningAge, screeningScheduleLabels, type ScreeningId, type ScreeningRule } from './screening-rules';
import type {
  MeasurementDates,
  MedicationRecord,
  ReminderCategory,
  ReminderGroup,
  ReminderProfile,
} from './reminders';
import {
  BLOOD_TEST_STALE_MONTHS,
  LIPID_METRICS,
  MEDICATION_REVIEW_STALE_MONTHS,
  countsForMedicationReview,
  getCategoryGroup,
  isDeclinedMedicine,
} from './reminders';
import { birthInBounds, knownMinorOf } from './calc-basic';
import { dayOf, localDay } from './merge';
import { ISO_DATE, isCalendarDay, planPsa } from './measurement-history';
import type { RoadmapFile } from './roadmap-file';
import { currentValueRows } from './blood-tests';
import { screeningsToInputs, withPsaMeasurement } from './mappings';
import { fileScreeningRows } from './file-inputs';
import { nextColonoscopyDue, onColonoscopySchedule } from './colonoscopy-schedule';
import { PSA_REPEAT_NAME, psaNextDue, psaRaised, psaRuleHolds } from './psa-schedule';

export interface ReminderScheduleItem {
  category: ReminderCategory;
  group: ReminderGroup;
  label: string;
  /** YYYY-MM-DD. May be in the past when overdue. */
  dueAt: string;
}

export const ANNUAL_CHECKIN_LABEL = 'Annual health check-in';

/**
 * A typed address can be someone else’s inbox. The server checks this list to block arbitrary text.
 * Every emitted label must be listed here.
 */
export const SCHEDULE_LABELS: Record<ReminderCategory, readonly string[]> = {
  ...(screeningScheduleLabels() as Record<Extract<ReminderCategory, `screening_${string}`>, string[]>),
  blood_test_lipids: ['Lipid panel blood test'],
  blood_test_hba1c: ['HbA1c blood test'],
  blood_test_creatinine: ['Creatinine blood test'],
  medication_review: ['Medication review'],
  annual_checkin: [ANNUAL_CHECKIN_LABEL],
};

/**
 * Date-only strings parse at UTC midnight. Local getters lose a day west of Greenwich.
 * setUTCMonth rolls excess days into the next month.
 */
export function addMonths(day: string, months: number): string {
  const date = new Date(day);
  date.setUTCMonth(date.getUTCMonth() + months);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function earliest(...dates: Array<Date | null>): Date | null {
  let min: Date | null = null;
  for (const d of dates) if (d && (!min || d < min)) min = d;
  return min;
}

const FOLLOWUP_CHECKIN_MONTHS = 3;

/** `checkin` is a scheduled follow-up. `repeat` is a PSA repeat. */
export type FollowupKind = 'organize' | 'checkin' | 'repeat';

function followupKindOf(r: ScreeningRule, result: string | undefined, status: string | undefined, lastDate: string | undefined): FollowupKind | null {
  if (!opensFollowup(r, result) || !lastDate) return null;
  if (!status || status === 'not_organized') return 'organize';
  return status === 'scheduled' ? 'checkin' : null;
}

/**
 * Anchor to the last screening month, never today. The iPhone counts 90-day repeats from the due day.
 */
function followupDueDate(r: ScreeningRule, result: string | undefined, status: string | undefined, lastDate: string | undefined): Date | null {
  const kind = followupKindOf(r, result, status, lastDate);
  if (!kind) return null;
  const [year, month] = lastDate!.split('-').map(Number);
  if (!year || !month) return null;
  return new Date(year, month - 1 + (kind === 'organize' ? 0 : FOLLOWUP_CHECKIN_MONTHS));
}

function screeningSchedule(
  profile: ReminderProfile,
  s: ScreeningInputs | undefined,
  items: ReminderScheduleItem[],
): void {
  if (!s) return;
  const { age, sex } = profile;

  const [COLORECTAL, BREAST, CERVICAL, LUNG, PROSTATE, DEXA] =
    (['colorectal', 'breast', 'cervical', 'lung', 'prostate', 'dexa'] as const).map(ruleOf);
  const push = (r: ScreeningRule, method: string | undefined, due: Date | null): void => {
    const { category, label } = r.reminder!;
    const own = r.choice.options.find((o) => o.value === method)?.reminderLabel;
    if (due) items.push({ category, group: getCategoryGroup(category), label: own ?? label, dueAt: localDay(due) });
  };
  const takes = (r: ScreeningRule) => ruleTakes(r, r.cardAges, age, sex);
  // Outside the routine gate only a follow-up is left to remind of (Dr Brad's rule).
  const followupKeeps = (r: ScreeningRule, status: string | undefined, ...answers: [method: string | undefined, lastDate: string | undefined, result: string | undefined]) =>
    status !== AGREED_NOT_HAVING && followupRuns(r, age, sex, ...answers);
  // Outside the routine gate, a completed, dated follow-up sets the reminder alone, as on its card.
  const followupDue = (routine: boolean, after: Date | null, ...others: Array<Date | null>) => (!routine && after) || earliest(after, ...others);

  if ((takes(COLORECTAL) || followupKeeps(COLORECTAL, s.colorectalFollowupStatus, s.colorectalMethod, s.colorectalLastDate, s.colorectalResult))
    && s.colorectalMethod && s.colorectalMethod !== 'not_yet_started') {
    push(COLORECTAL, s.colorectalMethod, onColonoscopySchedule(s) ? nextColonoscopyDue(s) : earliest(
      getScreeningNextDueDate(s.colorectalLastDate, s.colorectalMethod),
      followupDueDate(COLORECTAL, s.colorectalResult, s.colorectalFollowupStatus, s.colorectalLastDate),
    ));
  }

  if (takes(BREAST) && s.breastFrequency && s.breastFrequency !== 'not_yet_started') {
    push(BREAST, s.breastFrequency, earliest(
      getScreeningNextDueDate(s.breastLastDate, s.breastFrequency),
      completedFollowupDue('breast', s.breastFrequency, s.breastResult, s.breastFollowupStatus, s.breastFollowupDate, s.breastLastDate),
      followupDueDate(BREAST, s.breastResult, s.breastFollowupStatus, s.breastLastDate),
    ));
  }

  if ((takes(CERVICAL) || followupKeeps(CERVICAL, s.cervicalFollowupStatus, s.cervicalMethod, s.cervicalLastDate, s.cervicalResult))
    && s.cervicalMethod && s.cervicalMethod !== 'not_yet_started') {
    push(CERVICAL, s.cervicalMethod, followupDue(takes(CERVICAL),
      completedFollowupDue('cervical', s.cervicalMethod, s.cervicalResult, s.cervicalFollowupStatus, s.cervicalFollowupDate, s.cervicalLastDate),
      getScreeningNextDueDate(s.cervicalLastDate, s.cervicalMethod),
      followupDueDate(CERVICAL, s.cervicalResult, s.cervicalFollowupStatus, s.cervicalLastDate),
    ));
  }

  // ACS 2023 sets the 20+ pack-year threshold for smokers.
  // Below 20 or past 80, an abnormal CT keeps its whole follow-up.
  const lungRoutine = takes(LUNG) && SCREENING_REFS.lungPackYears(s);
  if (
    SCREENING_REFS.lungSmoker(s) && (lungRoutine || followupKeeps(LUNG, s.lungFollowupStatus, s.lungScreening, s.lungLastDate, s.lungResult)) &&
    s.lungScreening && s.lungScreening !== 'not_yet_started'
  ) {
    push(LUNG, s.lungScreening, followupDue(lungRoutine,
      completedFollowupDue('lung', s.lungScreening, s.lungResult, s.lungFollowupStatus, s.lungFollowupDate, s.lungLastDate),
      getScreeningNextDueDate(s.lungLastDate, s.lungScreening),
      followupDueDate(LUNG, s.lungResult, s.lungFollowupStatus, s.lungLastDate),
    ));
  }

  if (takes(PROSTATE)) push(PROSTATE, s.prostateDiscussion, psaNextDue(s));

  if (
    takes(DEXA) &&
    s.dexaScreening && s.dexaScreening !== 'not_yet_started' && s.dexaLastDate &&
    s.dexaResult !== 'awaiting'
  ) {
    let due: Date | null;
    if (opensFollowup(DEXA, s.dexaResult)) {
      const reviewed = getPostFollowupDueDate('dexa', 'dexa_scan', s.dexaResult, s.dexaFollowupStatus, s.dexaFollowupDate);
      const fromScan = getScreeningNextDueDate(s.dexaLastDate, 'dexa_scan');
      const reviewIsOlder = !!reviewed && s.dexaFollowupDate!.slice(0, 7) < s.dexaLastDate.slice(0, 7);
      due = reviewed ? (reviewIsOlder ? fromScan : reviewed)
        : earliest(fromScan, followupDueDate(DEXA, s.dexaResult, s.dexaFollowupStatus, s.dexaLastDate));
    } else {
      due = getScreeningNextDueDate(s.dexaLastDate, s.dexaResult === 'osteopenia' ? 'dexa_osteopenia' : 'dexa_normal');
    }
    push(DEXA, s.dexaScreening, due);
  }
}

function bloodTestSchedule(measurementDates: MeasurementDates, items: ReminderScheduleItem[]): void {
  const tests: Array<{ category: ReminderCategory; label: string; lastDate: string | undefined }> = [
    {
      category: 'blood_test_lipids',
      label: 'Lipid panel blood test',
      lastDate: LIPID_METRICS.map((m) => measurementDates[m]).filter(Boolean).sort().pop(),
    },
    { category: 'blood_test_hba1c', label: 'HbA1c blood test', lastDate: measurementDates['hba1c'] },
    { category: 'blood_test_creatinine', label: 'Creatinine blood test', lastDate: measurementDates['creatinine'] },
  ];
  for (const t of tests) {
    if (!t.lastDate) continue;
    items.push({
      category: t.category,
      group: 'blood_test',
      label: t.label,
      dueAt: addMonths(t.lastDate, BLOOD_TEST_STALE_MONTHS),
    });
  }
}

// Never infer or persist a review from an unknown date.
function medicationSchedule(medications: MedicationRecord[], items: ReminderScheduleItem[], today: string): void {
  const dues = medications.filter(countsForMedicationReview).flatMap((m) => {
    const day = typeof m.updatedAt === 'string' ? dayOf(m.updatedAt) : '';
    if (!isCalendarDay(day)) return [];
    let years = 1;
    while (isDeclinedMedicine(m) && addMonths(day, MEDICATION_REVIEW_STALE_MONTHS * years) < today) years++;
    return [addMonths(day, MEDICATION_REVIEW_STALE_MONTHS * years)];
  }).sort();
  if (!dues[0]) return;
  items.push({
    category: 'medication_review',
    group: 'medication_review',
    label: 'Medication review',
    dueAt: dues[0],
  });
}

// Use age as of today. Include future dates because the server lacks the health data to compute them.
export function computeNextDueDates(
  profile: ReminderProfile,
  screenings: ScreeningInputs | undefined,
  measurementDates: MeasurementDates,
  medications: MedicationRecord[],
  /** UTC day (YYYY-MM-DD). Without it a declined medicine’s review can fall in the past. */
  today = '',
): ReminderScheduleItem[] {
  const items: ReminderScheduleItem[] = [];
  screeningSchedule(profile, screenings, items);
  bloodTestSchedule(measurementDates, items);
  medicationSchedule(medications, items, today);
  return items;
}

// Apply keep before Dr Brad’s annual check-in rule. It covers missing birth years too.
// Known minors get no reminders, including the annual check-in.
export function computeReminderSchedule(file: RoadmapFile, now: Date, keep: (item: ReminderScheduleItem) => boolean = () => true): ReminderScheduleItem[] {
  if (knownMinorOf(file.profile, now)) return [];
  const disabled = disabledCategories(file);
  const items = computeItemsFromFile(file, now).filter((item) => !disabled.has(item.category) && keep(item));
  // One malformed due date can make the server reject the whole schedule.
  const valid = items.filter((item) => ISO_DATE.test(item.dueAt));

  const horizon = addMonths(dayOf(now.toISOString()), 12);
  if (!valid.some((item) => item.dueAt <= horizon)) {
    valid.push({
      category: 'annual_checkin',
      group: 'annual',
      label: ANNUAL_CHECKIN_LABEL,
      dueAt: horizon,
    });
  }
  return valid;
}

function ageSexOf(file: RoadmapFile, now: Date): { age: number; sex: 'male' | 'female' | undefined } | null {
  const age = screeningAge(birthInBounds(file.profile, now), now);
  if (age === undefined) return null;
  const sex = isSex(file.profile.sex) ? file.profile.sex : undefined;
  return { age, sex };
}

function computeItemsFromFile(file: RoadmapFile, now: Date): ReminderScheduleItem[] {
  if (!file.profile.birthYear) return [];
  const person = ageSexOf(file, now);

  const measurementDates: MeasurementDates = {};
  for (const m of currentValueRows(file)) {
    // Drop invalid calendar dates so a bad string cannot beat a valid earlier date.
    const day = (m.recordedAt || '').slice(0, 10);
    if (!isCalendarDay(day)) continue;
    const prev = measurementDates[m.metricType];
    if (!prev || day > prev) measurementDates[m.metricType] = day;
  }

  const medications: MedicationRecord[] = file.medications.filter((m) => typeof m.drugName === 'string').map((m) => ({
    medicationKey: m.medicationKey,
    drugName: m.drugName,
    updatedAt: m.updatedAt,
  }));

  return computeNextDueDates(person ?? { age: 0 }, person ? fileScreenings(file, now) : undefined, measurementDates, medications, dayOf(now.toISOString()));
}

function fileScreenings(file: RoadmapFile, now: Date): ScreeningInputs {
  const answers = screeningsToInputs(fileScreeningRows(file.screenings, file.screeningHistory), now);
  return withPsaMeasurement(answers, planPsa(currentValueRows(file), now, answers, file.profile), file.profile, now);
}

/**
 * Follow-up names and kinds are for the iPhone list and notifications only.
 * Never include them in the pushed schedule.
 */
export function followupKinds(file: RoadmapFile, now: Date): Partial<Record<ReminderCategory, { kind: FollowupKind; name: string }>> {
  const s = fileScreenings(file, now);
  const kinds: Partial<Record<ReminderCategory, { kind: FollowupKind; name: string }>> = {};
  const rows: Array<[ScreeningId, string | undefined, string | undefined, string | undefined, string | undefined]> = [
    ['colorectal', s.colorectalMethod, s.colorectalResult, s.colorectalFollowupStatus, s.colorectalLastDate],
    ['breast', s.breastFrequency, s.breastResult, s.breastFollowupStatus, s.breastLastDate],
    ['cervical', s.cervicalMethod, s.cervicalResult, s.cervicalFollowupStatus, s.cervicalLastDate],
    ['lung', s.lungScreening, s.lungResult, s.lungFollowupStatus, s.lungLastDate],
    ['dexa', 'dexa_scan', s.dexaResult, s.dexaFollowupStatus, s.dexaLastDate],
  ];
  for (const [type, method, result, status, lastDate] of rows) {
    const kind = followupKindOf(ruleOf(type), result, status, lastDate);
    const info = SCREENING_FOLLOWUP_INFO[method ? `${type}_${method}` : `${type}_other`];
    if (kind) kinds[`screening_${type}` as ReminderCategory] = { kind, name: info?.followupName ?? 'follow-up' };
  }
  const person = ageSexOf(file, now);
  const prostate = ruleOf('prostate');
  if (person && ruleTakes(prostate, prostate.cardAges, person.age, person.sex) && psaRuleHolds(s) && psaNextDue(s)) kinds.screening_prostate = { kind: 'repeat', name: psaRaised(s) ? PSA_REPEAT_NAME : prostate.reminder!.label };
  return kinds;
}

function disabledCategories(file: RoadmapFile): Set<string> {
  return new Set(file.reminderPreferences.filter((p) => !p.enabled).map((p) => p.category));
}
