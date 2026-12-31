// US-54 AC14: onboardingPlanJson's ask, parsed once where it enters, and its answer, the iPhone's onboarding plan
// (health-core onboarding-steps.ts `phone.plan`). Days are the phone's local Gregorian days, YYYY-MM-DD.
import { PHONE_STEPS, QUESTIONS } from '../../packages/health-core/src/onboarding-steps';
import * as z from '../../packages/health-core/src/zod';

const day = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/));

export const ONBOARDING_PLAN_ASK = z.strictObject({
  healthPage: z.optional(z.boolean()),
  profile: z.strictObject({ sex: z.boolean(), birth: z.union([z.boolean(), z.strictObject({ year: z.int(), month: z.nullable(z.int()), today: z.string() })]), height: z.boolean() }),
  hasWeight: z.boolean(), weightDay: z.nullable(day), today: day,
  healthAsked: z.boolean(), onlyMissing: z.boolean(), fromHealth: z.array(z.enum(QUESTIONS)),
});

const step = z.enum(PHONE_STEPS).check(z.meta({ id: 'OnboardingPlanPage' }));

export const ONBOARDING_PLAN = z.object({
  needsFlow: z.optional(z.boolean()),
  supplied: z.array(step),
  first: step,
  steps: z.array(z.object({ step, next: z.nullable(step), previous: z.nullable(step) }).check(z.meta({ id: 'OnboardingPlanStep' }))),
}).check(z.meta({ id: 'OnboardingPlanAnswer' }));
