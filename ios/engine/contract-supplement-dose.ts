// US-06 AC35: supplementDoseSaveJson's ask, parsed once where it enters, and its answer, what the iPhone's supplement
// sheet sends on Save (health-core supplement-sheet.ts `supplementDoseSave`).
import * as z from '../../packages/health-core/src/zod';

export const SUPPLEMENT_DOSE_ASK = z.strictObject({ text: z.string(), stored: z.nullable(z.number()), shown: z.string() });

export const SUPPLEMENT_DOSE_SAVE = z.object({ dose: z.nullable(z.number()) }).check(z.meta({ id: 'SupplementDoseSave' }));
