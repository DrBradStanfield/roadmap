// US-25 AC60. The fields the app reads from uploadVerdictsJson.
import * as z from '../../packages/health-core/src/zod';
import { maybe } from './contract-upload-view';

const limit = maybe(z.int());
// Closed: a verdict this build does not list fails the read, so the app keeps nothing, as before AC60.
const verdict = z.enum(['keep', 'tooLarge', 'unsupported', 'hidden']).check(z.meta({ id: 'UploadVerdict' }));
export const UPLOAD_VERDICTS = z.object({
  limits: z.object({
    fileBytes: z.int(), zipMembers: z.int(), folderBytes: z.int(),
    pdfPages: limit, textPageChars: limit, photoPx: limit, filesPerPick: limit, textPageThreshold: limit,
  }).check(z.meta({ id: 'UploadLimits' })),
  files: z.array(verdict), zipMembers: z.array(verdict),
  fileTypes: maybe(z.record(z.string(), z.string())),
}).check(z.meta({ id: 'UploadVerdicts' }));
