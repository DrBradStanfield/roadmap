import { SCREENING_INTERVALS } from './followup-due';
import { followupDateMin, reopenClears, shownColorectalResult } from './colonoscopy-schedule';
import { SCREENING_RANGES } from './screening-inputs';
import { stampInstant } from './merge';
import {
  AGREED_NOT_HAVING, SCREENING_REFS, SCREENING_RULES, asksEachResult, chainKeys, followupStarted, followupStatusKey, keepsQuestions, opensFollowup, readScreening, ruleNotes, ruleOf, ruleTakes,
  intervalClosedBy, intervalQuestion, screeningFollowupInfo, type ScreeningId, type ScreeningRule,
} from './screening-rules';
import { LUNG_PACK_YEARS, type ScreeningInputs } from './types';
import type { MetricType } from './units';

// A disabled choice is shown only while recorded, never pickable.
export interface FormOption { value: string; label: string; disabled?: boolean }

export type FormField =
  // An empty string means unanswered.
  | { kind: 'choice'; key: string; label: string; hint?: string; options: FormOption[]; value: string }
  // New choices use YYYY-MM and never precede `min`.
  | { kind: 'month'; key: string; label: string; value: string; when: 'past' | 'future'; min?: string }
  | { kind: 'number'; key: string; label: string; hint?: string; value: string; min: number; max: number }
  | { kind: 'measurement'; metric: MetricType; label: string; hint?: string | undefined };

export interface FormGroup { id: string; title: string; notes: string[]; fields: FormField[] }

export interface FormSection { id: string; title: string; intro: string; groups: FormGroup[] }

const SELECT: FormOption = { value: '', label: 'Select...' };
export const selectOf = (options: ReadonlyArray<{ value: string; label: string }>): FormOption[] => [SELECT, ...options.map(({ value, label }) => ({ value, label }))];
const noteText = (id: ScreeningId, side: 'below' | 'above') => ruleOf(id).notes.flatMap((n) => ('text' in n && n[side] !== undefined ? [n.text] : []))[0] ?? '';

export const SCREENING_TEXT = {
  title: 'Cancer Screening',
  intro: 'Screening recommendations based on your age and sex. Discuss all screening decisions with your doctor.',
  colorectalEarly: noteText('colorectal', 'below'),
  packYearsLabel: 'Pack-years (packs/day × years smoked)',
  packYearsHint: `Screening recommended if ≥${LUNG_PACK_YEARS} pack-years`,
  psaLabel: 'PSA (ng/mL)',
  psaHint: 'Flagged from 3.0 ng/mL under 70, 6.5 from 70',
  boneTitle: 'Bone Density',
  boneIntro: 'DEXA scans measure bone mineral density to detect osteoporosis. Discuss screening with your doctor.',
} as const;

export const SCREENING_OPTIONS = {
  lung_smoking_history: [SELECT, { value: 'never_smoked', label: 'Never smoked' }, { value: 'former_smoker', label: 'Former smoker' }, { value: 'current_smoker', label: 'Current smoker' }],
  endometrial_abnormal_bleeding: [SELECT, { value: 'no', label: 'No' }, { value: 'yes_reported', label: 'Yes, reported to doctor' }, { value: 'yes_need_to_report', label: 'Yes, need to report to doctor' }],
  followup_status: [SELECT, { value: 'not_organized', label: 'Not yet organized' }, { value: 'scheduled', label: 'Scheduled' }, { value: 'completed', label: 'Completed' }, { value: AGREED_NOT_HAVING, label: 'Not having it (agreed with my doctor)' }],
} satisfies Record<string, FormOption[]>;

export const SCREENING_LABELS = {
  method: 'Screening method',
  frequency: 'Screening frequency',
  lastScreening: 'Date of last screening',
  lastMammogram: 'Date of last mammogram',
  lastLdct: 'Date of last low-dose CT',
  lastDexa: 'Date of last DEXA scan',
  smokingHistory: 'Smoking history',
  lungScreening: 'Screening status',
  prostateDiscussion: 'Discussed prostate screening with your doctor?',
  endometrialDiscussion: 'Discussed endometrial cancer risk at menopause?',
  endometrialBleeding: 'Any abnormal uterine bleeding?',
  result: 'Result',
  dexaScreening: 'DEXA scan status',
} as const;

const FOLLOWUP_INFO = screeningFollowupInfo();

function followupName(type: string, method: string | undefined): string | undefined {
  return FOLLOWUP_INFO[method ? `${type}_${method}` : `${type}_other`]?.followupName;
}

const onlyMethod = (r: ScreeningRule) => r.choice.options.find((o) => o.value !== r.notStarted)!.value;
const LUNG = ruleOf('lung'), DEXA = ruleOf('dexa');
const CANCER = SCREENING_RULES.filter((r) => r.section === 'cancer-screening');

function followupDateLabel(name: string | undefined, status: string): string {
  return status === 'completed' ? `When was the ${name ?? 'follow-up'} completed?` : `When is the ${name ?? 'follow-up'} scheduled?`;
}

function anyScreeningEligible(age: number, sex: string | undefined, scr: ScreeningInputs): boolean {
  return CANCER.some((r) => groupShown(r, age, sex, scr));
}
const groupShown = (r: ScreeningRule, age: number, sex: string | undefined, scr: ScreeningInputs) =>
  ruleTakes(r, r.groupAges, age, sex) || questionsKept(r, age, sex, scr);
const questionsKept = (r: ScreeningRule, age: number, sex: string | undefined, scr: ScreeningInputs) =>
  keepsQuestions(r, age, sex, readScreening(scr, r.choice.key), r.result && readScreening(scr, r.result.key));

// Keep LDCT available below 20 pack-years to close an abnormal result's follow-up
// or pick LDCT again after "Not yet started".
function lungScreeningAsked(scr: ScreeningInputs): boolean {
  return SCREENING_REFS.lungPackYears(scr) || !!scr.lungScreening || !!scr.lungLastDate || !!scr.lungResult;
}

function dexaEligible(age: number, sex: string | undefined): boolean {
  return ruleTakes(DEXA, DEXA.groupAges, age, sex);
}

// Also asked when the answer is saved: the record can move on behind the form.
export const notHavingOffered = (lastDate: string, status: string): boolean => !!lastDate && status !== 'completed';

// Use the plan's age.
export function screeningForm(age: number | undefined, sex: string | undefined, scr: ScreeningInputs, surface: 'full' | 'record' = 'full'): FormSection[] {
  if (age === undefined) return [];
  const str = (key: string) => readScreening(scr, key);
  const choice = (key: string, label: string, options: FormOption[], value = str(key)): FormField => ({ kind: 'choice', key, label, options, value });
  const month = (key: string, label: string, when: 'past' | 'future' = 'past', min = ''): FormField => ({ kind: 'month', key, label, value: str(key), when, ...(min ? { min } : {}) });
  const L = SCREENING_LABELS, O = SCREENING_OPTIONS, X = SCREENING_TEXT;
  const shown = (r: ScreeningRule) => (r.id === 'colorectal' ? shownColorectalResult(scr) : str(r.result!.key));

  const followup = (r: ScreeningRule, method: string): FormField[] => {
    const [, statusKey, dateKey] = chainKeys(r);
    if (!opensFollowup(r, shown(r))) return [];
    if (!statusKey || !dateKey) throw new Error('Follow-up needs status and date fields');
    const name = followupName(r.id, method);
    const status = str(statusKey);
    // Without a last date the answer would not count. Over a completed follow-up it would clear the date of a test that was done.
    const offersNotHaving = notHavingOffered(str(r.dateKey!), status);
    const fields = [choice(statusKey, `${name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Follow-up'} status`, offersNotHaving ? O.followup_status : O.followup_status.filter((o) => o.value !== AGREED_NOT_HAVING))];
    if (status === 'scheduled' || status === 'completed') fields.push(month(dateKey, followupDateLabel(name, status), status === 'scheduled' ? 'future' : 'past', followupDateMin(r, scr)));
    return [...fields, ...intervalQuestion(r, status).map((q) => choice(q.key, q.label, q.options))];
  };
  const resultChain = (r: ScreeningRule, method: string): FormField[] =>
    str(r.dateKey!) ? [choice(r.result!.key, L.result, selectOf(r.result!.options), shown(r)), ...followup(r, method)] : [];
  const started = (r: ScreeningRule, label: string, dateLabel: string): FormField[] => {
    const method = str(r.choice.key);
    const fields = [choice(r.choice.key, label, selectOf(r.choice.options))];
    if (method && method !== r.notStarted) fields.push(month(r.dateKey!, dateLabel), ...resultChain(r, method));
    return fields;
  };
  const asked = (r: ScreeningRule): FormField[] => {
    switch (r.id) {
      case 'colorectal': case 'cervical': return started(r, L.method, L.lastScreening);
      case 'breast': return started(r, L.frequency, L.lastMammogram);
      case 'lung': {
        const fields = [choice('lung_smoking_history', L.smokingHistory, O.lung_smoking_history)];
        if (SCREENING_REFS.lungSmoker(scr)) {
          fields.push({ kind: 'number', key: 'lung_pack_years', label: X.packYearsLabel, hint: X.packYearsHint, value: str('lung_pack_years'), ...SCREENING_RANGES.lung_pack_years });
          if (lungScreeningAsked(scr)) {
            fields.push(choice(r.choice.key, L.lungScreening, selectOf(r.choice.options)));
            if (str(r.choice.key) === onlyMethod(r)) fields.push(month(r.dateKey!, L.lastLdct), ...resultChain(r, onlyMethod(r)));
          }
        }
        return fields;
      }
      case 'prostate': {
        const fieldOnly = surface === 'full' && age >= 80;
        const fields = fieldOnly ? [] : [choice(r.choice.key, L.prostateDiscussion, selectOf(r.choice.options))];
        if (fieldOnly || str(r.choice.key) === 'will_screen') fields.push({ kind: 'measurement', metric: 'psa', label: X.psaLabel, hint: X.psaHint });
        return fields;
      }
      case 'endometrial': return [
        choice(r.choice.key, L.endometrialDiscussion, selectOf(r.choice.options)),
        choice('endometrial_abnormal_bleeding', L.endometrialBleeding, O.endometrial_abnormal_bleeding),
      ];
      case 'dexa': return []; default: { const exhaustive: never = r.id; return exhaustive; }
    }
  };

  const sections: FormSection[] = [];
  if (anyScreeningEligible(age, sex, scr)) {
    const groups: FormGroup[] = [];
    for (const r of CANCER) {
      if (!groupShown(r, age, sex, scr)) continue;
      const fields = ruleTakes(r, r.askAges, age, sex) || questionsKept(r, age, sex, scr) ? asked(r) : [];
      groups.push({ id: r.id, title: r.title, notes: ruleNotes(r, age), fields });
    }
    sections.push({ id: 'cancer-screening', title: X.title, intro: X.intro, groups });
  }

  if (dexaEligible(age, sex)) {
    const method = str(DEXA.choice.key);
    const fields = [choice(DEXA.choice.key, L.dexaScreening, selectOf(DEXA.choice.options))];
    if (method === onlyMethod(DEXA)) {
      fields.push(month(DEXA.dateKey!, L.lastDexa));
      if (str(DEXA.dateKey!)) fields.push(choice(DEXA.result!.key, L.result, selectOf(DEXA.result!.options)));
      fields.push(...followup(DEXA, method));
    }
    sections.push({ id: 'bone-density', title: X.boneTitle, intro: X.boneIntro, groups: [{ id: 'dexa', title: '', notes: [], fields }] });
  }
  return sections;
}

export { readScreening };

// Apply writes in order. An empty string clears a later answer.
export function screeningWrites(scr: ScreeningInputs, key: string, value: string): Array<[string, string]> {
  const writes: Array<[string, string]> = [[key, value]];
  const clear = (...keys: string[]) => { for (const k of keys) if (readScreening(scr, k)) writes.push([k, '']); };
  const byChoice = SCREENING_RULES.find((r) => r.choice.key === key);
  const byResult = SCREENING_RULES.find((r) => r.result?.key === key);
  if (byChoice?.result && byChoice.dateKey) {
    const closes = byChoice.id === 'dexa' ? value !== onlyMethod(byChoice) : value === byChoice.notStarted || value === '';
    clear(...(closes ? [byChoice.dateKey, ...chainKeys(byChoice)] : intervalClosedBy(key, value, readScreening(scr, key))));
  } else if (key === 'lung_smoking_history') {
    if (value === 'never_smoked' || value === '') clear('lung_pack_years', LUNG.choice.key, LUNG.dateKey!, ...chainKeys(LUNG));
  } else if (byResult) {
    if (!opensFollowup(byResult, value)) clear(...chainKeys(byResult).slice(1));
  } else if (key.endsWith('_followup_status')) {
    const r = SCREENING_RULES.find((x) => followupStatusKey(x) === key)!, dateKey = `${r.id}_followup_date`;
    clear(...(!followupStarted(value) ? [dateKey] : []), ...intervalClosedBy(key, value, readScreening(scr, key)));
    // A new follow-up never takes over an earlier one's month, which `screeningsToInputs` hides. The page needs this write; in the file the status has blanked it.
    if (asksEachResult(r) && followupStarted(value) && !followupStarted(readScreening(scr, key))) writes.push([dateKey, '']);
  }
  return [...writes, ...reopenClears(scr, key, value).map((k): [string, string] => [k, ''])];
}

// Twice the longest interval, so an overdue test can be entered. The youngest age asked is above this.
const PAST_YEARS = (2 * Math.max(...Object.values(SCREENING_INTERVALS))) / 12;

export function screeningMonths(when: 'past' | 'future', today: string): string[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const months: string[] = [];
  const [from, to] = when === 'past' ? [year - PAST_YEARS, year] : [year, year + 5];
  for (let y = from; y <= to; y++) {
    for (let m = 1; m <= 12; m++) {
      if (y === year && (when === 'past' ? m > month : m < month)) continue;
      months.push(`${y}-${String(m).padStart(2, '0')}`);
    }
  }
  return months;
}

// Show a full day or a month outside the choices exactly as stored.
// Never rewrite it.
export function screeningMonthChoices(when: 'past' | 'future', today: string, stored = '', min = ''): { months: string[]; extra?: string } {
  const months = screeningMonths(when, today).filter((m) => !min || m >= min);
  return stored && !months.includes(stored) ? { months, extra: stored } : { months };
}

export const sexLabel = (sex: 'male' | 'female'): string => (sex === 'male' ? 'Male' : 'Female');

export const SUPPLEMENT_TEXT = {
  title: 'Supplements',
  intro: 'Track supplements you take regularly.',
} as const;

export interface SupplementLayout {
  order: Array<'taking' | 'cards'>;
  taking: string;
  cards: string;
  add: string;
}

export function supplementLayout(takingCount: number): SupplementLayout {
  return {
    order: ['taking', 'cards'], taking: 'What you take', cards: 'About supplements',
    add: takingCount === 0 ? 'Add a supplement' : 'Add another supplement',
  };
}

export const SUPPLEMENT_DOSE_UNITS = ['mg', 'mcg', 'g', 'IU', 'capsules', 'scoop', 'tablets', 'drops', 'mL', 'billion CFU'] as const;

// Count code points as the iPhone does (`unicodeScalars`).
// Never split a code point or drop an accent from its letter.
export function supplementNameCut(name: string): string {
  const points = Array.from(name);
  let end = Math.min(points.length, 100);
  const combining = (point: string | undefined) => point !== undefined && COMBINING_MARK.test(point);
  if (combining(points[end])) {
    while (end > 0 && combining(points[end - 1])) end--;
    end = Math.max(0, end - 1);
  }
  return points.slice(0, end).join('');
}
const COMBINING_MARK = /^\p{M}$/u;

// Keep the comparison in sync with AddSupplementSheet.nameKey on iPhone.
export function supplementNameKey(name: string): string {
  return name.normalize('NFD').toLowerCase().toUpperCase().normalize('NFD');
}

export function customSupplementKey(name: string): string {
  return `custom_${name.trim().toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')}`;
}

type RecordedSupplement = { supplementKey: string; supplementName: string; status?: string; updatedAt?: string };

export function customSupplementMatch<T extends RecordedSupplement>(name: string, supplements: readonly T[]): T | undefined {
  const typed = supplementNameCut(name.trim()).trim();
  const key = supplementNameKey(typed);
  const named = supplements.filter(s => typeof s.supplementName === 'string' && supplementNameKey(s.supplementName.trim()) === key);
  const active = named.filter(s => s.status === 'active');
  const pool = active.length ? active : named;
  const exact = pool.filter(s => s.supplementName.trim() === typed);
  return newestSupplement(exact.length ? exact : pool);
}

/** The first of the rows changed last. */
export function newestSupplement<T extends { updatedAt?: string }>(rows: readonly T[]): T | undefined {
  // By instant: a stamp may carry an offset, so its text order is not its time order.
  const at = (s: T) => { const t = stampInstant(s.updatedAt); return Number.isNaN(t) ? -Infinity : t; };
  return rows.reduce<T | undefined>((best, s) => !best || at(s) > at(best) ? s : best, undefined);
}

// Adding an active supplement keeps its dose.
export function supplementTaken(name: string, supplements: readonly RecordedSupplement[]): boolean {
  return customSupplementMatch(name, supplements)?.status === 'active';
}

export function takenSupplementNames(supplements: readonly RecordedSupplement[]): string[] {
  return supplements.filter(s => s.status === 'active' && typeof s.supplementName === 'string').map(s => s.supplementName.trim());
}

// Keep a recorded name's own row and spelling, even when stopped.
// A new key must avoid every recorded one.
export function customSupplementAdd(name: string, supplements: readonly RecordedSupplement[]): { supplementKey: string; supplementName: string } {
  const existing = customSupplementMatch(name, supplements);
  if (existing) return { supplementKey: existing.supplementKey, supplementName: existing.supplementName };
  const supplementName = supplementNameCut(name.trim()).trim();
  const base = customSupplementKey(supplementName).slice(0, 100);
  let key = base;
  for (let suffix = 2; supplements.some(s => s.supplementKey === key); suffix++) {
    const ending = `_${suffix}`;
    key = `${base.slice(0, 100 - ending.length)}${ending}`;
  }
  return { supplementKey: key, supplementName };
}
