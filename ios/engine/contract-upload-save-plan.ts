// US-25 AC60. The fields the app reads from uploadSavePlanJson.
import * as z from '../../packages/health-core/src/zod';
import { block } from './contract-required-answers';
import { maybe } from './contract-upload-view';

export const UPLOAD_SAVE_PLAN = z.object({
  documents: z.array(z.object({
    fileId: z.string(),
    fields: z.object({ contentMd: z.string(), blocks: maybe(z.array(block)) }).check(z.meta({ id: 'UploadLetterFields' })),
  }).check(z.meta({ id: 'UploadLetter' }))),
}).check(z.meta({ id: 'UploadSavePlan' }));
