import * as z from '../../packages/health-core/src/zod';
import { LPA_UNITS, UNIT_SYSTEMS } from '../../packages/health-core/src/units';

const units = z.enum(UNIT_SYSTEMS);
const day = z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/));
const shown = {
  units, lpaUnit: z.enum(LPA_UNITS), epoch: z.int().check(z.nonnegative()),
  choices: z.record(z.string(), units),
};
const id = z.string().check(z.minLength(1));
const value = { ...shown, day, text: z.string(), editing: z.boolean() };
const original = z.strictObject({
  systolic: z.nullable(z.string()), diastolic: z.nullable(z.string()),
  systolicValue: z.nullable(z.number()), diastolicValue: z.nullable(z.number()),
});

export const TYPED_ENTRY_ASK = z.discriminatedUnion('kind', [
  z.strictObject({ ...value, kind: z.literal('add'), metric: id }),
  z.strictObject({ ...value, kind: z.literal('labAdd'), series: id, labUnit: z.string() }),
  z.strictObject({ ...value, kind: z.literal('labAddName'), name: id, labUnit: z.string() }),
  z.strictObject({ ...value, kind: z.literal('correct'), id, metric: id, labUnit: z.optional(z.string()) }),
  z.strictObject({
    ...shown, day, kind: z.literal('bloodPressure'), systolic: z.string(), diastolic: z.string(),
    editing: z.nullable(z.enum(['systolic', 'diastolic'])),
    replace: z.optional(z.strictObject({ pairIds: z.array(id).check(z.minLength(1)), original: z.optional(original) })),
  }),
]);

const sex = z.nullable(z.enum(['male', 'female']));
const birth = z.strictObject({ year: z.nullable(z.int()), month: z.nullable(z.int()) });
const box = z.strictObject({ us: z.boolean(), text: z.string(), feet: z.string(), inches: z.string() });
export const ONBOARDING_ANSWER_ASK = z.discriminatedUnion('step', [
  z.strictObject({ step: z.literal('sex'), sex, saved: sex }),
  z.strictObject({ step: z.literal('birth'), birth, saved: birth, today: z.string() }),
  z.strictObject({
    step: z.enum(['weight', 'height']), ...shown, day, edited: z.boolean(), box,
    switched: z.optional(z.strictObject({ typed: box, converted: box })), recordWeight: z.nullable(z.number()),
  }),
]);

const result = { message: z.nullable(z.string()), editJson: z.nullable(z.string()) };
export const TYPED_ENTRY = z.object({ ...result, canSave: z.boolean() }).check(z.meta({ id: 'TypedEntryResult' }));
export const ONBOARDING_ANSWER = z.object({ ...result, canContinue: z.boolean() }).check(z.meta({ id: 'OnboardingAnswerResult' }));
