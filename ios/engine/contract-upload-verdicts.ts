// US-25 AC60. The fields the app reads from uploadVerdictsJson.
import * as z from '../../packages/health-core/src/zod';
import { maybe } from './contract-upload-view';
import type { FileVerdict } from '../../packages/health-core/src/upload-rules';

const limit = maybe(z.int());
// Closed: a verdict this build does not list fails the read, so the app keeps nothing, as before AC60.
const verdict = z.enum(['keep', 'tooLarge', 'unsupported', 'hidden']).check(z.meta({ id: 'UploadVerdict' }));
// The list is the shared rule's list: a verdict added there without one here fails the typecheck, not a phone's read.
type Declared = z.infer<typeof verdict>;
export const VERDICTS_MATCH: [FileVerdict] extends [Declared] ? ([Declared] extends [FileVerdict] ? true : never) : never = true;
export const UPLOAD_VERDICTS = z.object({
  limits: z.object({
    fileBytes: z.int(), zipMembers: z.int(), folderBytes: z.int(),
    pdfPages: limit, textPageChars: limit, photoPx: limit, filesPerPick: limit, textPageThreshold: limit,
    pdfRenderScale: maybe(z.number()), pdfMaxRenderSide: limit, pdfJpegQuality: maybe(z.number()),
  }).check(z.meta({ id: 'UploadLimits' })),
  files: z.array(verdict), zipMembers: z.array(verdict),
  fileTypes: maybe(z.record(z.string(), z.string())),
}).check(z.meta({ id: 'UploadVerdicts' }));
