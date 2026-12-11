// The onboarding step rule, as each client runs it today (US-54 on the iPhone, US-62 AC12-AC13 and US-01 AC1 on the
// web), stated once here and pinned by __fixtures__/onboarding-steps-cases.json. A pin only: no client reads this
// file yet. The iPhone's rule is ios/HealthRoadmap/Onboarding/OnboardingSteps.swift (needsFlow, erasedSince, start,
// first, fresh, next, previous, supplied); the web's is mappings.ts computeFormStage, which useOnboarding.ts reads.
// Where the two differ, the table holds each as its own named case; nothing here picks one.
import { computeFormStage } from './mappings';
import type { HealthInputs } from './types';

/** The iPhone's pages, in order: Apple Health, the four questions, then the summary of what Health gave. */
export const PHONE_STEPS = ['health', 'sex', 'birth', 'height', 'weight', 'review'] as const;
export type PhoneStep = (typeof PHONE_STEPS)[number];
/** The four questions (the progress bar; what Apple Health can supply). */
export const QUESTIONS = ['sex', 'birth', 'height', 'weight'] as const;
export type PhoneQuestion = (typeof QUESTIONS)[number];

/** What the iPhone reads of the record's profile: whether each answer is held, never its value. */
export interface PhoneProfile { sex: boolean; birth: boolean; height: boolean }

/** The web's step: the first answer the record lacks (computeFormStage's 1-3), or done (4). */
export const WEB_STEPS = ['measurements', 'sex', 'birth', 'done'] as const;
export type WebStep = (typeof WEB_STEPS)[number];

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
  | { rule: 'web.step'; inputs: Pick<Partial<HealthInputs>, 'heightCm' | 'weightKg' | 'sex' | 'birthYear' | 'birthMonth'> };

export type OnboardingAnswer = PhoneStep | WebStep | PhoneQuestion[] | boolean | null;

/** The rule's answer to one question: the step, the steps, or yes or no. Pure. */
export function onboardingSteps(ask: OnboardingAsk): OnboardingAnswer {
  switch (ask.rule) {
    case 'phone.needsFlow': return needsFlow(ask.profile);
    case 'phone.erasedSince': return (ask.epoch ?? 0) > ask.onboardedEpoch && needsFlow(ask.profile);
    case 'phone.fresh': return fresh(ask.weightDay, ask.today);
    case 'phone.start': return start(ask.profile, ask.healthAsked, ask.skip, ask.weightDay, ask.today);
    case 'phone.first': return ask.onlyMissing
      ? next('health', ask.profile, ask.hasWeight, true, []) ?? 'weight'
      : start(ask.profile, ask.healthAsked, ask.skip, ask.weightDay, ask.today);
    case 'phone.next': return next(ask.after, ask.profile, ask.hasWeight, ask.onlyMissing, ask.skip);
    case 'phone.previous': return [...PHONE_STEPS].reverse().find((s) => before(s, ask.before) && !skipped(ask.skip, s) && !(ask.onlyMissing && s === 'health')) ?? null;
    case 'phone.supplied': {
      const held: Record<PhoneQuestion, boolean> = { ...ask.profile, weight: fresh(ask.weightDay, ask.today) };
      return QUESTIONS.filter((q) => ask.fromHealth.includes(q) && held[q]);
    }
    case 'web.step': return WEB_STEPS[computeFormStage(ask.inputs) - 1];
  }
}

/** A record lacking any of sex, birth year or height needs the flow; the weight is not asked for (US-54 AC1). */
const needsFlow = (p: PhoneProfile): boolean => !p.sex || !p.birth || !p.height;

const before = (a: PhoneStep, b: PhoneStep): boolean => PHONE_STEPS.indexOf(a) < PHONE_STEPS.indexOf(b);
const skipped = (skip: readonly PhoneQuestion[], s: PhoneStep): boolean => (skip as readonly PhoneStep[]).includes(s);

/** A weight day within the last year: on or after the same day a year before today (US-54 AC3b, guard a). A
 *  29 February today counts from 28 February, as the phone's calendar subtracts a year. */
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
  if (!p.birth) return 'birth';
  if (!p.height) return 'height';
  return skip.length > 0 && fresh(weightDay, today) ? 'review' : 'weight';
}

/** The step after `step`: what Health supplied is not asked, and its summary comes last, only when there is one.
 *  After a cloud connect (`onlyMissing`) only the missing questions, weight included (US-54 AC2, AC3b). */
function next(step: PhoneStep, p: PhoneProfile, hasWeight: boolean, onlyMissing: boolean, skip: readonly PhoneQuestion[]): PhoneStep | null {
  for (const s of PHONE_STEPS) {
    if (!before(step, s) || skipped(skip, s)) continue;
    if (s === 'review') return skip.length === 0 ? null : 'review';
    if (!onlyMissing) return s;
    const held = s === 'health' || (s === 'sex' && p.sex) || (s === 'birth' && p.birth) || (s === 'height' && p.height) || (s === 'weight' && hasWeight);
    if (!held) return s;
  }
  return null;
}
