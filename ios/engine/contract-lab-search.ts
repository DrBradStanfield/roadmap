// US-25 AC60. The fields the app reads from labSearchJson.
import * as z from '../../packages/health-core/src/zod';

export const LAB_SEARCH = z.array(z.object({
  name: z.string(), key: z.string(), kind: z.string(), units: z.array(z.string()),
}).check(z.meta({ id: 'LabSearchMatch' })));
