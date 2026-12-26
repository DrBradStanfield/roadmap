import * as z from '../../packages/health-core/src/zod';
import { text } from './contract-wire';

const value = z.object({ rowId: text, ids: z.array(text), body: text }).check(z.meta({ id: 'RemovableValue' }));
export const REMOVE_VALUE_ANSWER = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('offer'), values: z.array(value), action: text, title: text, remove: text, keep: text, changed: text }),
  z.object({ kind: z.literal('saved'), record: text, erase: z.optional(text) }),
  z.object({ kind: z.literal('changed'), message: text }),
]).check(z.meta({ id: 'RemoveValueAnswer', open: true }));

export const OTHER_UNIT = z.nullable(z.object({ unit: text, question: text, action: text }).check(z.meta({ id: 'OtherUnitOffer' })));
