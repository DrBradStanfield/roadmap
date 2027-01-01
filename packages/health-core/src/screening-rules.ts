// Use type-only imports. types.ts and reminder-schedule.ts read from here.
// Server code must deep-import screening-rules, never @roadmap/health-core.
import type { ReminderCategory } from './reminders';
import type { ScreeningInputs, Suggestion } from './types';

// The ACS 2023 smoking history threshold is 20 pack-years or more.
export const LUNG_PACK_YEARS = 20;

export type ScreeningId = 'colorectal' | 'breast' | 'cervical' | 'lung' | 'prostate' | 'endometrial' | 'dexa';
// Both ages are inclusive.
export type AgeRange = readonly [min: number, max?: number];
export type Ages = AgeRange | { readonly female: AgeRange; readonly male: AgeRange };

// `opening` replaces the card's first sentence.
export interface Followup { readonly name: string; readonly abnormalMeans: string; readonly opening?: string }

interface Option { readonly value: string; readonly label: string }
// `months` is the screening interval.
interface Method extends Option {
  readonly months?: number;
  // Follows "your last" on the card that asks for a missing date. Without it there is no such card.
  readonly testName?: string;
  readonly reminderLabel?: string;
  readonly postMonths?: never;
  readonly followup?: never;
}
// `postMonths` applies after follow-up of an abnormal result is completed.
type MethodWithFollowup = Omit<Method, 'postMonths' | 'followup'> & { readonly postMonths: number; readonly followup: Followup };
// `followup` opens the follow-up questions and card.
interface Result extends Option { readonly followup?: true; readonly postMonths?: never }
type KeyedResult =
  | (Result & { readonly months?: number })
  | (Option & { readonly followup: Followup; readonly postMonths: number; readonly months?: never });

// `{due}` is the next-due month ("Mar 2027").
export interface CardText { readonly title: string; readonly description: string }

export type GateName = 'lungSmoker' | 'lungPackYears';
export type NoteRef = 'breastByAge' | 'prostateByAge';
export type Note = { readonly below?: number; readonly above?: number; readonly text: string } | { readonly ref: NoteRef };

// Rows must be JSON-serializable. No functions.
interface RuleBase {
  readonly id: ScreeningId;
  readonly section: 'cancer-screening' | 'bone-density';
  readonly title: string;
  readonly sex?: 'female' | 'male';
  // Card ages also apply to reminders.
  readonly cardAges: Ages;
  readonly askAges: Ages;
  // Outside askAges, the group shows only a note.
  readonly groupAges: Ages;
  readonly uploadMinAge?: number;
  readonly uploadSex?: 'female' | 'male';
  readonly extraGates?: readonly GateName[];
  readonly notStarted: string;
  // In SCREENING_KEYS order, `afterChoice` comes before the date.
  readonly otherKeys?: { readonly before?: readonly string[]; readonly afterChoice?: readonly string[] };
  readonly dateKey?: string;
  // Past the upper age an abnormal result keeps its follow-up, and any stored answer its questions (Dr Brad's rule).
  // Lung also waives the pack-years gate.
  readonly followupIgnoresUpperAge: boolean;
  // The repeat interval from the follow-up report, in whole years from 1 to `maxYears`.
  // The blank answer is `notGiven`.
  readonly followupInterval?: { readonly key: string; readonly label: string; readonly notGiven: string; readonly maxYears: number };
  readonly reminder?: { readonly category: ReminderCategory; readonly label: string };
  readonly evidenceKey: string;
  // A follow-up from a month before the abnormal test does not count for it (Dr Brad's rule).
  // 'discuss': for a proven separate, later test the card asks the person to discuss it. Any other restart is urgent.
  readonly newAbnormalRestarts?: true | 'discuss';
  readonly notes: readonly Note[];
  readonly cards: {
    readonly start: CardText | { readonly ref: 'breastStart' | 'colorectalStart' | 'prostateStart' | 'dexaStart' };
    readonly overdue?: CardText;
    readonly upToDate?: CardText;
  };
}

export type ScreeningRule = RuleBase & (
  | {
    readonly followupBy: 'choice';
    readonly choice: { readonly key: string; readonly options: readonly (Method | MethodWithFollowup)[] };
    readonly result?: { readonly key: string; readonly options: readonly Result[] };
  }
  | {
    readonly followupBy: 'result';
    readonly choice: { readonly key: string; readonly options: readonly Method[] };
    readonly result: { readonly key: string; readonly options: readonly KeyedResult[] };
  }
);

const RESULTS: readonly Result[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'abnormal', label: 'Abnormal', followup: true },
  { value: 'awaiting', label: 'Awaiting results' },
];
const NOT_YET_STARTED = { value: 'not_yet_started', label: 'Not yet started' } as const;
const resultOf = (id: string) => ({ key: `${id}_result`, options: RESULTS });

export const SCREENING_RULES: readonly ScreeningRule[] = [
  {
    id: 'colorectal', section: 'cancer-screening', followupBy: 'choice', title: 'Colorectal',
    cardAges: [35, 75], askAges: [35, 75], groupAges: [35, 85], uploadMinAge: 35,
    choice: { key: 'colorectal_method', options: [
      { value: 'fit_annual', label: 'FIT test (annual)', testName: 'FIT test', months: 12, postMonths: 36,
        followup: { name: 'colonoscopy', abnormalMeans: 'positive FIT test' } },
      { value: 'colonoscopy_10yr', label: 'Colonoscopy (every 10 years)', testName: 'colonoscopy', months: 120, postMonths: 36,
        followup: { name: 'repeat colonoscopy', abnormalMeans: 'polyps found on colonoscopy' }, reminderLabel: 'Colonoscopy' },
      { value: 'other', label: 'Other method', testName: 'colorectal screening', months: 12, postMonths: 36,
        followup: { name: 'follow-up investigation', abnormalMeans: 'abnormal result' } },
      NOT_YET_STARTED,
    ] },
    notStarted: 'not_yet_started', dateKey: 'colorectal_last_date', result: resultOf('colorectal'),
    followupIgnoresUpperAge: true,
    followupInterval: { key: 'colorectal_followup_interval_years', label: 'Did the colonoscopy report give a follow-up time?', notGiven: 'Not given', maxYears: 10 },
    reminder: { category: 'screening_colorectal', label: 'Colorectal screening' },
    evidenceKey: 'screening-colorectal',
    newAbnormalRestarts: true,
    notes: [
      { below: 45, text: 'The American Cancer Society starts screening at 45 for people at average risk. Starting at 35 is Dr Brad\'s recommendation, because colorectal cancer has become more common in younger adults. Discuss timing with your doctor.' },
      { above: 75, text: 'Screening is individualized at your age. Discuss with your doctor whether continued screening is appropriate.' },
    ],
    cards: {
      start: { ref: 'colorectalStart' },
      overdue: { title: 'Colorectal screening overdue', description: 'Your next colorectal screening was due {due}. Please schedule your screening.' },
      upToDate: { title: 'Colorectal screening up to date', description: 'Next screening due {due}.' },
    },
  },
  {
    id: 'breast', section: 'cancer-screening', followupBy: 'choice', title: 'Breast', sex: 'female',
    cardAges: [40], askAges: [40], groupAges: [40], uploadMinAge: 40, uploadSex: 'female',
    choice: { key: 'breast_frequency', options: [
      { value: 'annual', label: 'Annual', testName: 'mammogram', months: 12, postMonths: 12,
        followup: { name: 'diagnostic imaging/biopsy', abnormalMeans: 'abnormal mammogram' } },
      { value: 'biennial', label: 'Every 2 years', testName: 'mammogram', months: 24, postMonths: 24,
        followup: { name: 'diagnostic imaging/biopsy', abnormalMeans: 'abnormal mammogram' } },
      NOT_YET_STARTED,
    ] },
    notStarted: 'not_yet_started', dateKey: 'breast_last_date', result: resultOf('breast'),
    followupIgnoresUpperAge: false,
    reminder: { category: 'screening_breast', label: 'Mammogram' },
    evidenceKey: 'screening-breast',
    newAbnormalRestarts: true,
    notes: [{ ref: 'breastByAge' }],
    cards: {
      start: { ref: 'breastStart' },
      overdue: { title: 'Mammogram overdue', description: 'Your next mammogram was due {due}. Please schedule your screening.' },
      upToDate: { title: 'Mammogram up to date', description: 'Next mammogram due {due}.' },
    },
  },
  {
    id: 'cervical', section: 'cancer-screening', followupBy: 'choice', title: 'Cervical', sex: 'female',
    cardAges: [25, 65], askAges: [25, 65], groupAges: [25], uploadMinAge: 25, uploadSex: 'female',
    choice: { key: 'cervical_method', options: [
      { value: 'hpv_every_5yr', label: 'HPV test every 5 years (preferred)', testName: 'HPV test', months: 60, postMonths: 12,
        followup: { name: 'colposcopy', abnormalMeans: 'HPV positive result' } },
      { value: 'hpv_self_every_3yr', label: 'Self-collected HPV test every 3 years', testName: 'self-collected HPV test', months: 36, postMonths: 12,
        followup: { name: 'follow-up cervical test', abnormalMeans: 'positive self-collected HPV test' } },
      { value: 'cotest_every_5yr', label: 'HPV and Pap co-test every 5 years', testName: 'HPV and Pap co-test', months: 60, postMonths: 12,
        followup: { name: 'colposcopy', abnormalMeans: 'abnormal co-test result', opening: 'Your screening showed an abnormal co-test result.' } },
      { value: 'pap_every_3yr', label: 'Pap test every 3 years', testName: 'Pap test', months: 36, postMonths: 12,
        followup: { name: 'colposcopy', abnormalMeans: 'abnormal Pap test' } },
      { value: 'other', label: 'Other method', testName: 'cervical screening', months: 12, postMonths: 12,
        followup: { name: 'colposcopy', abnormalMeans: 'abnormal result' } },
      NOT_YET_STARTED,
    ] },
    notStarted: 'not_yet_started', dateKey: 'cervical_last_date', result: resultOf('cervical'),
    followupIgnoresUpperAge: true,
    reminder: { category: 'screening_cervical', label: 'Cervical screening' },
    evidenceKey: 'screening-cervical',
    newAbnormalRestarts: 'discuss',
    notes: [{ above: 65, text: 'Routine cervical screening typically stops at age 65 if you have no history of abnormal results. Discuss with your doctor.' }],
    cards: {
      start: { title: 'Start cervical cancer screening', description: 'An HPV test collected by your doctor every 5 years is preferred. A self-collected HPV test every 3 years, or an HPV and Pap co-test every 5 years, are also options. If none of these is possible, a Pap test every 3 years. Discuss with your doctor.' },
      overdue: { title: 'Cervical screening overdue', description: 'Your next cervical screening was due {due}. Please schedule your screening.' },
      upToDate: { title: 'Cervical screening up to date', description: 'Next screening due {due}.' },
    },
  },
  {
    id: 'lung', section: 'cancer-screening', followupBy: 'choice', title: 'Lung',
    cardAges: [50, 80], askAges: [50, 80], groupAges: [50, 80], uploadMinAge: 50,
    extraGates: ['lungSmoker', 'lungPackYears'],
    choice: { key: 'lung_screening', options: [
      { value: 'annual_ldct', label: 'Annual low-dose CT', testName: 'low-dose CT', months: 12, postMonths: 12,
        followup: { name: 'follow-up imaging', abnormalMeans: 'abnormal LDCT result' } },
      NOT_YET_STARTED,
    ] },
    notStarted: 'not_yet_started', otherKeys: { before: ['lung_smoking_history', 'lung_pack_years'] },
    dateKey: 'lung_last_date', result: resultOf('lung'),
    followupIgnoresUpperAge: true,
    reminder: { category: 'screening_lung', label: 'Lung screening (low-dose CT)' },
    evidenceKey: 'screening-lung',
    newAbnormalRestarts: true,
    notes: [],
    cards: {
      start: { title: 'Start lung cancer screening', description: 'With {packYears} pack-years of smoking history, annual low-dose CT screening is recommended. Discuss with your doctor.' },
      overdue: { title: 'Lung screening overdue', description: 'Your next low-dose CT was due {due}. Please schedule your screening.' },
      upToDate: { title: 'Lung screening up to date', description: 'Next low-dose CT due {due}.' },
    },
  },
  {
    id: 'prostate', section: 'cancer-screening', followupBy: 'choice', title: 'Prostate', sex: 'male',
    cardAges: [45, 79], askAges: [45], groupAges: [45], uploadMinAge: 45, uploadSex: 'male',
    choice: { key: 'prostate_discussion', options: [
      { value: 'not_yet', label: 'Not yet' },
      { value: 'elected_not_to', label: "Yes, and I've elected not to screen" },
      { value: 'will_screen', label: 'Yes, and I will screen', months: 12 },
    ] },
    notStarted: 'not_yet', otherKeys: { afterChoice: ['prostate_psa_value'] }, dateKey: 'prostate_last_date',
    followupIgnoresUpperAge: false,
    reminder: { category: 'screening_prostate', label: 'PSA test' },
    evidenceKey: 'screening-prostate',
    notes: [{ ref: 'prostateByAge' }],
    cards: {
      start: { ref: 'prostateStart' },
      overdue: { title: 'PSA test overdue', description: 'Your next PSA test was due {due}. Please schedule your test.' },
      upToDate: { title: 'PSA test up to date', description: 'Next PSA test due {due}.' },
    },
  },
  {
    id: 'endometrial', section: 'cancer-screening', followupBy: 'choice', title: 'Endometrial', sex: 'female',
    cardAges: [45], askAges: [45], groupAges: [45],
    choice: { key: 'endometrial_discussion', options: [
      { value: 'not_yet', label: 'Not yet' },
      { value: 'discussed', label: 'Yes, discussed' },
    ] },
    notStarted: 'not_yet', otherKeys: { afterChoice: ['endometrial_abnormal_bleeding'] },
    followupIgnoresUpperAge: false,
    evidenceKey: 'screening-endometrial',
    notes: [],
    cards: {
      start: { title: 'Discuss endometrial cancer awareness', description: 'Women at menopause should be informed about the risks and symptoms of endometrial cancer. Discuss with your doctor.' },
    },
  },
  {
    id: 'dexa', section: 'bone-density', followupBy: 'result', title: '',
    cardAges: { female: [50], male: [60] }, askAges: { female: [50], male: [60] }, groupAges: { female: [50], male: [60] },
    uploadMinAge: 50,
    choice: { key: 'dexa_screening', options: [
      { value: 'dexa_scan', label: 'Had a DEXA scan', testName: 'DEXA scan', months: 24 },
      NOT_YET_STARTED,
    ] },
    notStarted: 'not_yet_started', dateKey: 'dexa_last_date',
    result: { key: 'dexa_result', options: [
      { value: 'normal', label: 'Normal', months: 60 },
      { value: 'osteopenia', label: 'Osteopenia', months: 24 },
      { value: 'osteoporosis', label: 'Osteoporosis', postMonths: 12,
        followup: { name: 'treatment review', abnormalMeans: 'recorded result of osteoporosis', opening: 'You recorded a result of osteoporosis, which is usually treated and monitored.' } },
      { value: 'awaiting', label: 'Awaiting results' },
    ] },
    followupIgnoresUpperAge: false,
    reminder: { category: 'screening_dexa', label: 'DEXA bone density scan' },
    evidenceKey: 'screening-dexa',
    notes: [],
    cards: {
      start: { ref: 'dexaStart' },
      overdue: { title: 'Bone density scan overdue', description: 'Your next DEXA scan was due {due}. Please schedule your scan.' },
      upToDate: { title: 'Bone density scan up to date', description: 'Next DEXA scan due around {due}.' },
    },
  },
];

export const BREAST_RECOMMENDED_FROM = 45;
export const BREAST_ANNUAL_OR_BIENNIAL_FROM = 55;
// Dr Brad recommends yearly FIT from 35 until 55, then colonoscopy every 10 years.
// The ACS starts at 45.
export const COLORECTAL_GUIDELINE_FROM = 45;
export const COLORECTAL_COLONOSCOPY_FROM = 55;

export const SCREENING_REFS: { readonly [K in GateName]: (s: ScreeningInputs) => boolean }
  & { readonly [K in NoteRef]: (age: number) => string }
  & { readonly breastStart: (age: number) => CardText & { readonly priority: 'attention' | 'info' } }
  & { readonly [K in 'colorectalStart' | 'prostateStart']: (age: number) => CardText }
  & { readonly dexaStart: (age: number, sex: string | undefined) => CardText }
  & { readonly colorectalStatus: (card: CardText, age: number, method: string | undefined, result?: string) => CardText } = {
  lungSmoker: (s) => s.lungSmokingHistory === 'former_smoker' || s.lungSmokingHistory === 'current_smoker',
  lungPackYears: (s) => s.lungPackYears !== undefined && s.lungPackYears >= LUNG_PACK_YEARS,
  breastByAge: (age) => age < BREAST_RECOMMENDED_FROM
    ? 'Annual mammograms are optional at your age (40–44).'
    : age < BREAST_ANNUAL_OR_BIENNIAL_FROM
      ? 'Annual mammograms are recommended at your age (45–54).'
      : 'Annual or biennial mammograms are recommended at your age (55+).',
  prostateByAge: (age) => age >= 80 ? 'Routine PSA screening stops at 80, as the American Cancer Society advises, and the plan no longer follows up a raised PSA. If your last PSA was raised, Dr Brad suggests following it up with your doctor.'
    : age >= 70 ? 'From 70, the benefit of PSA screening is less clear. Dr Brad suggests healthy men may continue to 79, after talking with their doctor. The American Cancer Society does not recommend screening from 75, though very healthy men of 75 to 79 may continue after that talk. The tool does not ask about your health.'
    : age < 50 ? 'Screening usually starts at 50. The American Cancer Society recommends starting at 45 for Black men and for men whose father, brother or son has had prostate cancer. Discuss with your doctor.'
    : 'PSA testing is an option after an informed discussion with your doctor.',
  prostateStart: (age) => ({ title: 'Discuss prostate cancer screening', description: age < 50 ? 'Prostate screening usually starts at 50. The American Cancer Society recommends starting at 45 for Black men and for men whose father, brother or son has had prostate cancer. Discuss with your doctor.'
    : 'PSA testing is an option after an informed discussion with your doctor. Benefits and risks vary by individual.' }),
  breastStart: (age) => ({
    title: 'Start breast cancer screening',
    priority: age >= BREAST_RECOMMENDED_FROM ? 'attention' : 'info',
    description: age >= BREAST_RECOMMENDED_FROM
      ? 'Mammography is recommended at your age. Discuss with your doctor.'
      : 'Mammography is optional at your age (40\u201344). Discuss with your doctor.',
  }),
  colorectalStart: (age) => ({
    title: 'Start colorectal cancer screening',
    description: age < COLORECTAL_GUIDELINE_FROM
      ? 'The American Cancer Society starts colorectal screening at 45. Dr Brad recommends starting at 35, because colorectal cancer has become more common in younger adults. He suggests a FIT test every year until 55, then a colonoscopy every 10 years. Discuss with your doctor.'
      : age < COLORECTAL_COLONOSCOPY_FROM
        ? 'Colorectal screening is recommended. Dr Brad suggests a FIT test every year until 55, then a colonoscopy every 10 years. The American Cancer Society treats these and other tests as equal options. Discuss with your doctor.'
        : 'Colorectal screening is recommended. From 55, Dr Brad suggests a colonoscopy every 10 years. A FIT test every year is also a good option (American Cancer Society). Discuss with your doctor.',
  }),
  // Dr Brad recommends DEXA for women from 50 and men from 60.
  // Guidelines start at 65 for women (USPSTF 2025) and 70 for men (BHOF 2022).
  dexaStart: (age, sex) => ({ title: 'Consider a DEXA bone density scan', description: age < (sex === 'male' ? 70 : 65)
    ? 'Dr Brad recommends a DEXA scan for all women from 50 and all men from 60. This is earlier than official guidelines, which recommend it for women from 65 and men from 70, or earlier with risk factors such as a previous fracture, smoking or certain medicines. A DEXA scan measures bone density and can find osteoporosis before a fracture. Discuss with your doctor.'
    : sex === 'male' ? 'A DEXA scan measures bone density and can find osteoporosis before a fracture occurs. The Bone Health and Osteoporosis Foundation recommends it at your age. Discuss with your doctor.'
    : 'A DEXA scan measures bone density and can find osteoporosis before a fracture occurs. Guidelines recommend it at your age. Discuss with your doctor.' }),
  // Add the colonoscopy line only to routine FIT cards, never after an abnormal result.
  colorectalStatus: (card, age, method, result) => method === 'fit_annual' && age >= COLORECTAL_COLONOSCOPY_FROM
    && !opensFollowup(ruleOf('colorectal'), result)
    ? { ...card, description: `${card.description} From 55, Dr Brad suggests moving to a colonoscopy every 10 years. A yearly FIT test is also a good option (American Cancer Society). Discuss with your doctor.` }
    : card,
};

export const ruleOf = (id: ScreeningId): ScreeningRule => SCREENING_RULES.find((r) => r.id === id)!;

export function inAges(ages: Ages, age: number, sex: string | undefined, ignoreUpper = false): boolean {
  const range = 'female' in ages ? (sex === 'female' || sex === 'male' ? ages[sex] : undefined) : ages;
  if (!range) return false;
  const [min, max] = range;
  return age >= min && (ignoreUpper || max === undefined || age <= max);
}

type BirthYearMonth = { birthYear?: number | undefined; birthMonth?: number | undefined };

// All screening gates use whole years at the UTC month so every zone agrees.
// A missing birth month is January. The displayed age uses the local month.
export function screeningAge(born: BirthYearMonth, now: Date): number | undefined;
export function screeningAge(born: BirthYearMonth, now: Date, given: number): number;
export function screeningAge({ birthYear, birthMonth }: BirthYearMonth, now: Date, given?: number): number | undefined {
  return birthYear ? now.getUTCFullYear() - birthYear - (now.getUTCMonth() + 1 < (birthMonth ?? 1) ? 1 : 0) : given;
}

export const ruleTakes = (r: ScreeningRule, ages: Ages, age: number, sex: string | undefined): boolean =>
  (!r.sex || r.sex === sex) && inAges(ages, age, sex);

export const ruleNotes = (r: ScreeningRule, age: number): string[] => r.notes.flatMap((n) => {
  if ('ref' in n) return [SCREENING_REFS[n.ref](age)];
  return (n.below !== undefined && age < n.below) || (n.above !== undefined && age > n.above) ? [n.text] : [];
});

// "Not having it (agreed with my doctor)" (Dr Brad's rule). Read it through `countedScreenings`, never raw.
export const AGREED_NOT_HAVING = 'agreed_not_having';
export const followupStatusKey = (r: ScreeningRule): string => `${r.id}_followup_status`;

export const followupTrigger = (r: ScreeningRule): string | undefined => r.result?.options.find((o) => o.followup)?.value;

export const opensFollowup = (r: ScreeningRule, result: string | undefined): boolean => {
  const t = followupTrigger(r);
  return !!t && result === t;
};

const keptPastUpperAge = (r: ScreeningRule, age: number, sex: string | undefined): boolean =>
  r.followupIgnoresUpperAge && (!r.sex || r.sex === sex) && inAges(r.cardAges, age, sex, true);

// The form keeps the questions for any answer to the screening's own question, "Not yet started" included,
// so a pending result can be entered and a changed answer put back. A date alone does not count.
export const keepsQuestions = (r: ScreeningRule, age: number, sex: string | undefined, choice: string | undefined, result: string | undefined): boolean =>
  (!!choice || opensFollowup(r, result)) && keptPastUpperAge(r, age, sex);

// The card and the reminder need an abnormal result, a started method and a last date.
export const followupRuns = (r: ScreeningRule, age: number, sex: string | undefined, method: string | undefined, lastDate: string | undefined, result: string | undefined): boolean =>
  !!method && method !== r.notStarted && !!lastDate && opensFollowup(r, result) && keptPastUpperAge(r, age, sex);

export const chainKeys = (r: ScreeningRule): string[] => (r.result
  ? [r.result.key, followupStatusKey(r), `${r.id}_followup_date`, ...(r.followupInterval ? [r.followupInterval.key] : [])] : []);

export function intervalQuestion(r: ScreeningRule, status: string): Array<{ key: string; label: string; options: Array<{ value: string; label: string }> }> {
  const q = r.followupInterval;
  if (!q || status !== 'completed') return [];
  const years = Array.from({ length: q.maxYears }, (_, i) => ({ value: String(i + 1), label: `${i + 1} year${i ? 's' : ''}` }));
  return [{ key: q.key, label: q.label, options: [{ value: '', label: q.notGiven }, ...years] }];
}

// `before` is the stored answer. The result and "Not yet started" close the interval with the chain.
export function intervalClosedBy(key: string, value: string, before = ''): string[] {
  const r = SCREENING_RULES.find((x) => x.choice.key === key || `${x.id}_followup_status` === key);
  if (!r?.followupInterval) return [];
  return (key === r.choice.key ? value !== before : value !== 'completed' || before !== 'completed') ? [r.followupInterval.key] : [];
}

/** A follow-up of this result is booked or done. */
export const followupStarted = (status: unknown): boolean => status === 'scheduled' || status === 'completed';

/** Breast, cervical and lung. After a completed follow-up colorectal asks the result again instead. */
export const asksEachResult = (r: ScreeningRule): boolean => !!r.newAbnormalRestarts && r.id !== 'colorectal';

/** Dr Brad treats a booking as specific to one test for all five screenings. */
export const followupPerTest = (r: ScreeningRule, status: unknown): boolean => status === 'scheduled' || (status === 'completed' && asksEachResult(r));

export function readScreening(scr: ScreeningInputs, key: string): string {
  const value = scr[key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof ScreeningInputs];
  return value === undefined || value === null ? '' : String(value);
}

function followups(r: ScreeningRule): Array<readonly [string, { readonly postMonths: number; readonly followup: Followup }]> {
  if (r.followupBy === 'choice') return r.choice.options.flatMap((o) => (o.followup ? [[`${r.id}_${o.value}`, o] as const] : []));
  const started = r.choice.options.filter((o) => o.value !== r.notStarted);
  return r.result.options.flatMap((res) => (res.postMonths === undefined ? [] : started.map((m) => [`${r.id}_${m.value}`, res] as const)));
}

export function postFollowupIntervals(rules: readonly ScreeningRule[] = SCREENING_RULES): Record<string, number> {
  return Object.fromEntries(rules.flatMap(followups).map(([key, f]) => [key, f.postMonths]));
}

export interface FollowupInfo { followupName: string; abnormalMeans: string; opening?: string }
export function screeningFollowupInfo(rules: readonly ScreeningRule[] = SCREENING_RULES): Record<string, FollowupInfo> {
  return Object.fromEntries(rules.flatMap(followups).map(([key, f]) => [key, { followupName: f.followup.name, abnormalMeans: f.followup.abnormalMeans, ...(f.followup.opening ? { opening: f.followup.opening } : {}) }]));
}

export function screeningMinAge(rules: readonly ScreeningRule[] = SCREENING_RULES): Record<string, { age: number; sex?: 'male' | 'female' }> {
  const out: Record<string, { age: number; sex?: 'male' | 'female' }> = {};
  for (const r of rules) {
    if (r.uploadMinAge !== undefined) out[r.id] = r.uploadSex ? { age: r.uploadMinAge, sex: r.uploadSex } : { age: r.uploadMinAge };
  }
  return out;
}

export function screeningScheduleLabels(rules: readonly ScreeningRule[] = SCREENING_RULES): Partial<Record<ReminderCategory, string[]>> {
  const out: Partial<Record<ReminderCategory, string[]>> = {};
  for (const r of rules) {
    if (!r.reminder) continue;
    const own = r.choice.options.flatMap((o) => (o.reminderLabel ? [o.reminderLabel] : []));
    out[r.reminder.category] = [...new Set([...own, r.reminder.label])];
  }
  return out;
}

// Dr Brad approved these words (2026-12-24).
// "Not yet started" erases a stored result, so never offer it beside one that opens a follow-up.
export function addDateCards(r: ScreeningRule, method: string | undefined, result?: string): Suggestion[] {
  const name = (r.choice.options as readonly Method[]).find((o) => o.value === method)?.testName;
  return name === undefined ? [] : [{
    id: `screening-${r.id}-date`, category: 'screening', priority: 'attention', title: `Add the date of your last ${name}`,
    description: `You've chosen how you screen, but not when you last did it. Add the month of your last ${name} to see when the next one is due.${opensFollowup(r, result) ? '' : ' If you haven\'t had one yet, choose "Not yet started".'}`,
  }];
}
