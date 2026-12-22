import * as z from '../../packages/health-core/src/zod';
import { text } from './contract-wire';

export const APPLE_HEALTH_DAYS_ANSWER = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('off') }),
  z.object({ kind: z.literal('mine') }),
  z.object({ kind: z.literal('other') }),
  z.object({ kind: z.literal('recordChanged') }),
  z.object({ kind: z.literal('erased'), warning: text }),
]).check(z.meta({ id: 'AppleHealthDaysAnswer', open: true }));

export type AppleHealthDaysAnswer = z.infer<typeof APPLE_HEALTH_DAYS_ANSWER>;
