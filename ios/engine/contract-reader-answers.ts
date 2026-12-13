// US-25 AC64. Only the generators need these declarations. The engine sends the same text.
import * as z from '../../packages/health-core/src/zod';
import { BP_ADVANCE_WORDS } from '../../packages/health-core/src/bp-advance';
import { cloudWords } from './cloud-words';
import type { DoorName } from './contract';
import { flag, number, text } from './contract-wire';
import { maybe } from './contract-upload-view';

const summary = z.object({ id: text, title: text, summary: text }).check(z.meta({ id: 'LibrarySummary' }));
const group = z.object({ title: text, pages: z.array(summary) }).check(z.meta({ id: 'LibraryGroup' }));
const block = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('paragraph'), text }),
  z.object({ kind: z.literal('bullets'), items: z.array(text) }),
  z.object({ kind: z.literal('steps'), items: z.array(text) }),
  z.object({ kind: z.literal('view'), label: text, paragraphs: z.array(text) }),
  z.object({ kind: z.literal('note'), text }),
]).check(z.meta({ id: 'LibraryBlock', open: true }));
const section = z.object({ heading: text, blocks: z.array(block) }).check(z.meta({ id: 'LibrarySection' }));
const source = z.object({ label: text, url: text }).check(z.meta({ id: 'LibrarySource' }));
const page = z.object({
  ...summary.shape, group: text, sections: z.array(section), sources: z.array(source),
}).check(z.meta({ id: 'LibraryPage' }));

const view = z.object({
  record: text, erase: text, session: z.int(), eraseEpoch: maybe(z.int()),
}).check(z.meta({ id: 'CloudRecordView' }));
const erase = z.object({
  success: flag, error: maybe(text), erased: flag, chatErased: maybe(flag), cloudChatErased: maybe(flag),
  cloudChatProblem: maybe(text), warning: maybe(text), view: maybe(view),
}).check(z.meta({ id: 'CloudEraseAnswer' }));

const write = z.object({
  syncId: text, version: z.int(), day: text, values: z.record(text, number),
}).check(z.meta({ id: 'HealthWrite' }));

/** A door that answers one bare word, read as an open enum. `names`: a case name for a value that cannot be one. */
const word = (id: string, values: readonly string[], names?: Record<string, string>) =>
  z.enum(values).check(z.meta({ id, wire: 'word', open: true, ...(names && { names }) }));

export const readerAnswers = {
  libraryIndexJson: z.object({ groups: z.array(group) }).check(z.meta({ id: 'LibraryIndex' })),
  libraryPageJson: z.nullable(page),
  aboutPageFor: z.nullable(z.object({ id: text, title: text }).check(z.meta({ id: 'LibraryLink' }))),
  cloudRefresh: word('CloudRefreshAnswer', cloudWords.cloudRefresh),
  cloudFlush: word('CloudFlushAnswer', cloudWords.cloudFlush),
  cloudClose: word('CloudCloseAnswer', cloudWords.cloudClose, { none: 'notOpen' }),
  cloudEraseHeld: word('EraseHeldAnswer', cloudWords.cloudEraseHeld, { none: 'notHeld', unknown: 'deliveryUnknown' }),
  bpSysAdvance: word('BpAdvance', BP_ADVANCE_WORDS),
  cloudOpen: view,
  cloudErase: erase,
  healthWritesJson: z.array(write),
} satisfies Partial<Record<DoorName, z.ZodMiniType>>;
