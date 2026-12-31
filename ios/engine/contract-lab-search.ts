// US-25 AC60, US-83 AC5. The fields the apps read from labSearchJson and bloodTestSearchJson.
import * as z from '../../packages/health-core/src/zod';

export const LAB_SEARCH = z.array(z.object({
  name: z.string(), key: z.string(), kind: z.string(), units: z.array(z.string()),
}).check(z.meta({ id: 'LabSearchMatch' })));

export const BLOOD_TEST_SEARCH_ASK = z.strictObject({
  search: z.string(), offersPsa: z.boolean(),
  held: z.array(z.strictObject({ id: z.string(), key: z.string(), core: z.boolean(), label: z.string(), unit: z.string() })),
});

export const BLOOD_TEST_SEARCH = z.object({
  tests: z.array(z.object({ row: z.nullable(z.string()), name: z.string(), units: z.array(z.string()) }).check(z.meta({ id: 'BloodTestFound' }))),
  add: z.nullable(z.string()),
}).check(z.meta({ id: 'BloodTestSearch' }));
