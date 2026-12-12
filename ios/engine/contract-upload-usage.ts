// US-25 AC60. The fields the app reads from uploadUsageJson.
import * as z from '../../packages/health-core/src/zod';
import { maybe } from './contract-upload-view';

const count = maybe(z.int());
export const UPLOAD_USAGE = z.object({
  known: count, failedFinal: count, firstReadSeconds: count,
}).check(z.meta({ id: 'UploadUsage' }));
