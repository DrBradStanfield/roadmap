/** Strict schemas reject unknown keys so callers run only the validated branch. Always use the parsed value, never the raw input. */
import * as z from './zod';
import { stoolTests } from './lab-extraction-parse';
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
export const count = z.number().check(z.int(), z.nonnegative());
export const platform = z.enum(['web', 'phone']);
const reader = z.optional(z.enum(UPLOAD_READERS));
const comparator = z.optional(z.enum(COMPARATORS));
const day = { recordedAt: z.optional(text), printedMonth: z.optional(text) };
const confidence = z.enum(['high', 'medium', 'low']);

// The server may add fields. Keep them, but validate every field the review, plan or save reads.
export const VALUE = z.object({
  metric: text, valueSI: z.number(), displayValue: z.number(), displayUnit: text, displaySystem: z.enum(UNIT_SYSTEMS),
  confidence, question: z.optional(text), printedName: z.optional(text), ...day, unitGuessed: z.optional(z.literal(true)), comparator,
});
export const ADDITIONAL = z.object({
  name: text, value: z.number(), unit: text, referenceLow: z.optional(z.nullable(z.number())), referenceHigh: z.optional(z.nullable(z.number())),
  printedName: z.optional(text), ...day, comparator, confidence: z.optional(confidence), question: z.optional(text),
});
export const REFUSED = z.object({ metric: text, value: z.number(), unit: text, reason: text, ...day });
const DOCUMENT = z.object({
  classification: text, title: text, documentDate: maybeText, contentMarkdown: text, summary: z.optional(text), metadata: z.record(z.string(), z.unknown()),
});
const loose = <S extends z.core.$ZodShape>(o: z.ZodMiniObject<S>) => z.looseObject(o.shape);
export const UPLOAD_EXTRACTION = z.pipe(z.looseObject({
  classification: text,
  reportDate: maybeText,
  stoolTests,
  values: z.array(loose(VALUE)),
  additionalValues: z.array(loose(ADDITIONAL)),
  // The server may omit this when nothing is unrecognised.
  unrecognized: z.optional(z.array(text)),
  document: z.nullable(loose(DOCUMENT)),
  droppedValueCount: z.optional(count),
  // Keep `reason` as text: older servers may send values this build does not know.
  unreadValues: z.optional(z.array(z.looseObject({ name: text, reason: text, recordedAt: z.optional(text) }))),
  refusedValues: z.optional(z.array(loose(REFUSED))),
}), z.transform((x) => x as unknown as UnifiedExtractionResult));

const strict = z.strictObject;
const cellUnitWord = z.enum([...UNIT_SYSTEMS, ...LPA_UNITS]);
// Unit as typed for a core value. Null for a lab.
const cellUnit = z.nullable(cellUnitWord);
const documentFix = strict({ title: z.optional(text), kind: z.optional(text), date: z.optional(maybeText) });
export const webDocumentFix = z.extend(documentFix, { screening: z.optional(z.boolean()), result: z.optional(text) });
const choices = strict({
  ticks: z.record(z.string(), z.boolean()), testDay: maybeText, previousDay: maybeText,
  replace: z.record(z.string(), z.string()), edits: z.record(z.string(), z.number()), document: webDocumentFix,
  columnDays: z.optional(z.record(z.string(), z.string())), typed: z.optional(z.record(z.string(), strict({ text: z.string(), unit: cellUnit }))),
  editUnits: z.optional(z.record(z.string(), cellUnitWord)),
});
const failReason = z.enum(['unreadable', 'bytesUnreadable', 'zipUnreadable', 'zipEmpty', 'timeout', 'busy', 'inboxLimit', 'dailyLimit', 'declined', 'tooLong', 'server', 'network', 'keyRefused', 'noCredit', 'keyRateLimit', 'noKey', 'appRefused', 'tooLarge', 'cannotAttest', 'attestFailed']);
// App Attest step or code only. Never include other error text.
export const ATTEST_PART = z.string().check(z.regex(/^[A-Za-z0-9_-]{1,24}$/));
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
  pages: z.nullable(strict({ count, truncated: z.boolean(), pageCut: z.optional(z.boolean()) })), status,
});
const pick = { shownFits: z.optional(z.array(text)), inbox: z.optional(strict({ account: text, erase: text })), platform, reader, run: count, files: z.array(file), started: text, firstRead: maybeText };
const notSavedReason = z.enum(NOT_SAVED_REASONS);
const reviewed = z.optional(z.array(strict({ file: text, ref: text, lab: z.boolean() })));
const reviewedFits = z.optional(z.array(text)), reviewedLetters = reviewedFits;
export const REFUSED_CODE_KEYS: ReadonlySet<string> = new Set<string>([...LAB_CATALOG.map((e) => e.key), ...METRIC_TYPES]);
const outcome = strict({
  values: count, documents: count, archived: count, unstored: z.optional(count), unconfirmed: z.optional(count), skippedValues: z.optional(count), skippedLabValues: z.optional(count), screenings: z.optional(count), labScreenings: z.optional(count),
  refused: z.optional(z.array(z.union([strict({ label: text, reason: notSavedReason }), strict({ line: text })]))),
  // Closed vocabulary only: reject unknown keys or unit words so no health value can ride in them.
  refusedCodes: z.optional(z.array(z.union([
    strict({ kind: z.literal('measurement'), reason: z.enum(MEASUREMENT_REFUSAL_REASONS), metricType: z.optional(z.enum(METRIC_TYPES)) }),
    strict({ kind: z.literal('lab'), key: text.check(z.refine((k) => REFUSED_CODE_KEYS.has(k))), reason: z.enum(['unit', 'value']), unit: z.optional(text.check(z.refine((u) => u === LAB_UNIT_BLANK || isLabUnitWord(u)))) }),
  ]))),
});

export const UPLOAD_STATE = z.discriminatedUnion('phase', [
  strict({ phase: z.literal('choosing'), platform, reader, run: count }),
  strict({ phase: z.literal('consent'), ...pick }),
  strict({ phase: z.literal('open'), ...pick }),
  strict({ phase: z.literal('saving'), ...pick, attempt: count, reviewed, reviewedFits, reviewedLetters, erase: z.optional(text) }),
  strict({ phase: z.literal('saveFailed'), ...pick, attempt: count, message: text }),
  strict({ phase: z.literal('done'), ...pick, outcome }),
  strict({ phase: z.literal('failed'), ...pick, refused: z.nullable(runRefusal) }),
]);

const phoneChanges = [
  strict({ tick: text, on: z.boolean() }),
  strict({ testDay: maybeText }),
  strict({ previousDay: maybeText }),
  strict({ replace: text, correctsId: maybeText }),
  strict({ edit: text, value: z.nullable(z.number()) }),
  strict({ document: documentFix }),
] as const;
export const PHONE_CHANGE = z.union(phoneChanges);
const change = z.union([...phoneChanges, strict({ columnDay: text, day: maybeText }), strict({ typed: text, text: z.string(), unit: cellUnit, saved: z.optional(z.nullable(strict({ text: z.string(), unit: z.string(), value: z.number(), comparator: z.nullable(z.enum(COMPARATORS)) }))) }), strict({ document: webDocumentFix })]);
const failure = z.enum(UPLOAD_FAILURES);

export const UPLOAD_EVENTS = {
  picked: strict({ type: z.literal('picked'), files: z.array(strict({ id: text, name: text, bytes: z.number(), kind: z.enum(['file', 'zip']), original: z.optional(z.literal(false)) })), needsConsent: z.boolean(), now: text }),
  consented: strict({ type: z.literal('consented') }),
  listed: strict({ type: z.literal('listed'), run: count, zip: text, members: z.array(strict({ id: text, name: text, bytes: z.number() })) }),
  zipFailed: strict({ type: z.literal('zipFailed'), run: count, zip: text, reason: z.optional(z.literal('tooLarge')) }),
  hashed: strict({ type: z.literal('hashed'), run: count, id: text, hash: text, known: z.nullable(strict({ as: z.enum(['document', 'labReport']), archiveOnly: z.boolean() })) }),
  hashFailed: strict({ type: z.literal('hashFailed'), run: count, id: text, reason: z.optional(z.literal('empty')) }),
  converted: strict({ type: z.literal('converted'), run: count, id: text, pages: count, truncated: z.boolean(), pageCut: z.optional(z.boolean()) }),
  convertFailed: strict({ type: z.literal('convertFailed'), run: count, id: text, reason: z.enum(['unreadable', 'timeout', 'locked', 'empty', 'tooLarge']) }),
  answered: strict({ type: z.literal('answered'), run: count, id: text, extraction: UPLOAD_EXTRACTION, legacy: z.boolean(), now: text }),
  sendFailed: strict({ type: z.literal('sendFailed'), run: count, id: text, failure, detail: z.optional(failDetail) }),
  runRefused: strict({ type: z.literal('runRefused'), run: count, reason: runRefusal }),
  retry: strict({ type: z.literal('retry'), id: text }),
  stop: strict({ type: z.literal('stop') }),
  chose: strict({ type: z.literal('chose'), id: text, change, now: text }),
  replacesLost: strict({ type: z.literal('replacesLost'), lost: z.array(strict({ id: text, ref: text })) }),
  saveStarted: strict({ type: z.literal('saveStarted'), reviewed, reviewedFits, reviewedLetters, erase: z.optional(text) }),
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

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const pin = <T extends true>(): T => true as T;
pin<Same<z.infer<typeof UPLOAD_STATE>, UploadState>>();
pin<Same<z.infer<typeof UPLOAD_EVENT>, Exclude<UploadEvent, { type: 'alreadyRead' | 'fitsShown' } | { reason: 'heic' }>>>();
pin<Same<z.infer<typeof UPLOAD_EFFECT>, UploadEffect>>();
pin<Same<z.infer<typeof change>, ChoiceChange>>();
pin<Same<z.infer<typeof choices>, FileChoices>>();
pin<Same<z.infer<typeof failure>, UploadFailure>>();
pin<Same<z.infer<typeof VALUE>, ExtractedValue>>();
pin<Same<z.infer<typeof ADDITIONAL>, AdditionalLabValue>>();
pin<Same<z.infer<typeof REFUSED>, RefusedLabValue>>();
pin<Same<z.infer<typeof DOCUMENT>, DocumentResult>>();
