// US-25 AC64. Only the generators need these declarations. The engine sends the same text.
import * as z from '../../packages/health-core/src/zod';
import { MOVE_TEST_ANSWER } from './contract-move-test';
import { BP_ADVANCE_WORDS } from '../../packages/health-core/src/bp-advance';
import { cloudWords, FAILURE_KINDS } from './cloud-words';
import type { ChatConversationSummary } from '../../packages/health-core/src/chat-session';
import type { ChatFileMessage } from '../../packages/health-core/src/chat-history';
import type { DoorName, EVENTS } from './contract';
import { flag, number, text } from './contract-wire';
import { sections } from './contract-required-answers';
import { maybe } from './contract-upload-view';
import type { EraseReason } from '../../packages/health-core/src/record-session';

const summary = z.object({ id: text, title: text, summary: text }).check(z.meta({ id: 'LibrarySummary' }));
const group = z.object({ title: text, pages: z.array(summary) }).check(z.meta({ id: 'LibraryGroup' }));
const block = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('paragraph'), text }),
  z.object({ kind: z.literal('bullets'), items: z.array(text) }),
  z.object({ kind: z.literal('steps'), items: z.array(text) }),
  z.object({ kind: z.literal('view'), label: text, paragraphs: z.array(text) }),
  z.object({ kind: z.literal('note'), text }),
]).check(z.meta({ id: 'LibraryBlock', open: true }));
export const section = z.object({ heading: text, blocks: z.array(block) }).check(z.meta({ id: 'LibrarySection' }));
export const source = z.object({ label: text, url: text }).check(z.meta({ id: 'LibrarySource' }));
const page = z.object({
  ...summary.shape, group: text, sections: z.array(section), sources: z.array(source),
}).check(z.meta({ id: 'LibraryPage' }));

const view = z.object({
  record: text, erase: text, session: z.int(), eraseEpoch: maybe(z.int()),
}).check(z.meta({ id: 'CloudRecordView' }));
// US-11 AC19, US-25 AC16 (leads M6, S58a): why the erase stopped, typed, and the shared words for an
// erase that did not land. Optional, so an older app reads the answer as before. Every reason, and no
// other: `satisfies` fails the build when health-core's EraseReason gains or loses one.
const ERASE_REASONS = { unreachable: true, 'not-saved': true, failed: true } satisfies Record<EraseReason, true>;
const eraseReason = z.enum(Object.keys(ERASE_REASONS) as [EraseReason, ...EraseReason[]])
  .check(z.meta({ id: 'EraseReason', open: true }));
const erase = z.object({
  success: flag, error: maybe(text), erased: flag, chatErased: maybe(flag), cloudChatErased: maybe(flag),
  cloudChatProblem: maybe(text), warning: maybe(text), view: maybe(view),
  reason: maybe(eraseReason), words: maybe(text),
  // US-25 AC16c: the reminders tokens the app asks the server to stop. An older engine sends none.
  cancel: maybe(z.array(text)),
}).check(z.meta({ id: 'CloudEraseAnswer' }));

const write = z.object({
  syncId: text, version: z.int(), day: text, values: z.record(text, number),
}).check(z.meta({ id: 'HealthWrite' }));

/** A door that answers one bare word, read as an open enum. `names`: a case name for a value that cannot be one. */
const word = (id: string, values: readonly string[], names?: Record<string, string>) =>
  z.enum(values).check(z.meta({ id, wire: 'word', open: true, ...(names && { names }) }));

// Keep the fields tied to health-core. Swift accepts any role string and either boolean.
type ChatFields<T> = { [K in keyof T]-?: T[K] extends string ? typeof text : T[K] extends true | undefined ? typeof fallback : never };
const fallback = maybe(flag);
const conversation = z.object({
  id: text, title: text, createdAt: text, updatedAt: text,
} satisfies ChatFields<ChatConversationSummary>).check(z.meta({ id: 'ChatConversation' }));
const message = z.object({
  id: text, role: text, content: text, createdAt: text, isFallback: fallback,
} satisfies ChatFields<Omit<ChatFileMessage, 'notSaved'>>).check(z.meta({ id: 'ChatMessage' }));

const rules = z.object({ version: z.int() }).check(z.meta({ id: 'ClinicalRulesVersion' }));

export const readerAnswers = {
  moveTestJson: MOVE_TEST_ANSWER,
  documentSave: z.object({
    ok: flag.check(z.refine((ok) => ok)), record: text, erase: z.optional(text),
    saved: z.int(), unstored: z.int(), stored: z.nullable(flag), stale: flag,
  }).check(z.meta({ id: 'DocumentSaveAnswer' })),
  fileNamesJson: z.array(text),
  numberJson: z.nullable(number),
  sectionsJson: sections,
  medicationRecordsRulesJson: rules,
  labResultsRulesJson: rules,
  erasePhoneJson: z.object({ record: text, chatHistory: maybe(text) }).check(z.meta({ id: 'PhoneEraseAnswer' })),
  chatListJson: z.array(conversation),
  chatMessagesJson: z.array(message),
  chatDeleteJson: text,
  chatRecordExchangeJson: z.object({ value: text, saved: maybe(flag) }).check(z.meta({ id: 'ChatRecorded', wire: 'whole' })),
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

// The host uses its own words for a failure. It never reads the engine's detail.
const problem = z.enum(FAILURE_KINDS).check(z.meta({ id: 'SyncFailureKind', open: true }));
export const eventPayloads = {
  // eraseHeldWords: US-10 AC23, the held-erase words, said in place of the kind's own.
  failed: z.object({ kind: maybe(problem), eraseEpoch: maybe(z.int()), phase: maybe(text), eraseHeldWords: maybe(text) }).check(z.meta({ id: 'FailedEvent' })),
  synced: word('SyncedEvent', cloudWords.synced, { '': 'noRead' }),
} satisfies Partial<Record<typeof EVENTS[number], z.ZodMiniType>>;
