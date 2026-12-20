/**
 * The input form's medication, screening and supplement questions as data:
 * what each asks, its options, its hint, when it shows, and what an answer
 * writes (US-06, US-25 AC8). The web form (InputPanel.tsx) takes its words,
 * options and write rules from here, and the iPhone app's My data tab renders
 * these descriptions natively, so a change made here reaches both, and no
 * clinical wording is typed twice (ios/architecture.md D4).
 *
 * Pure: no DOM, no React. Every text below is the web form's own, moved here
 * word for word.
 */
import { followupDateMin, reopenClears, shownColorectalResult } from './colonoscopy-schedule';
import { SCREENING_RANGES } from './screening-inputs';
import { stampInstant } from './merge';
import {
  SCREENING_REFS, SCREENING_RULES, chainKeys, inAges, opensFollowup, ruleNotes, ruleOf, ruleTakes,
  intervalClosedBy, intervalQuestion, screeningFollowupInfo, type ScreeningId, type ScreeningRule,
} from './screening-rules';
import { LUNG_PACK_YEARS, type ScreeningInputs } from './types';
import type { MetricType } from './units';

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

/** One choice. `disabled`: shown only while it is the recorded value, never pickable. */
export interface FormOption { value: string; label: string; disabled?: boolean }

export type FormField =
  /** Pick one. `value` '' is unanswered. */
  | { kind: 'choice'; key: string; label: string; hint?: string; options: FormOption[]; value: string }
  /** A month, YYYY-MM: in the last ten years (`past`) or the next five (`future`), and never before `min` when set. */
  | { kind: 'month'; key: string; label: string; value: string; when: 'past' | 'future'; min?: string }
  /** A whole number. */
  | { kind: 'number'; key: string; label: string; hint?: string; value: string; min: number; max: number }
  /** A dated clinical value (PSA): the form asks for it, the record keeps it as a measurement. */
  | { kind: 'measurement'; metric: MetricType; label: string; hint?: string };

/** A block of questions under one heading. `notes` are the form's guidance lines. */
export interface FormGroup { id: string; title: string; notes: string[]; fields: FormField[] }

/** A card of the form: its title, its lead paragraph and its groups. */
export interface FormSection { id: string; title: string; intro: string; groups: FormGroup[] }

// ---------------------------------------------------------------------------
// Screenings (cancer screening and bone density)
// ---------------------------------------------------------------------------

const SELECT: FormOption = { value: '', label: 'Select...' };
/** A table list as a select's options, Select... first (it clears the answer). */
export const selectOf = (options: ReadonlyArray<{ value: string; label: string }>): FormOption[] => [SELECT, ...options.map(({ value, label }) => ({ value, label }))];
/** A row's fixed note: the one shown below, or above, an age. */
const noteText = (id: ScreeningId, side: 'below' | 'above') => ruleOf(id).notes.flatMap((n) => ('text' in n && n[side] !== undefined ? [n.text] : []))[0] ?? '';

/** The form's own words. Its notes are the table's (SCREENING_RULES, SCREENING_REFS): the web draws the colorectal
 *  early-start note as a notice, so it reads it here. */
export const SCREENING_TEXT = {
  title: 'Cancer Screening',
  intro: 'Screening recommendations based on your age and sex. Discuss all screening decisions with your doctor.',
  colorectalEarly: noteText('colorectal', 'below'),
  packYearsLabel: 'Pack-years (packs/day × years smoked)',
  packYearsHint: `Screening recommended if ≥${LUNG_PACK_YEARS} pack-years`,
  psaLabel: 'PSA (ng/mL)',
  psaHint: 'Normal: <4.0 ng/mL',
  boneTitle: 'Bone Density',
  boneIntro: 'DEXA scans measure bone mineral density to detect osteoporosis. Discuss screening with your doctor.',
} as const;

/** The form's own option lists; the table's choices and results are built from the table where asked. */
export const SCREENING_OPTIONS = {
  lung_smoking_history: [SELECT, { value: 'never_smoked', label: 'Never smoked' }, { value: 'former_smoker', label: 'Former smoker' }, { value: 'current_smoker', label: 'Current smoker' }],
  endometrial_abnormal_bleeding: [SELECT, { value: 'no', label: 'No' }, { value: 'yes_reported', label: 'Yes, reported to doctor' }, { value: 'yes_need_to_report', label: 'Yes, need to report to doctor' }],
  followup_status: [SELECT, { value: 'not_organized', label: 'Not yet organized' }, { value: 'scheduled', label: 'Scheduled' }, { value: 'completed', label: 'Completed' }],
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

/** The follow-up's name, from its type and method (the table's follow-ups). */
function followupName(type: string, method: string | undefined): string | undefined {
  return FOLLOWUP_INFO[method ? `${type}_${method}` : `${type}_other`]?.followupName;
}

/** A row's one started method (lung's LDCT, DEXA's scan): only that answer opens its date. */
const onlyMethod = (r: ScreeningRule) => r.choice.options.find((o) => o.value !== r.notStarted)!.value;
const LUNG = ruleOf('lung'), DEXA = ruleOf('dexa');
const CANCER = SCREENING_RULES.filter((r) => r.section === 'cancer-screening');

/** The follow-up date's question: when it was done, or when it is booked. */
function followupDateLabel(name: string | undefined, status: string): string {
  return status === 'completed' ? `When was the ${name ?? 'follow-up'} completed?` : `When is the ${name ?? 'follow-up'} scheduled?`;
}

/** Whether the cancer section shows: only when one of its groups does (US-07 AC1k). */
function anyScreeningEligible(age: number, sex: string | undefined, scr: ScreeningInputs): boolean {
  return CANCER.some((r) => groupShown(r, age, sex, scr));
}
/** Whether a cancer group shows. Lung's stays past 80 while it holds an answer, its questions with it (US-07 AC1g). */
const groupShown = (r: ScreeningRule, age: number, sex: string | undefined, scr: ScreeningInputs) =>
  r.id === 'lung' ? lungGroupShown(age, scr) : ruleTakes(r, r.groupAges, age, sex);

/**
 * The LDCT question opens at 20 pack-years, or once it has any answer (or LDCT data is recorded),
 * so an abnormal result's follow-up can be closed below 20, and "Not yet started" below 20 keeps
 * the question to pick LDCT again (US-07 AC1f).
 */
function lungScreeningAsked(scr: ScreeningInputs): boolean {
  return SCREENING_REFS.lungPackYears(scr) || !!scr.lungScreening || !!scr.lungLastDate || !!scr.lungResult;
}

/**
 * The lung questions show from 50 to 80, and past 80 for an abnormal CT or any stored LDCT answer, so the
 * follow-up can be closed and a changed answer put back (US-07 AC1g).
 */
function lungGroupShown(age: number, scr: ScreeningInputs): boolean {
  return inAges(LUNG.groupAges, age, undefined, !!scr.lungScreening || scr.lungResult === 'abnormal');
}

/** DEXA applies to women from 50 and men from 60. */
function dexaEligible(age: number, sex: string | undefined): boolean {
  return ruleTakes(DEXA, DEXA.groupAges, age, sex);
}

/**
 * The screening cards, as the web form shows them: ScreeningQuestions and BoneDensity render their
 * groups and questions from here. `age` is the plan's; without one, no card shows.
 */
export function screeningForm(age: number | undefined, sex: string | undefined, scr: ScreeningInputs): FormSection[] {
  if (age === undefined) return [];
  const str = (key: string) => readScreening(scr, key);
  const choice = (key: string, label: string, options: FormOption[], value = str(key)): FormField => ({ kind: 'choice', key, label, options, value });
  const month = (key: string, label: string, when: 'past' | 'future' = 'past', min = ''): FormField => ({ kind: 'month', key, label, value: str(key), when, ...(min ? { min } : {}) });
  const L = SCREENING_LABELS, O = SCREENING_OPTIONS, X = SCREENING_TEXT;
  const shown = (r: ScreeningRule) => (r.id === 'colorectal' ? shownColorectalResult(scr) : str(r.result!.key)); // US-07 AC1j

  /** The follow-up's status, then its date once booked or done: shown while the shown result opens it. */
  const followup = (r: ScreeningRule, method: string): FormField[] => {
    const [, statusKey, dateKey] = chainKeys(r);
    if (!opensFollowup(r, shown(r))) return [];
    const name = followupName(r.id, method);
    const status = str(statusKey);
    const fields = [choice(statusKey, `${name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Follow-up'} status`, O.followup_status)];
    if (status === 'scheduled' || status === 'completed') fields.push(month(dateKey, followupDateLabel(name, status), status === 'scheduled' ? 'future' : 'past', followupDateMin(r.id, scr)));
    return [...fields, ...intervalQuestion(r, status).map((q) => choice(q.key, q.label, q.options))]; // US-07 AC1j
  };
  /** The result, then its follow-up: shown once the last screening has a date. */
  const resultChain = (r: ScreeningRule, method: string): FormField[] =>
    str(r.dateKey!) ? [choice(r.result!.key, L.result, selectOf(r.result!.options), shown(r)), ...followup(r, method)] : [];
  /** A method question, then the date and result once a method is chosen. */
  const started = (r: ScreeningRule, label: string, dateLabel: string): FormField[] => {
    const method = str(r.choice.key);
    const fields = [choice(r.choice.key, label, selectOf(r.choice.options))];
    if (method && method !== r.notStarted) fields.push(month(r.dateKey!, dateLabel), ...resultChain(r, method));
    return fields;
  };
  /** A cancer group's questions, inside its ask ages. */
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
        const fields = [choice(r.choice.key, L.prostateDiscussion, selectOf(r.choice.options))];
        if (str(r.choice.key) === 'will_screen') fields.push({ kind: 'measurement', metric: 'psa', label: X.psaLabel, hint: X.psaHint });
        return fields;
      }
      case 'endometrial': return [
        choice(r.choice.key, L.endometrialDiscussion, selectOf(r.choice.options)),
        choice('endometrial_abnormal_bleeding', L.endometrialBleeding, O.endometrial_abnormal_bleeding),
      ];
      case 'dexa': return []; default: { const exhaustive: never = r.id; return exhaustive; } // a new row fails typecheck
    }
  };

  const sections: FormSection[] = [];
  if (anyScreeningEligible(age, sex, scr)) {
    const groups: FormGroup[] = [];
    for (const r of CANCER) {
      if (!groupShown(r, age, sex, scr)) continue;
      const fields = r.id === 'lung' || ruleTakes(r, r.askAges, age, sex) ? asked(r) : [];
      groups.push({ id: r.id, title: r.title, notes: ruleNotes(r, age), fields });
    }
    sections.push({ id: 'cancer-screening', title: X.title, intro: X.intro, groups });
  }

  if (dexaEligible(age, sex)) {
    // DEXA's follow-up shows on an osteoporosis result even before the scan's date.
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

/** A screening answer by its snake_case key, as text ('' when unanswered). */
export function readScreening(scr: ScreeningInputs, key: string): string {
  const value = scr[key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof ScreeningInputs];
  return value === undefined || value === null ? '' : String(value);
}

/**
 * What one screening answer writes, in order (the web form's onChange rules): the answer itself, then '' for each later
 * answer it closes that holds a value ("Not yet started": the date and result; a result not abnormal: the follow-up; a
 * follow-up not organized: its date; "Never smoked": the lung chain), then the colorectal reopen's clears (US-07 AC1j).
 */
export function screeningWrites(scr: ScreeningInputs, key: string, value: string): Array<[string, string]> {
  const writes: Array<[string, string]> = [[key, value]];
  const clear = (...keys: string[]) => { for (const k of keys) if (readScreening(scr, k)) writes.push([k, '']); };
  const byChoice = SCREENING_RULES.find((r) => r.choice.key === key);
  const byResult = SCREENING_RULES.find((r) => r.result?.key === key);
  if (byChoice?.result && byChoice.dateKey) {
    // DEXA closes on any answer but its scan; the cancer rows on "Not yet started" or a clear.
    const closes = byChoice.id === 'dexa' ? value !== onlyMethod(byChoice) : value === byChoice.notStarted || value === '';
    clear(...(closes ? [byChoice.dateKey, ...chainKeys(byChoice)] : intervalClosedBy(key, value, readScreening(scr, key))));
  } else if (key === 'lung_smoking_history') {
    if (value === 'never_smoked' || value === '') clear('lung_pack_years', LUNG.choice.key, LUNG.dateKey!, ...chainKeys(LUNG));
  } else if (byResult) {
    if (!opensFollowup(byResult, value)) clear(...chainKeys(byResult).slice(1));
  } else if (key.endsWith('_followup_status')) {
    clear(...(value === 'not_organized' || value === '' ? [`${key.split('_')[0]}_followup_date`] : []), ...intervalClosedBy(key, value, readScreening(scr, key)));
  }
  return [...writes, ...reopenClears(scr, key, value).map((k): [string, string] => [k, ''])];
}

/** The months a screening date may name (the web form's year and month lists): YYYY-MM, oldest first. */
export function screeningMonths(when: 'past' | 'future', today: string): string[] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const months: string[] = [];
  const [from, to] = when === 'past' ? [year - 10, year] : [year, year + 5];
  for (let y = from; y <= to; y++) {
    for (let m = 1; m <= 12; m++) {
      if (y === year && (when === 'past' ? m > month : m < month)) continue;
      months.push(`${y}-${String(m).padStart(2, '0')}`);
    }
  }
  return months;
}

/**
 * A screening date's choices (US-06 AC16, AC34; US-07 AC1j): the months it offers, none before `min` (YYYY-MM), and
 * the stored value when it is none of them (a full day, or a month outside the window), exactly as stored, so both
 * clients show it chosen and never rewrite it. The web's select and the iPhone's wheel draw these.
 */
export function screeningMonthChoices(when: 'past' | 'future', today: string, stored = '', min = ''): { months: string[]; extra?: string } {
  const months = screeningMonths(when, today).filter((m) => !min || m >= min);
  return stored && !months.includes(stored) ? { months, extra: stored } : { months };
}

/** A sex answer as both clients print it: About you's row and buttons, and a chat edit's line (US-25 AC45). */
export const sexLabel = (sex: 'male' | 'female'): string => (sex === 'male' ? 'Male' : 'Female');

// ---------------------------------------------------------------------------
// Supplements
// ---------------------------------------------------------------------------

export const SUPPLEMENT_TEXT = {
  title: 'Supplements',
  intro: 'Track supplements you take regularly.',
  addPlaceholder: 'Add another supplement...',
} as const;

/** My health's Supplements topic, the same on both clients (US-73 AC19): the parts in order, what the person takes
 *  (with the add control) before the general supplement cards, each under its own heading; and the add control's words,
 *  "Add a supplement" until one is taken, then "Add another supplement". */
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

/** The dose units a supplement row offers. */
export const SUPPLEMENT_DOSE_UNITS = ['mg', 'mcg', 'g', 'IU', 'capsules', 'scoop'] as const;

/** A supplement name's first 100 code points, as the iPhone counts them (`unicodeScalars`, US-06 AC31): an emoji counts
 *  once and is never cut in half. A cut that would fall between a letter and the combining marks after it (Unicode
 *  category M) backs off to before that letter, so an accent is never dropped from its letter. Pure. */
export function supplementNameCut(name: string): string {
  const points = Array.from(name);
  let end = Math.min(points.length, 100);
  if (end < points.length && COMBINING_MARK.test(points[end])) {
    while (end > 0 && COMBINING_MARK.test(points[end - 1])) end--;
    end = Math.max(0, end - 1);
  }
  return points.slice(0, end).join('');
}
const COMBINING_MARK = /^\p{M}$/u;

/** What two supplement names are compared by (US-06 AC31): canonical decomposition (NFD), then lower case, then upper
 *  case, then NFD again. The table tests these folds: case, an accent typed as one character or as a letter and a
 *  combining mark, and "ß", "ẞ" and "ss". Unicode case mapping also folds a few look-alike letters, the same way on
 *  both clients (the ligature "ﬁ" matches "fi", the Kelvin sign "K", the micro sign "µ" the Greek "μ"). Accents
 *  themselves are kept: "Cafeine" is not "Caféine". The iPhone's twin is AddSupplementSheet.nameKey;
 *  supplement-sheet-cases.json pins both. Pure. */
export function supplementNameKey(name: string): string {
  return name.normalize('NFD').toLowerCase().toUpperCase().normalize('NFD');
}

/** A typed supplement's key: `custom_` and its name in lowercase letters, digits and single underscores. */
export function customSupplementKey(name: string): string {
  return `custom_${name.trim().toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '')}`;
}

type RecordedSupplement = { supplementKey: string; supplementName: string; status?: string; updatedAt?: string };

/** The recorded row a typed name names (US-06 AC1a, AC31): both names trimmed, compared by `supplementNameKey`;
 *  an active row first, then a stopped one; among those, one stored exactly as typed first, then the most recently
 *  changed. */
export function customSupplementMatch<T extends RecordedSupplement>(name: string, supplements: readonly T[]): T | undefined {
  const typed = supplementNameCut(name.trim()).trim();
  const key = supplementNameKey(typed);
  const named = supplements.filter(s => typeof s.supplementName === 'string' && supplementNameKey(s.supplementName.trim()) === key);
  const active = named.filter(s => s.status === 'active');
  const pool = active.length ? active : named;
  const exact = pool.filter(s => s.supplementName.trim() === typed);
  // By instant: a stamp may carry an offset, so its text order is not its time order.
  const at = (s: T) => { const t = stampInstant(s.updatedAt); return Number.isNaN(t) ? -Infinity : t; };
  return (exact.length ? exact : pool).reduce<T | undefined>((best, s) => !best || at(s) > at(best) ? s : best, undefined);
}

/** A typed name whose add would change nothing: it names an active supplement, whose dose an add
 *  keeps (AC1a). The web hides Add for it, and the iPhone's engine leaves the record as it is (US-06 AC29). */
export function supplementTaken(name: string, supplements: readonly RecordedSupplement[]): boolean {
  return customSupplementMatch(name, supplements)?.status === 'active';
}

/** The names `supplementTaken` is true for, trimmed as the match reads them: the iPhone's add sheet
 *  hides Add for a typed name equal to one, ignoring case (US-06 AC29). */
export function takenSupplementNames(supplements: readonly RecordedSupplement[]): string[] {
  return supplements.filter(s => s.status === 'active' && typeof s.supplementName === 'string').map(s => s.supplementName.trim());
}

/** A typed supplement's key and name: a recorded name's own row (active or stopped,
 *  its stored spelling kept), else a new key that avoids every recorded one. */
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
