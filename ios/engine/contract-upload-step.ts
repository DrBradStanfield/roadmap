import * as z from '../../packages/health-core/src/zod';
import type { UploadEffect } from '../../packages/health-core/src/upload-flow';
import { flag, text } from './contract-wire';

const flags = z.object({ ownDates: flag, undatedPrev: flag, refusedRows: flag }).check(z.meta({ id: 'UploadFlags' }));
const file = { run: z.int(), id: text };
const effect = z.discriminatedUnion('type', [
  z.object({ type: z.literal('list'), ...file }),
  z.object({ type: z.literal('hash'), ...file }),
  z.object({ type: z.literal('convert'), ...file }),
  z.object({ type: z.literal('send'), ...file, attempt: z.int(), flags }),
  // The runner cancels and forgets by id alone. Both effects may drop run.
  z.object({ type: z.literal('abort'), ids: z.array(text) }),
  z.object({ type: z.literal('forget'), ids: z.array(text) }),
  z.object({ type: z.literal('save'), run: z.int(), attempt: z.int() }),
]).check(z.meta({ id: 'UploadEffect', open: true }));
type Declared = z.infer<typeof effect>;
true satisfies ([UploadEffect] extends [Declared] ? ([Declared['type']] extends [UploadEffect['type']] ? true : false) : false);
// JavaScript keeps state as text. Only effects cross the decoder.
export const UPLOAD_STEP = z.object({ effects: z.array(effect) }).check(z.meta({ id: 'UploadEffects' }));
