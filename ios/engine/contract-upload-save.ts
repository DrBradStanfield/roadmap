// US-25 AC60. The fields the app reads from uploadSaveJson.
import * as z from '../../packages/health-core/src/zod';
import { maybe } from './contract-upload-view';

export const UPLOAD_SAVE = z.object({
  ok: z.boolean(), record: maybe(z.string()), erase: maybe(z.string()), message: maybe(z.string()),
  outcome: maybe(z.object({
    values: z.int(), documents: z.int(), archived: z.int(), unstored: maybe(z.int()), unconfirmed: maybe(z.int()),
    skippedValues: maybe(z.int()), skippedLabValues: maybe(z.int()), labScreenings: maybe(z.int()),
    // Pass each refusal back to the engine with all its words intact.
    refused: maybe(z.array(z.record(z.string(), z.string()))),
  }).check(z.meta({ id: 'UploadSaveOutcome' }))),
}).check(z.meta({ id: 'UploadSaveResult' }));
