import { computeFormStage, opensFullForm, type ApiMeasurement, type FormStage, type RecordHoldings } from './mappings';
import type { HealthInputs } from './types';
import { BIRTH_IN_FUTURE, BIRTH_YEAR_MIN, birthInFuture, healthInputSchema } from './validation';
import { latestDayOnEarth } from './record-time';
import { zod3Message } from './zod-message';

export const PHONE_STEPS = ['health', 'sex', 'birth', 'height', 'weight', 'review'] as const;
export type PhoneStep = (typeof PHONE_STEPS)[number];
export const QUESTIONS = ['sex', 'birth', 'height', 'weight'] as const;
export type PhoneQuestion = (typeof QUESTIONS)[number];

// True means the record holds the answer. A stored birth counts only if it passes birthFault.
export interface PhoneProfile { sex: boolean; birth: boolean | StoredBirth; height: boolean }
export interface StoredBirth { year: number; month: number | null; today: string }

export const WEB_STEPS = ['measurements', 'sex', 'birth', 'done'] as const;
export type WebStep = (typeof WEB_STEPS)[number];

export interface WebRecord {
  inputs: Pick<Partial<HealthInputs>, 'heightCm' | 'weightKg' | 'sex' | 'birthYear' | 'birthMonth'>;
  saved: Pick<ApiMeasurement, 'metricType' | 'value'>[];
  today: string;
}

// weightDay is the newest weight’s local Gregorian day. onlyMissing applies after cloud connect.
// With onlyMissing, the first page falls back to weight if nothing is missing.
export interface PhonePlanAsk {
  healthPage?: boolean;
  profile: PhoneProfile; hasWeight: boolean; weightDay: string | null; today: string;
  healthAsked: boolean; onlyMissing: boolean; fromHealth: PhoneQuestion[];
}
// supplied lists Apple Health answers still held, excluding stale weight.
// Forward navigation skips these questions. Steps follow PHONE_STEPS order.
export interface PhonePlan {
  needsFlow?: boolean;
  supplied: PhoneQuestion[]; first: PhoneStep;
  steps: { step: PhoneStep; next: PhoneStep | null; previous: PhoneStep | null }[];
}

/** Date fields (`today`, `weightDay`) are local `YYYY-MM-DD` dates. */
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

function webStep(stage: number): WebStep {
  const step = WEB_STEPS[stage - 1];
  if (!step) throw new Error('Form stage needs a web step');
  return step;
}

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
      const noHealth = ask.healthPage === false;
      const skip = noHealth ? [] : supplied(ask);
      return {
        supplied: skip,
        ...(noHealth && { needsFlow: needsFlow(ask.profile) }),
        first: first(noHealth ? { ...ask, healthAsked: true } : ask, skip),
        steps: PHONE_STEPS.map((step) => ({
          step, next: next(step, ask.profile, ask.hasWeight, ask.onlyMissing, skip), previous: previous(step, noHealth || ask.onlyMissing, skip),
        })),
      };
    }
    case 'web.step': return webStep(webStage(ask));
    // Pass null for a new record or erase. The reached stage never goes backward between erases.
    // useOnboarding.ts implements this inline, so cases here do not test the hook.
    case 'web.reached': return webStep(Math.max(webStage(ask), ask.reached ? WEB_STEPS.indexOf(ask.reached) + 1 : 0));
    case 'web.fullForm': return opensFullForm((WEB_STEPS.indexOf(ask.reached) + 1) as FormStage, ask.holdings);
  }
}

const webStage = (r: WebRecord): FormStage => computeFormStage(r.inputs, r.saved, r.today);

function birthFault(year: number, month: number | null, today: string): string | null {
  if (year < BIRTH_YEAR_MIN) return yearWords(year);
  // Judge against `today`. MAX_SAFE_INTEGER gets the schema’s message regardless of its clock.
  if (year > Number(latestDayOnEarth(today).slice(0, 4))) return yearWords(Number.MAX_SAFE_INTEGER);
  return birthInFuture(year, month ?? 1, today) ? BIRTH_IN_FUTURE : null;
}
const yearWords = (year: number) => `${healthInputSchema.shape.birthYear.safeParse(year, { error: zod3Message }).error?.issues[0]?.message}.`;

const birthHeld = ({ birth }: PhoneProfile): boolean => (typeof birth === 'boolean' ? birth : birthFault(birth.year, birth.month, birth.today) === null);

const needsFlow = (p: PhoneProfile): boolean => !p.sex || !birthHeld(p) || !p.height;

const before = (a: PhoneStep, b: PhoneStep): boolean => PHONE_STEPS.indexOf(a) < PHONE_STEPS.indexOf(b);
const skipped = (skip: readonly PhoneQuestion[], s: PhoneStep): boolean => (skip as readonly PhoneStep[]).includes(s);

/** Use the Gregorian cutoff regardless of the iOS calendar. On 29 Feb, count from 28 Feb last year. */
function fresh(day: string | null, today: string): boolean {
  if (!day) return false;
  const [y, m, d] = today.split('-').map(Number);
  const last = new Date(Date.UTC(Number(y) - 1, Number(m), 0)).getUTCDate();
  const yearAgo = `${String(Number(y) - 1).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(Math.min(Number(d), last)).padStart(2, '0')}`;
  return day >= yearAgo;
}

function start(p: PhoneProfile, healthAsked: boolean, skip: readonly PhoneQuestion[], weightDay: string | null, today: string): PhoneStep {
  if (!healthAsked) return 'health';
  if (!p.sex) return 'sex';
  if (!birthHeld(p)) return 'birth';
  if (!p.height) return 'height';
  return skip.length > 0 && fresh(weightDay, today) ? 'review' : 'weight';
}

function first(a: Omit<PhonePlanAsk, 'fromHealth'>, skip: readonly PhoneQuestion[]): PhoneStep {
  return a.onlyMissing ? next('health', a.profile, a.hasWeight, true, []) ?? 'weight' : start(a.profile, a.healthAsked, skip, a.weightDay, a.today);
}

function supplied(a: { fromHealth: readonly PhoneQuestion[]; profile: PhoneProfile; weightDay: string | null; today: string }): PhoneQuestion[] {
  const held: Record<PhoneQuestion, boolean> = { ...a.profile, birth: birthHeld(a.profile), weight: fresh(a.weightDay, a.today) };
  return QUESTIONS.filter((q) => a.fromHealth.includes(q) && held[q]);
}

function previous(step: PhoneStep, onlyMissing: boolean, skip: readonly PhoneQuestion[]): PhoneStep | null {
  return [...PHONE_STEPS].reverse().find((s) => before(s, step) && !skipped(skip, s) && !(onlyMissing && s === 'health')) ?? null;
}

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
