/**
 * The shared upload's state, events and effects as Zod schemas, for a caller that holds the state
 * as text and must check it where it re-enters (the iPhone's engine doors, ios/engine/upload-doors.ts;
 * design PR 12, US-52 AC8c). Pinned both ways to upload-flow.ts's hand-written types at compile time
 * (`pin` below): a phase, status, event or effect added to one and not the other fails `tsc`.
 * upload-flow.property.test.ts round-trips every state, event and effect it generates through them.
 *
 * Strict: an object with a key its schema does not name is refused, so a caller runs exactly the
 * branch the check chose (a choice that is both a tick and a day is no choice). Run the PARSED
 * value, never the input. The one exception is a read's extraction, the server's answer: every
 * field the review, the plan or the save reads is checked; a field no code reads is kept as sent.
 */
import * as z from './zod';
import { COMPARATORS } from './lab-limits';
import { LAB_CATALOG } from './lab-catalog';
import type { AdditionalLabValue, DocumentResult, ExtractedValue, RefusedLabValue, UnifiedExtractionResult } from './lab-extraction';
import { LPA_UNITS, UNIT_SYSTEMS } from './units';
import type { ChoiceChange, FileChoices } from './upload-choices';
import { NOT_SAVED_REASONS } from './import-review';
import { isLabUnitWord, LAB_UNIT_BLANK, MEASUREMENT_REFUSAL_REASONS } from './product-events';
import { METRIC_TYPES } from './validation';
import { GATE_WORDS_MAX, NETWORK_FAILURES, UPLOAD_FAILURES, type UploadFailure } from './upload-failure';
import { UPLOAD_READERS } from './upload-rules';
import type { UploadEffect, UploadEvent, UploadState } from './upload-flow';

const text = z.string();
export const maybeText = z.nullable(z.string());
const count = z.number().check(z.int(), z.nonnegative());
export const platform = z.enum(['web', 'phone']);
const reader = z.optional(z.enum(UPLOAD_READERS));
const comparator = z.optional(z.enum(COMPARATORS));
const day = { recordedAt: z.optional(text), printedMonth: z.optional(text) };
const confidence = z.enum(['high', 'medium', 'low']);

// --- The server's read (lab-extraction.ts UnifiedExtractionResult, as forWidget answers it) ---------
// Each row's shape is pinned strict to its type, then read loose, so a field a newer server adds passes.
const VALUE = z.object({
  metric: text, valueSI: z.number(), displayValue: z.number(), displayUnit: text, displaySystem: z.enum(UNIT_SYSTEMS),
  confidence, question: z.optional(text), printedName: z.optional(text), ...day, unitGuessed: z.optional(z.literal(true)), comparator,
});
const ADDITIONAL = z.object({
  name: text, value: z.number(), unit: text, referenceLow: z.optional(z.nullable(z.number())), referenceHigh: z.optional(z.nullable(z.number())),
  printedName: z.optional(text), ...day, comparator, confidence: z.optional(confidence), question: z.optional(text),
});
const REFUSED = z.object({ metric: text, value: z.number(), unit: text, reason: text, ...day });
const DOCUMENT = z.object({
  classification: text, title: text, documentDate: maybeText, contentMarkdown: text, summary: z.optional(text), metadata: z.record(z.string(), z.unknown()),
});
const loose = <S extends z.core.$ZodShape>(o: z.ZodMiniObject<S>) => z.looseObject(o.shape);
/** The server's read, checked where it enters (an `answered` event, a stream's last line, a stored state). */
export const UPLOAD_EXTRACTION = z.pipe(z.looseObject({
  classification: text,
  reportDate: maybeText,
  values: z.array(loose(VALUE)),
  additionalValues: z.array(loose(ADDITIONAL)),
  // A read with nothing unrecognised may leave it out (lab-extraction.ts unifiedResultSchema).
  unrecognized: z.optional(z.array(text)),
  document: z.nullable(loose(DOCUMENT)),
  droppedValueCount: z.optional(count),
  // `reason` stays text: an older server may send a word this build does not know (unreadLines).
  unreadValues: z.optional(z.array(z.looseObject({ name: text, reason: text, recordedAt: z.optional(text) }))),
  refusedValues: z.optional(z.array(loose(REFUSED))),
}), z.transform((x) => x as unknown as UnifiedExtractionResult));

// --- The machine (upload-flow.ts) --------------------------------------------------------------
const strict = z.strictObject;
/** A core value's unit as typed (cell-unit.ts `CellUnit`), null for a lab. */
const cellUnitWord = z.enum([...UNIT_SYSTEMS, ...LPA_UNITS]);
const cellUnit = z.nullable(cellUnitWord);
const documentFix = strict({ title: z.optional(text), kind: z.optional(text), date: z.optional(maybeText) });
/** The web's letter also takes the screening box's tick (upload-screening.ts); the phone's never does. */
const webDocumentFix = z.extend(documentFix, { screening: z.optional(z.boolean()) });
const choices = strict({
  ticks: z.record(z.string(), z.boolean()), testDay: maybeText, previousDay: maybeText,
  replace: z.record(z.string(), z.string()), edits: z.record(z.string(), z.number()), document: webDocumentFix,
  columnDays: z.optional(z.record(z.string(), z.string())), typed: z.optional(z.record(z.string(), strict({ text: z.string(), unit: cellUnit }))),
  editUnits: z.optional(z.record(z.string(), cellUnitWord)),
});
const failReason = z.enum(['unreadable', 'bytesUnreadable', 'zipUnreadable', 'zipEmpty', 'timeout', 'busy', 'dailyLimit', 'declined', 'tooLong', 'server', 'network', 'keyRefused', 'noCredit', 'keyRateLimit', 'noKey', 'appRefused', 'tooLarge', 'cannotAttest', 'attestFailed']);
/** An App Attest step or code: a short word, nothing else from the error (US-52 AC7e). */
export const ATTEST_PART = z.string().check(z.regex(/^[A-Za-z0-9_-]{1,24}$/));
/** upload-failure.ts FailDetail: the server's own words, as text; the App Attest step and code; or how the request failed. */
export const NETWORK_FAILURE = z.enum(NETWORK_FAILURES);
const failDetail = z.union([strict({ message: z.string().check(z.minLength(1), z.maxLength(GATE_WORDS_MAX)) }), strict({ stage: ATTEST_PART, code: ATTEST_PART }),
  strict({ network: NETWORK_FAILURE })]);
const runRefusal = z.enum(['dailyLimit', 'noKey', 'server']);
const status = z.discriminatedUnion('s', [
  strict({ s: z.literal('unlisted') }),
  strict({ s: z.literal('listing') }),
  strict({ s: z.literal('waiting') }),
  strict({ s: z.literal('hashing') }),
  strict({ s: z.literal('hashed') }),
  strict({ s: z.literal('known'), as: z.enum(['document', 'labReport', 'legacy']), archiveOnly: z.boolean() }),
  strict({ s: z.literal('refused'), verdict: z.enum(['tooLarge', 'unsupported', 'tooMany']), more: z.optional(z.number().check(z.int(), z.positive())) }),
  strict({ s: z.literal('converting') }),
  strict({ s: z.literal('ready'), attempt: count }),
  strict({ s: z.literal('sending'), attempt: count }),
  strict({ s: z.literal('read'), extraction: UPLOAD_EXTRACTION, choices }),
  strict({ s: z.literal('failed'), reason: failReason, attempt: count, detail: z.optional(failDetail) }),
  strict({ s: z.literal('stopped') }),
]);
const file = strict({
  id: text, name: text, zip: z.optional(text), bytes: z.number(), hash: maybeText, original: z.optional(z.literal(false)),
  pages: z.nullable(strict({ count, truncated: z.boolean() })), status,
});
const pick = { platform, reader, run: count, files: z.array(file), started: text, firstRead: maybeText };
const notSavedReason = z.enum(NOT_SAVED_REASONS);
const reviewed = z.optional(z.array(strict({ file: text, ref: text, lab: z.boolean() })));
/** Every key a lab refusal can name (record-edits-bulk.ts bulkAppendValues): a catalogue entry's, or a core blood test's. */
export const REFUSED_CODE_KEYS: ReadonlySet<string> = new Set<string>([...LAB_CATALOG.map((e) => e.key), ...METRIC_TYPES]);
const outcome = strict({
  values: count, documents: count, archived: count, unstored: z.optional(count), skippedValues: z.optional(count), skippedLabValues: z.optional(count), screenings: z.optional(count),
  refused: z.optional(z.array(z.union([strict({ label: text, reason: notSavedReason }), strict({ line: text })]))),
  // Closed words only (US-12 AC6): a key the writer cannot emit or a unit that is no unit word is refused, so no value rides in one.
  refusedCodes: z.optional(z.array(z.union([
    strict({ kind: z.literal('measurement'), reason: z.enum(MEASUREMENT_REFUSAL_REASONS), metricType: z.optional(z.enum(METRIC_TYPES)) }),
    strict({ kind: z.literal('lab'), key: text.check(z.refine((k) => REFUSED_CODE_KEYS.has(k))), reason: z.enum(['unit', 'value']), unit: z.optional(text.check(z.refine((u) => u === LAB_UNIT_BLANK || isLabUnitWord(u)))) }),
  ]))),
});

export const UPLOAD_STATE = z.discriminatedUnion('phase', [
  strict({ phase: z.literal('choosing'), platform, reader, run: count }),
  strict({ phase: z.literal('consent'), ...pick }),
  strict({ phase: z.literal('open'), ...pick }),
  strict({ phase: z.literal('saving'), ...pick, attempt: count, reviewed, erase: z.optional(text) }),
  strict({ phase: z.literal('saveFailed'), ...pick, attempt: count, message: text }),
  strict({ phase: z.literal('done'), ...pick, outcome }),
  strict({ phase: z.literal('failed'), ...pick, refused: z.nullable(runRefusal) }),
]);

/** Strict branches: a change naming two kinds (a tick and a day) matches none and is refused. */
const phoneChanges = [
  strict({ tick: text, on: z.boolean() }),
  strict({ testDay: maybeText }),
  strict({ previousDay: maybeText }),
  strict({ replace: text, correctsId: maybeText }),
  strict({ edit: text, value: z.nullable(z.number()) }),
  strict({ document: documentFix }),
] as const;
/** The changes the iPhone's page makes: its door takes no other (ios/engine/upload-doors.ts, US-13 AC24). */
export const PHONE_CHANGE = z.union(phoneChanges);
/** Every change: the web's review adds a dated previous column's day, text typed into a row, and a letter's screening tick. */
const change = z.union([...phoneChanges, strict({ columnDay: text, day: maybeText }), strict({ typed: text, text: z.string(), unit: cellUnit, saved: z.optional(z.nullable(strict({ text: z.string(), unit: z.string(), value: z.number(), comparator: z.nullable(z.enum(COMPARATORS)) }))) }), strict({ document: webDocumentFix })]);
const failure = z.enum(UPLOAD_FAILURES);

/** Each event by its type, for a caller that sends some of them in a shape of its own (the doors' wire). */
export const UPLOAD_EVENTS = {
  picked: strict({ type: z.literal('picked'), files: z.array(strict({ id: text, name: text, bytes: z.number(), kind: z.enum(['file', 'zip']), original: z.optional(z.literal(false)) })), needsConsent: z.boolean(), now: text }),
  consented: strict({ type: z.literal('consented') }),
  listed: strict({ type: z.literal('listed'), run: count, zip: text, members: z.array(strict({ id: text, name: text, bytes: z.number() })) }),
  zipFailed: strict({ type: z.literal('zipFailed'), run: count, zip: text }),
  hashed: strict({ type: z.literal('hashed'), run: count, id: text, hash: text, known: z.nullable(strict({ as: z.enum(['document', 'labReport']), archiveOnly: z.boolean() })) }),
  hashFailed: strict({ type: z.literal('hashFailed'), run: count, id: text }),
  converted: strict({ type: z.literal('converted'), run: count, id: text, pages: count, truncated: z.boolean() }),
  convertFailed: strict({ type: z.literal('convertFailed'), run: count, id: text, reason: z.enum(['unreadable', 'timeout']) }),
  answered: strict({ type: z.literal('answered'), run: count, id: text, extraction: UPLOAD_EXTRACTION, legacy: z.boolean(), now: text }),
  sendFailed: strict({ type: z.literal('sendFailed'), run: count, id: text, failure, detail: z.optional(failDetail) }),
  runRefused: strict({ type: z.literal('runRefused'), run: count, reason: runRefusal }),
  retry: strict({ type: z.literal('retry'), id: text }),
  stop: strict({ type: z.literal('stop') }),
  chose: strict({ type: z.literal('chose'), id: text, change, now: text }),
  replacesLost: strict({ type: z.literal('replacesLost'), lost: z.array(strict({ id: text, ref: text })) }),
  saveStarted: strict({ type: z.literal('saveStarted'), reviewed, erase: z.optional(text) }),
  saved: strict({ type: z.literal('saved'), run: count, attempt: count, outcome }),
  saveFailed: strict({ type: z.literal('saveFailed'), run: count, attempt: count, message: text }),
  close: strict({ type: z.literal('close') }),
  discard: strict({ type: z.literal('discard') }),
};
const E = UPLOAD_EVENTS;
export const UPLOAD_EVENT = z.discriminatedUnion('type', [
  E.picked, E.consented, E.listed, E.zipFailed, E.hashed, E.hashFailed, E.converted, E.convertFailed, E.answered,
  E.sendFailed, E.runRefused, E.retry, E.stop, E.chose, E.replacesLost, E.saveStarted, E.saved, E.saveFailed, E.close, E.discard,
]);

const ids = z.array(text);
export const UPLOAD_EFFECT = z.discriminatedUnion('type', [
  strict({ type: z.literal('list'), run: count, id: text }),
  strict({ type: z.literal('hash'), run: count, id: text }),
  strict({ type: z.literal('convert'), run: count, id: text }),
  strict({ type: z.literal('send'), run: count, id: text, attempt: count, flags: strict({ ownDates: z.boolean(), undatedPrev: z.boolean(), refusedRows: z.boolean() }) }),
  strict({ type: z.literal('abort'), run: count, ids }),
  strict({ type: z.literal('forget'), run: count, ids }),
  strict({ type: z.literal('save'), run: count, attempt: count }),
]);

// The pin: each schema's type and the hand-written one are assignable both ways, or `tsc` fails here.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const pin = <T extends true>(): T => true as T;
pin<Same<z.infer<typeof UPLOAD_STATE>, UploadState>>();
pin<Same<z.infer<typeof UPLOAD_EVENT>, UploadEvent>>();
pin<Same<z.infer<typeof UPLOAD_EFFECT>, UploadEffect>>();
pin<Same<z.infer<typeof change>, ChoiceChange>>();
pin<Same<z.infer<typeof choices>, FileChoices>>();
pin<Same<z.infer<typeof failure>, UploadFailure>>();
pin<Same<z.infer<typeof VALUE>, ExtractedValue>>();
pin<Same<z.infer<typeof ADDITIONAL>, AdditionalLabValue>>();
pin<Same<z.infer<typeof REFUSED>, RefusedLabValue>>();
pin<Same<z.infer<typeof DOCUMENT>, DocumentResult>>();
