import * as z from '../../packages/health-core/src/zod';
import { text } from './contract-wire';

const row = z.object({ id: text, text }).check(z.meta({ id: 'MoveTestRow' }));
const clash = z.object({ heldId: text, heading: text, held: text, moving: text }).check(z.meta({ id: 'MoveTestClash' }));
export const MOVE_TEST_ANSWER = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('eligible'), rowIds: z.array(text), title: text }),
  z.object({
    kind: z.literal('preview'), from: text, to: text, question: text, rows: z.array(row),
    report: z.optional(text), clashes: z.array(clash), success: text,
  }),
  z.object({ kind: z.literal('saved'), record: text, erase: z.optional(text) }),
  z.object({ kind: z.literal('changed'), message: text }),
  z.object({ kind: z.literal('invalid'), reason: text, message: text }),
]).check(z.meta({ id: 'MoveTestAnswer', open: true }));

export type MoveTestAnswer = z.infer<typeof MOVE_TEST_ANSWER>;
