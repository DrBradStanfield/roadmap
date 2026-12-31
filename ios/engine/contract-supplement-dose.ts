import * as z from '../../packages/health-core/src/zod';

export const SUPPLEMENT_DOSE_ASK = z.strictObject({ text: z.string(), stored: z.nullable(z.number()), shown: z.string(), unit: z.optional(z.string()), previousUnit: z.optional(z.string()) });

export const SUPPLEMENT_DOSE_SAVE = z.object({ dose: z.nullable(z.number()) }).check(z.meta({ id: 'SupplementDoseSave' }));

export const SUPPLEMENT_SEARCH_ASK = z.strictObject({
  search: z.string(), choices: z.array(z.strictObject({ key: z.string(), name: z.string() })), taken: z.array(z.string()),
  own: z.optional(z.string()),
});

// `state`: empty, listed, recorded (taken now), or new.
// A choice uses its key. The person's typed name has kind "custom" and a null key.
export const SUPPLEMENT_SEARCH = z.object({
  state: z.string(),
  options: z.array(z.object({ kind: z.string(), key: z.nullable(z.string()), name: z.string() }).check(z.meta({ id: 'SupplementSearchOption' }))),
  named: z.optional(z.string()),
}).check(z.meta({ id: 'SupplementSearch' }));
