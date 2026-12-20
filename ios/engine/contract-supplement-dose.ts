// US-06 AC35, AC36: the supplement sheets' optional doors, each ask parsed once where it enters, and their answers.
// supplementDoseSaveJson: what the iPhone's supplement sheet sends on Save (health-core supplement-sheet.ts
// `supplementDoseSave`). supplementSearchJson: the add search's rows in order (`supplementSearchOptions`).
import * as z from '../../packages/health-core/src/zod';

export const SUPPLEMENT_DOSE_ASK = z.strictObject({ text: z.string(), stored: z.nullable(z.number()), shown: z.string() });

export const SUPPLEMENT_DOSE_SAVE = z.object({ dose: z.nullable(z.number()) }).check(z.meta({ id: 'SupplementDoseSave' }));

export const SUPPLEMENT_SEARCH_ASK = z.strictObject({
  search: z.string(), choices: z.array(z.strictObject({ key: z.string(), name: z.string() })), taken: z.array(z.string()),
});

/** `state`: empty, listed, recorded (a supplement taken now) or new. Each option: a choice by its `key`, or the typed
 *  name added as the person's own (`kind` custom, `key` null). */
export const SUPPLEMENT_SEARCH = z.object({
  state: z.string(),
  options: z.array(z.object({ kind: z.string(), key: z.nullable(z.string()), name: z.string() }).check(z.meta({ id: 'SupplementSearchOption' }))),
}).check(z.meta({ id: 'SupplementSearch' }));
