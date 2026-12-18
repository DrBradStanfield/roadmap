// The onboarding step rule, as each client runs it (US-54 on the iPhone, US-62 AC12-AC13 and US-01 AC1 on the web),
// stated once here and pinned by __fixtures__/onboarding-steps-cases.json. The iPhone runs `phone.plan` through the
// engine's optional door onboardingPlanJson (US-54 AC14): its first page and each page's next and previous come from
// here, as do what Apple Health supplied and whether a weight is recent enough, and Swift keeps no copy. The
// iPhone's other rules are still its own, in ios/HealthRoadmap/Onboarding/OnboardingSteps.swift (needsFlow,
// erasedSince, birthFault), and the
// table's rows for them pin that Swift. The web's rule is mappings.ts computeFormStage, called as HealthTool.tsx calls
// it (the inputs, the saved rows), and opensFullForm, as useOnboarding.ts calls it. Where the two differ, the table
// holds each as its own named case; nothing here picks one.
// useOnboarding.ts keeps the web's reached stage, which never goes backward within one erase: `web.reached` states
// that rule here (useOnboarding.ts calls no function for it), so its rows pin a restatement, not the hook itself.
import { computeFormStage, opensFullForm, type ApiMeasurement, type FormStage, type RecordHoldings } from './mappings';
import type { HealthInputs } from './types';
import { BIRTH_IN_FUTURE, BIRTH_YEAR_MIN, birthInFuture, healthInputSchema } from './validation';
import { latestDayOnEarth } from './record-time';
import { zod3Message } from './zod-message';

/** The iPhone's pages, in order: Apple Health, the four questions, then the summary of what Health gave. */
export const PHONE_STEPS = ['health', 'sex', 'birth', 'height', 'weight', 'review'] as const;
export type PhoneStep = (typeof PHONE_STEPS)[number];
/** The four questions (the progress bar; what Apple Health can supply). */
export const QUESTIONS = ['sex', 'birth', 'height', 'weight'] as const;
export type PhoneQuestion = (typeof QUESTIONS)[number];

/** What the iPhone reads of the record's profile: whether each answer is held. A birth is held only when
 *  `phone.birthFault` finds no fault in it, as the web's birth step reads it (US-54 AC11): a row may state the stored
 *  birth and its day (`StoredBirth`) so the rule decides, in place of `true`. */
export interface PhoneProfile { sex: boolean; birth: boolean | StoredBirth; height: boolean }
/** A stored birth year and month, judged on `today` (`YYYY-MM-DD`). */
export interface StoredBirth { year: number; month: number | null; today: string }

/** The web's step: the first answer the record lacks (computeFormStage's 1-3), or done (4). */
export const WEB_STEPS = ['measurements', 'sex', 'birth', 'done'] as const;
export type WebStep = (typeof WEB_STEPS)[number];

/** What the web's computeFormStage reads: the typed inputs, the newest saved row per metric, and today (the clock a
 *  future birth month reads; `YYYY-MM-DD`). */
export interface WebRecord {
  inputs: Pick<Partial<HealthInputs>, 'heightCm' | 'weightKg' | 'sex' | 'birthYear' | 'birthMonth'>;
  saved: Pick<ApiMeasurement, 'metricType' | 'value'>[];
  today: string;
}

/** What the iPhone's flow plan reads (US-54 AC14): the record's profile, whether it holds a weight and the newest
 *  weight's day, the phone's day (`today`, its local Gregorian day, as the app passes it to other doors), whether
 *  the Apple Health page was answered, whether only the missing questions are asked (after a cloud connect), and
 *  the questions Apple Health filled in (`fromHealth`). */
export interface PhonePlanAsk {
  profile: PhoneProfile; hasWeight: boolean; weightDay: string | null; today: string;
  healthAsked: boolean; onlyMissing: boolean; fromHealth: PhoneQuestion[];
}
/** The flow's plan: what Apple Health supplied (`supplied`, not asked and listed on the summary), the first page,
 *  and each page's next and previous (null: none, the flow ends or there is no Back), every page in PHONE_STEPS order. */
export interface PhonePlan {
  supplied: PhoneQuestion[]; first: PhoneStep;
  steps: { step: PhoneStep; next: PhoneStep | null; previous: PhoneStep | null }[];
}

/** One question to the rule, named by client and the Swift function (or web reader) it states. Days are the
 *  phone's local calendar days, `YYYY-MM-DD`. */
export type OnboardingAsk =
  | { rule: 'phone.needsFlow'; profile: PhoneProfile }
  | { rule: 'phone.erasedSince'; onboardedEpoch: number; epoch: number | null; profile: PhoneProfile }
  | { rule: 'phone.fresh'; weightDay: string | null; today: string }
  | { rule: 'phone.start'; profile: PhoneProfile; healthAsked: boolean; skip: PhoneQuestion[]; weightDay: string | null; today: string }
  | { rule: 'phone.first'; profile: PhoneProfile; onlyMissing: boolean; healthAsked: boolean; skip: PhoneQuestion[]; weightDay: string | null; hasWeight: boolean; today: string }
  | { rule: 'phone.next'; after: PhoneStep; profile: PhoneProfile; hasWeight: boolean; onlyMissing: boolean; skip: PhoneQuestion[] }
  | { rule: 'phone.previous'; before: PhoneStep; onlyMissing: boolean; skip: PhoneQuestion[] }
  | { rule: 'phone.supplied'; fromHealth: PhoneQuestion[]; profile: PhoneProfile; weightDay: string | null; today: string }
  | { rule: 'phone.birthFault'; birthYear: number; birthMonth: number | null; today: string }
  | ({ rule: 'phone.plan' } & PhonePlanAsk)
  | ({ rule: 'web.step' } & WebRecord)
  | ({ rule: 'web.reached'; reached: WebStep | null } & WebRecord)
  | { rule: 'web.fullForm'; reached: WebStep; holdings: RecordHoldings };

export type OnboardingAnswer = PhoneStep | WebStep | PhoneQuestion[] | PhonePlan | boolean | string | null;

/** The rule's answer to one question: the step, the steps, or yes or no. Pure. */
export function onboardingSteps(ask: OnboardingAsk): OnboardingAnswer {
  switch (ask.rule) {
    case 'phone.needsFlow': return needsFlow(ask.profile);
    case 'phone.erasedSince': return (ask.epoch ?? 0) > ask.onboardedEpoch && needsFlow(ask.profile);
    case 'phone.fresh': return fresh(ask.weightDay, ask.today);
    case 'phone.start': return start(ask.profile, ask.healthAsked, ask.skip, ask.weightDay, ask.today);
    case 'phone.first': return first(ask, ask.skip);
    case 'phone.next': return next(ask.after, ask.profile, ask.hasWeight, ask.onlyMissing, ask.skip);
    case 'phone.previous': return previous(ask.before, ask.onlyMissing, ask.skip);
    case 'phone.supplied': return supplied(ask);
    case 'phone.birthFault': return birthFault(ask.birthYear, ask.birthMonth, ask.today);
    case 'phone.plan': {
      const skip = supplied(ask);
      return {
        supplied: skip,
        first: first(ask, skip),
        steps: PHONE_STEPS.map((step) => ({
          step, next: next(step, ask.profile, ask.hasWeight, ask.onlyMissing, skip), previous: previous(step, ask.onlyMissing, skip),
        })),
      };
    }
    case 'web.step': return WEB_STEPS[webStage(ask) - 1];
    // A new record or a new erase starts from the record's stage (`reached` null); after that the larger one stays.
    case 'web.reached': return WEB_STEPS[Math.max(webStage(ask), ask.reached ? WEB_STEPS.indexOf(ask.reached) + 1 : 0) - 1];
    case 'web.fullForm': return opensFullForm((WEB_STEPS.indexOf(ask.reached) + 1) as FormStage, ask.holdings);
  }
}

const webStage = (r: WebRecord): FormStage => computeFormStage(r.inputs, r.saved, r.today);

/** Why a stored birth is asked again, in the words the engine refuses it with (`profileFault`): a year before 1900 or
 *  after this one, else a month after this one (a year alone reads January); null when the web's birth step would
 *  keep it (`birthKept`, US-54 AC11). The iPhone's twin is OnboardingSteps.birthFault. */
function birthFault(year: number, month: number | null, today: string): string | null {
  if (year < BIRTH_YEAR_MIN) return yearWords(year);
  // The schema's words for a later year; the year is judged on `today`, never the clock the schema reads.
  if (year > Number(latestDayOnEarth(today).slice(0, 4))) return yearWords(Number.MAX_SAFE_INTEGER);
  return birthInFuture(year, month ?? 1, today) ? BIRTH_IN_FUTURE : null;
}
const yearWords = (year: number) => `${healthInputSchema.shape.birthYear.safeParse(year, { error: zod3Message }).error?.issues[0]?.message}.`;

/** The profile holds a birth the plan keeps. */
const birthHeld = ({ birth }: PhoneProfile): boolean => (typeof birth === 'boolean' ? birth : birthFault(birth.year, birth.month, birth.today) === null);

/** A record lacking any of sex, birth year or height needs the flow; the weight is not asked for (US-54 AC1). */
const needsFlow = (p: PhoneProfile): boolean => !p.sex || !birthHeld(p) || !p.height;

const before = (a: PhoneStep, b: PhoneStep): boolean => PHONE_STEPS.indexOf(a) < PHONE_STEPS.indexOf(b);
const skipped = (skip: readonly PhoneQuestion[], s: PhoneStep): boolean => (skip as readonly PhoneStep[]).includes(s);

/** A weight day within the last year: on or after the same day a year before today (US-54 AC3b, guard a). The year
 *  is a Gregorian year: a 29 February today counts from 28 February. The phone counts the same
 *  Gregorian year whatever calendar it is set to, taking only the time zone from that calendar (US-54 AC9). */
function fresh(day: string | null, today: string): boolean {
  if (!day) return false;
  const [y, m, d] = today.split('-').map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  const yearAgo = `${String(y - 1).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
  return day >= yearAgo;
}

/** Where the flow starts: Apple Health on a first run, else the first unanswered question, else weight; the summary
 *  instead when Health supplied answers and the record holds a weight from the last year (US-54 AC3b, AC7). */
function start(p: PhoneProfile, healthAsked: boolean, skip: readonly PhoneQuestion[], weightDay: string | null, today: string): PhoneStep {
  if (!healthAsked) return 'health';
  if (!p.sex) return 'sex';
  if (!birthHeld(p)) return 'birth';
  if (!p.height) return 'height';
  return skip.length > 0 && fresh(weightDay, today) ? 'review' : 'weight';
}

/** The first page for the record as it is: at the start, and again when the record moved under a page (US-54
 *  AC5d). After a cloud connect (AC2) only what is missing, else weight. */
function first(a: Omit<PhonePlanAsk, 'fromHealth'>, skip: readonly PhoneQuestion[]): PhoneStep {
  return a.onlyMissing ? next('health', a.profile, a.hasWeight, true, []) ?? 'weight' : start(a.profile, a.healthAsked, skip, a.weightDay, a.today);
}

/** What Apple Health supplied (US-54 AC3b): the questions it filled in that the record still holds, less a weight
 *  whose newest day is more than a year before today (guard a), which is asked again. */
function supplied(a: { fromHealth: readonly PhoneQuestion[]; profile: PhoneProfile; weightDay: string | null; today: string }): PhoneQuestion[] {
  const held: Record<PhoneQuestion, boolean> = { ...a.profile, birth: birthHeld(a.profile), weight: fresh(a.weightDay, a.today) };
  return QUESTIONS.filter((q) => a.fromHealth.includes(q) && held[q]);
}

/** Back: the step before `step`, leaving out what Health supplied (AC3b) and, after a cloud connect, the Apple
 *  Health page (AC2); null for none. */
function previous(step: PhoneStep, onlyMissing: boolean, skip: readonly PhoneQuestion[]): PhoneStep | null {
  return [...PHONE_STEPS].reverse().find((s) => before(s, step) && !skipped(skip, s) && !(onlyMissing && s === 'health')) ?? null;
}

/** The step after `step`: what Health supplied is not asked, and its summary comes last, only when there is one.
 *  After a cloud connect (`onlyMissing`) only the missing questions, weight included (US-54 AC2, AC3b). */
function next(step: PhoneStep, p: PhoneProfile, hasWeight: boolean, onlyMissing: boolean, skip: readonly PhoneQuestion[]): PhoneStep | null {
  for (const s of PHONE_STEPS) {
    if (!before(step, s) || skipped(skip, s)) continue;
    if (s === 'review') return skip.length === 0 ? null : 'review';
    if (!onlyMissing) return s;
    const held = s === 'health' || (s === 'sex' && p.sex) || (s === 'birth' && birthHeld(p)) || (s === 'height' && p.height) || (s === 'weight' && hasWeight);
    if (!held) return s;
  }
  return null;
}
