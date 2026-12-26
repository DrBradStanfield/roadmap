import * as z from '../../packages/health-core/src/zod';
import { medicine } from './contract-required-answers';

const status = z.enum(['taking', 'notTaking', 'notTolerated']);
const mg = z.number();
// Swift leaves a nil field out.
export const MEDICINE_SHEET_ASK = z.strictObject({
  row: medicine,
  held: z.strictObject({
    status, drug: z.optional(z.string()),
    dose: z.optional(z.union([
      z.strictObject({ kind: z.literal('listed'), mg }), z.strictObject({ kind: z.literal('held'), mg }),
      z.strictObject({ kind: z.literal('typed'), text: z.string() }), z.strictObject({ kind: z.literal('notSure') }),
    ])),
  }),
});

// `kind`: wait, close or write. Only write carries an answer.
export const MEDICINE_SHEET_SAVE = z.object({
  kind: z.string(),
  answer: z.optional(z.object({ key: z.string(), status: z.string(), drug: z.nullable(z.string()), dose: z.nullable(z.number()) })
    .check(z.meta({ id: 'MedicineSheetAnswer' }))),
}).check(z.meta({ id: 'MedicineSheetSave' }));
