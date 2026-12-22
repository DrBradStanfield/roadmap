// The contract between the iPhone app and its JavaScript engine (I-2, ios/architecture.md D3,
// D14): the one source. contract-json.ts generates bridge-contract.json (hashed: its first 16
// SHA-256 hex digits are the bridge id) and bridge-optional.json (additions that keep the id)
// from it, byte for byte; contract.test.ts fails when either file drifts from it. Edit here,
// then regenerate: npx tsx ios/scripts/gen-contract.ts
//
// Per door: how it answers (kind), its arguments in order with their wire types, and the
// prose the app reads (returns). A door's optionalArgs and
// optionalReturns are bridge-optional.json's both-way additions; optionalAt is the door's place
// in that file. An optionalDoor is exported but left out of the hashed file.
import * as z from '../../packages/health-core/src/zod';
import { CHAT_EDITS, HEIGHT, HISTORY, REMINDERS, SCREEN } from './contract-required-answers';
import { REMINDER_REFUSAL } from './contract-reminder-refusal';
import { OPTIONAL_DOORS } from './contract-optional-doors';
import { flag, maybeCallback, maybeFlag, maybeText, nullableBytes, nullableText, number, provider, text } from './contract-wire';

/** How a door answers: JSON text now, a Promise, or a settle handle read with settledJson. */
export type DoorKind = 'sync' | 'promise' | 'settle';
/** One positional argument: its name in entry.ts and its wire type. */
export type Arg = readonly [name: string, type: z.ZodMiniType];

export interface Door {
  kind: DoorKind;
  args: readonly Arg[];
  /** What the door answers, in words: hashed for a contract door. */
  returns: string;
  /** The answer's wire type, for the generated Swift; left out (opaque text) until it is typed. */
  result?: z.ZodMiniType;
  /** Optional fields read beside the common refusal, frozen outside the bridge hash. */
  refusal?: z.ZodMiniType;
  /** The result is declared for the generated readers but kept out of the hashed file, since the
   *  answer's wire is unchanged; required-answer-shapes.test.ts freezes it instead (US-25 AC64). */
  unhashedResult?: true;
  /** Answers `answerOf` (I-10): `{ok: true, value}`, value the door's text, or FAILURE; never a throw.
   *  A promise door resolves it and never rejects; a settle door answers `{ok: true, value: ''}` or
   *  its failure, and `settledJson`'s text is the work's envelope, its value JSON (US-25 AC51).
   *  One exception to "the door's text": documentOriginal's value is the original's bytes, an
   *  ArrayBuffer, read as bytes, never as text (US-25 AC52). */
  envelope?: true;
  /** A whole door outside the hashed file (bridge-optional.json optionalDoors). */
  optionalDoor?: true;
  /** A Promise door whose value is bytes (an ArrayBuffer), never text: Swift gets only its `read:`
   *  form, no text form (US-25 AC52). */
  bytes?: true;
  /** The door's place among bridge-optional.json's doors, when it has additions there. */
  optionalAt?: number;
  optionalArgs?: readonly Arg[];
  optionalReturns?: string;
}

// --- Edit: every change My health, Settings, the chat and Apple Health ask for -------------
// Wire shapes only; `z.meta({ id })` names one for the generated Swift (contract-swift.ts). A field
// the engine checks with words of its own (units, alcohol, Lp(a)'s unit, a supplement's status,
// the chat part) is plain text here, so those words stay the answer.

/** Systolic and diastolic for one day, both or neither (blood-pressure.ts). */
export const PRESSURE_EDIT = z.object({
  kind: z.literal('bloodPressure'),
  systolic: z.number(),
  diastolic: z.number(),
  /** YYYY-MM-DD */
  day: z.string(),
  /** The user agreed to replace what the day holds: each changed half becomes a correction. */
  replace: z.optional(z.boolean()),
  /** With `replace`: the ids of the day's active halves the user saw. Any other set refuses. */
  seenIds: z.optional(z.array(z.string())),
});

/** Medication and screening answers and a typed supplement (my-data-forms.ts, US-25 AC8). */
export const FORM_EDIT = z.discriminatedUnion('kind', [
  /** One answer to a medication question (`field` is a key of `medications`). */
  z.object({ kind: z.literal('medicationField'), field: z.string(), value: z.string() }),
  /** A medicine sheet's answer (record-medicine-rows.ts): a class key, notTaking | taking | notTolerated, the
   *  medicine when taking, and the dose in mg or null for "not sure". */
  z.object({ kind: z.literal('medicine'), key: z.string(), status: z.string(), drug: z.nullable(z.string()), dose: z.nullable(z.number()) }),
  /** One screening answer; '' clears it. */
  z.object({ kind: z.literal('screening'), key: z.string(), value: z.string() }),
  /** A supplement typed by name, not on the list. */
  z.object({ kind: z.literal('customSupplement'), name: z.string() }),
  /** One screening test (screening-tests.ts): the answers as the form writes them, plus one history row. `date`
   *  YYYY-MM; `result` null when none. An engine before it knows no such kind, and the edit fails. */
  z.object({ kind: z.literal('screeningTest'), screening: z.string(), method: z.string(), date: z.string(), result: z.nullable(z.string()) }),
  /** Correct one test by its history entry's id; a null id corrects the derived entry (the answers no row holds). */
  z.object({ kind: z.literal('screeningTestCorrect'), id: z.nullable(z.string()), screening: z.string(), method: z.string(), date: z.string(), result: z.nullable(z.string()) }),
  /** Retract one test by its history entry's id; a null id retracts the derived entry. */
  z.object({ kind: z.literal('screeningTestRetract'), screening: z.string(), id: z.nullable(z.string()) }),
]);

/** A medication row as the chat's change and its Undo read it (health-core ChatMedicationRow). */
const chatMedicationRow = z.object({ medicationKey: z.string(), drugName: z.string(), doseValue: z._default(z.nullable(z.number()), null), doseUnit: z._default(z.nullable(z.string()), null) })
  .check(z.meta({ id: 'ChatMedicationRow' }));

/** The chat's edits, as Swift passes them back to cloudEdit or applyEditJson (chat-edits.ts). */
export const CHAT_EDIT = z.discriminatedUnion('kind', [
  /** One part ('medications' or 'review') of a reply's `proposedEdits`, exactly as the server sent
   *  them. `today`: the phone's day, YYYY-MM-DD. `seen`: the review preview's `seen`, passed back as it
   *  came; when the record no longer holds what the banner named, the review part is refused (US-67 AC3). */
  z.object({ kind: z.literal('chatEdits'), part: z.string(), edits: z.unknown(), today: z.string(), seen: z.optional(z.unknown()) }),
  /** The medications part's Undo: each row as it was, written in order (chatEditsPreview's `undo`).
   *  `written`: the rows the change wrote; when any no longer holds them, the Undo is refused (US-67 AC8).
   *  Optional: an Undo without it restores as before. */
  z.object({ kind: z.literal('chatUndo'), medications: z.array(chatMedicationRow), written: z.optional(z.array(chatMedicationRow)) }),
]);

/** One reading from Apple Health (health-core DeviceSample): in SI, at an instant with its zone's offset.
 *  `pairId`: shared by the two halves of one blood pressure, which land together or not at all. */
const healthSample = z.object({ externalId: z.string(), metricType: z.string(), value: z.number(), measuredAt: z.string(), pairId: z.optional(z.string()) })
  .check(z.meta({ id: 'HealthSample' }));
/** One Health Records resource as HealthKit gave it (health-core ClinicalRecordInput). */
const healthRecord = z.object({ sourceId: z.string(), resourceType: z.string(), fhirVersion: z.string(), json: z.string() }).check(z.meta({ id: 'HealthRecord' }));

const dose = { doseValue: z.optional(z.nullable(z.number())), doseUnit: z.optional(z.nullable(z.string())) };

/** Every change the tab can ask for. Numbers are in the user's units. */
export const EDIT = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('profile'), sex: z.optional(z.enum(['male', 'female'])), birthYear: z.optional(z.number()), birthMonth: z.optional(z.number()),
    height: z.optional(z.number()), heightFeet: z.optional(z.number()), heightInches: z.optional(z.number()),
  }),
  PRESSURE_EDIT,
  /** 'si' or 'conventional'. */
  z.object({ kind: z.literal('units'), unitSystem: z.string() }),
  /** "Do you drink alcohol?" (US-60): set from the plan card or About you; null clears it. */
  z.object({ kind: z.literal('alcohol'), alcohol: z.nullable(z.string()) }),
  /** Lp(a)'s unit, written to the record as the web writes it (US-05 AC2). */
  z.object({ kind: z.literal('lpaUnit'), unit: z.string() }),
  z.object({ kind: z.literal('add'), metric: z.string(), value: z.number(), day: z.optional(z.string()) }),
  z.object({ kind: z.literal('correct'), id: z.string(), value: z.number() }),
  /** A medication's current state (US-06): the web's write, history row included. */
  z.object({ kind: z.literal('medication'), medicationKey: z.string(), drugName: z.string(), ...dose }),
  /** A supplement's current state; `status: 'stopped'` is the soft stop (US-06). */
  z.object({ kind: z.literal('supplement'), supplementKey: z.string(), supplementName: z.string(), ...dose, status: z.string(), startedAt: z.optional(z.string()) }),
  /** Readings from Apple Health (US-25 AC13), in SI, each at an instant with its zone's offset:
   *  health-core's device-import decides what lands. */
  z.object({
    kind: z.literal('appleHealth'),
    samples: z.array(healthSample),
  }),
  /** Lab results from Health Records (US-72): health-core's health-records-import decides what lands. */
  z.object({ kind: z.literal('healthRecords'), records: z.array(healthRecord) }),
  ...FORM_EDIT.def.options,
  /** A new value for a lab test the record holds, on a day, in the unit the sheet showed (US-25 AC25):
   *  health-core's `addLabValue`, the web's lab add too, named by its series key (`labSlotKey`). */
  z.object({ kind: z.literal('labAdd'), series: z.string(), value: z.number(), day: z.optional(z.string()), unit: z.optional(z.string()) }),
  /** The add sheet's add (US-73 AC8): any test by name, in the unit typed, as the web's general add
   *  (AddLabTest.tsx). An engine before it knows no such kind, and the edit fails. */
  z.object({ kind: z.literal('labAddName'), name: z.string(), value: z.number(), unit: z.string(), day: z.optional(z.string()) }),
  ...CHAT_EDIT.def.options,
]).check(z.meta({ id: 'EngineEdit' }));

// --- Answers the app decodes (typed; every other door's answer is still opaque) -------------

/** What a Health Records batch did (US-72). `undated` (AC18): of `notRead`, those
 *  with a bad date; optional, so an engine before it still decodes. `held` and `lines` (AC22, health-core health-records-summary.ts): whether the record holds any active
 *  Health Records row, and the rows the save added as the import page lists them ("HbA1c · 1 Oct 2026").
 *  Optional, and no named type, so the bridge id stays: an engine before them sends neither, and the app
 *  shows the count with no list. */
const healthRecordCounts = z.object({
  added: z.int(), corrected: z.int(), withdrawn: z.int(), alreadyInRecord: z.int(), notRead: z.int(), undated: z.optional(z.int()),
  held: z.optional(z.boolean()), lines: z.optional(z.array(z.string())),
}).check(z.meta({ id: 'HealthRecordCounts' }));

/** applyEditJson's and cloudEdit's value: the new record; a refusal is their FAILURE (I-10).
 *  `erase`: in the cloud, the erase the new record is at. */
export const EDIT_OUTCOME = z.object({
  ok: z.boolean(), record: z.optional(z.string()), erase: z.optional(z.string()), healthRecords: z.optional(healthRecordCounts),
}).check(z.meta({ id: 'EditOutcome' }));

/** convertJson's answer: `value` unrounded, for an edit; `text` as the record shows it; `feetInches` for a height. */
export const CONVERSION = z.object({
  value: z.number(), text: z.string(),
  feetInches: z.nullable(HEIGHT),
}).check(z.meta({ id: 'UnitConversion' }));

// --- Failure: one shape for every door's refusal or fault (I-10) -------------------------------
// A door marked `envelope` answers it (bundle.ts). Each reason is one given today. `open`: a build
// reads a later reason as `unknown`, so the reason lists stay out of the hashed file.
/** Why the engine refused; `message` holds its words for the person. */
export const REFUSAL_REASON = z.enum([
  'invalid-edit', 'invalid-value', 'out-of-range', 'slot-occupied', 'record-changed', 'chat-refused', 'units-changed', 'not-open', 'erased',
  'phone-write', 'not-found', 'invalid-date', 'core-name', 'unknown-metric', 'core-metric', 'unknown-unit', 'future-date', 'not-active',
  'value-changed', 'invalid-platform', 'invalid-state', 'invalid-event', 'invalid-record', 'record-too-new', 'engine-error', 'invalid-originals',
  'not-saving', 'not-ready',
]).check(z.meta({ id: 'RefusalReason', open: true }));
/** What went wrong with the cloud: the app says it in its own words (SyncProblem.swift). */
export const CLOUD_REASON = z.enum(['sign-in', 'too-new', 'storage-full', 'unreachable', 'not-open', 'no-original']).check(z.meta({ id: 'CloudReason', open: true }));
/** A fault; its `message` is for code, never shown. */
export const FAILED_REASON = z.enum(['engine-error', 'invalid-record']).check(z.meta({ id: 'FailedReason', open: true }));
export const FAILURE = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('refused'), ok: z.literal(false), reason: REFUSAL_REASON, message: z.string(), existingId: z.optional(z.string()) }),
  z.object({ kind: z.literal('cloud'), ok: z.literal(false), reason: CLOUD_REASON, message: z.string() }),
  z.object({ kind: z.literal('failed'), ok: z.literal(false), reason: FAILED_REASON, message: z.string() }),
]).check(z.meta({ id: 'EngineFailure' }));
/** A door's answer once it carries the failure: its value, or why not. */
export const answerOf = <T extends z.ZodMiniType>(value: T) => z.union([z.object({ ok: z.literal(true), value }), FAILURE]);
export type RefusalReason = z.infer<typeof REFUSAL_REASON>;

export type Edit = z.infer<typeof EDIT>;
export type PressureEdit = z.infer<typeof PRESSURE_EDIT>;
export type FormEdit = z.infer<typeof FORM_EDIT>;
export type ChatEdit = z.infer<typeof CHAT_EDIT>;

export const CONTRACT_ABOUT = "The contract between the native app and its JavaScript engine (ios/architecture.md D3, US-25 AC18). The app's bridge id is the first 16 hex digits of this file's SHA-256 (EngineRelease.bridge in Swift); a downloaded engine is accepted only for the same id. Each contract door's wire is hashed too: its kind, whether it answers the failure envelope, its arguments' types and its typed answer, with the required fields of the types its answers and the failure name (an open list's values left out, since a build reads a value it does not know as unknown; an optional field is in bridge-optional.json, since a build reads its absence as none). Any change here is a new bridge, so an engine that needs it waits for an app update. bridge.test.ts and EngineBridgeContractTests.swift fail if either side drifts from this file.";

export const OPTIONAL_ABOUT = "Additions to bridge-contract.json that work both ways, so they do not feed its hash and keep the bridge id (ios/architecture.md D3, D14). Three kinds only. An optional trailing argument: an app built before it sends one fewer, and the engine must answer as it did before when the argument is undefined. An optional return field: an engine built before it leaves it out, and the app must read its absence as none; an app built before it ignores a field it does not know. A typed answer's optional fields are listed by type under optionalFields (I-10), frozen like the rest. An optional door (optionalDoors, 2026-11-05, orchestrator decision): a whole new door entry.ts exports but bridge-contract.json leaves out, so adding it keeps the bridge id. An old app never calls a door it does not know. A new app normally runs an engine at least as new as its bundled one (the version must beat the bundled engine, anti-rollback), so the door is normally there, but safety does not rest on that: Swift calls an optional door only through HealthEngine.optionalCall, which reads a missing door as the feature being unavailable, never a crash. That nil is the insurance, not the expected path. A door's arguments and answer are frozen once added (bridge.test.ts snapshots them): append-only, a field may be added, never renamed, retyped or dropped. Anything else, or anything an older app cannot do without, belongs in bridge-contract.json and is a new bridge. bridge.test.ts and EngineBridgeContractTests.swift count each door's arity as its contract args plus these; bridge.test.ts also checks each optional argument trails the contract ones by name and that a call with only the contract args answers as one with them undefined. An optional return field's absence is tested per feature (US-61: USProductsTests). A real bridge change never goes here.";

/** Host functions the engine calls (shim.ts Natives, cloud-adapters.ts CloudNatives). */
export const NATIVES: Record<string, string> = {
  http: "(method, url, headersJson, body ArrayBuffer|null, done(status, statusText, headersJson, body ArrayBuffer|null, error|null)) -> id. Swift sends only the allow-listed provider calls; an Authorization header must be 'Bearer native-token:<provider>', which Swift swaps for the real token.",
  cancelHttp: "(id) -> void",
  setTimer: "(ms, run) -> id",
  clearTimer: "(id) -> void",
  utf8Encode: "(text) -> ArrayBuffer",
  utf8Decode: "(ArrayBuffer) -> text",
  accessToken: "(provider 'dropbox'|'google-drive', force, done(token|null, error|null, signIn)). The token is the sentinel 'native-token:<provider>', never the real one.",
  phoneRead: "() -> '{\"text\": string|null}' or '{\"error\": string}'",
  phoneWrite: "(text) -> '' when written, else the error",
  phoneRemove: "() -> void",
  pending: "('get'|'set'|'clear-if:<generation>') -> the marker's generation after (0: not set); 'set' raises it, 'clear-if' clears only that generation",
  notify: "(event, payload, session) -> void",
};

/** What notify sends. */
export const EVENTS = ['changed', 'failed', 'saved', 'saving', 'synced'] as const;

/** Values the engine exports beside its doors. */
export const VALUES: Record<string, string> = {
  engineVersion: "number, UTC yyyymmddHHMM",
  schemaVersion: "number, the record schema the engine writes",
};

/** Every door, contract doors in the hashed file's order, then the optional doors. */
export const DOORS = {
  applyEditJson: {
    kind: 'sync',
    envelope: true,
    result: EDIT_OUTCOME,
    args: [['recordJson', text], ['editJson', text], ['nowIso', text], ['deviceId', text], ['unitsJson', maybeText]],
    // The counts also carry an optional `undated` (US-72 AC18; `healthRecordCounts` above). This text
    // is left as it is on purpose: it is hashed into the bridge id, and an optional count that an
    // older app ignores and an older engine leaves out needs no bridge move (cloudEdit's too).
    returns: "{ok:true, record}, a refusal its failure (refused, with existingId for the row holding the day); the edit kinds include healthRecords {kind:'healthRecords', records:[{sourceId, resourceType, fhirVersion, json}]} (US-72), whose answer adds healthRecords {added, corrected, withdrawn, alreadyInRecord, notRead}; an engine without that kind must not reach an app that sends it",
  },
  chatContextJson: {
    kind: 'sync',
    envelope: true,
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "chat context JSON; the app forwards every top-level key it holds, labEgfrOutdated included (US-07 AC8: true when a newer creatinine outdates the lab eGFR, so the server's chat plan withholds potassium advice as the engine does); and limits (US-12 AC20: a lab result printed as a limit, by input field, {comparator, bound, graded}; the field itself never holds the plan's representative, and the server grades the limit again); an app whose allow-list lacks a key the engine produces must not run this engine",
  },
  chatEditsJson: {
    result: CHAT_EDITS,
    unhashedResult: true,
    kind: 'sync',
    envelope: true,
    args: [['recordJson', text], ['editsJson', text], ['nowIso', text], ['deviceId', text], ['today', text], ['unitsJson', maybeText]],
    returns: "{medications: {lines: [{text}], undo: Edit} | null, review: {lines: [{text, replaces}], refusal} | null} JSON: what the chat's proposedEdits would do, in the phone's units (US-67 AC3); apply with the chatEdits and chatUndo edits through applyEditJson or cloudEdit",
    optionalAt: 2,
    optionalReturns: "review.seen: opaque JSON, what the record held for each review line (US-67 AC3). The app passes it back as `seen` on the review part's chatEdits edit, and the engine refuses that Save when the record has changed since. An engine before it sends none, and the app sends no seen; an edit without seen saves as before. Also medications.refusal (string or null; with a refusal, lines is [] and undo is null): the reply's medication change could not be read, so nothing is saved and the app says so. An engine before it sends medications null instead, and an app before it ignores the field.",
  },
  chatDeleteJson: {
    kind: 'settle',
    envelope: true,
    args: [['historyText', nullableText], ['conversationId', text], ['nowIso', text], ['deviceId', text]],
    returns: "settle handle; read with settledJson",
  },
  chatListJson: {
    kind: 'settle',
    envelope: true,
    args: [['historyText', nullableText], ['nowIso', text], ['deviceId', text]],
    returns: "conversation list JSON",
  },
  chatMessagesJson: {
    kind: 'settle',
    envelope: true,
    args: [['historyText', nullableText], ['conversationId', text], ['nowIso', text], ['deviceId', text]],
    returns: "messages JSON",
  },
  chatRecordExchangeJson: {
    kind: 'settle',
    envelope: true,
    args: [['historyText', nullableText], ['exchangeJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "settle handle; read with settledJson",
    optionalAt: 5,
    optionalReturns: "saved (US-15 AC108): a boolean beside value in the settled answer, true when the file in value holds the reply (health-core ChatSession.recordExchange said it saved), false when the session took no reply (for example one to a deleted conversation), and value is then the file unchanged. The app shows the reply's not-saved line on false and writes nothing. An engine before it sends none, and the app reads its absence as saved, as before; an app before it ignores the key and writes value back as before.",
  },
  cloudClose: {
    kind: 'promise',
    envelope: true,
    args: [['copyDown', flag]],
    returns: "Promise of JSON",
  },
  cloudEdit: {
    kind: 'sync',
    envelope: true,
    result: EDIT_OUTCOME,
    args: [['editJson', text], ['erase', text], ['shownUnits', text], ['nowIso', text], ['unitsJson', maybeText], ['shownLpaUnit', maybeText]],
    returns: "JSON outcome; for a healthRecords edit it adds healthRecords, as applyEditJson's",
  },
  cloudErase: {
    kind: 'promise',
    envelope: true,
    args: [['historyText', nullableText], ['nowIso', text], ['keepChat', maybeCallback]],
    returns: "Promise of JSON",
  },
  cloudFlush: {
    kind: 'promise',
    envelope: true,
    args: [],
    returns: "Promise of JSON",
  },
  cloudHidden: {
    kind: 'sync',
    envelope: true,
    args: [],
    returns: "JSON",
  },
  cloudOpen: {
    kind: 'promise',
    envelope: true,
    args: [['provider', provider], ['deviceId', text], ['firstConnect', flag], ['mergePhone', flag]],
    returns: "Promise of JSON",
    optionalAt: 4,
    optionalReturns: "eraseEpoch (lead H200, US-25 AC16j): the record's own meta.eraseEpoch (0 when unset), beside record, erase and session in the view. The same view is the 'changed' news's payload and cloudErase's view, so both carry it too. The app holds a new session's first record undrawn when its eraseEpoch differs from the one the record shown was drawn at, even when it cannot draw it, so the pre-erase copy is never shown over another device's erase. An engine before it sends none, and the app holds only on its other evidence, as before; an app before it ignores the key.",
  },
  cloudRefresh: {
    kind: 'promise',
    envelope: true,
    args: [],
    returns: "Promise of JSON",
  },
  cloudVisible: {
    kind: 'sync',
    envelope: true,
    args: [],
    returns: "JSON",
  },
  documentSave: {
    kind: 'promise',
    envelope: true,
    args: [['recordJson', text], ['extractionJson', text], ['choiceJson', text], ['original', nullableBytes], ['erase', text], ['nowIso', text], ['deviceId', text]],
    returns: "Promise of the envelope, its value JSON {ok, record, erase?, saved, unstored, stored}, a refusal its failure (refused); files one document or a lab report's original through health-core's saveDocuments (US-52 AC13d)",
  },
  erasePhoneJson: {
    kind: 'settle',
    envelope: true,
    args: [['recordText', text], ['historyText', nullableText], ['nowIso', text], ['deviceId', text]],
    returns: "settle handle; read with settledJson",
  },
  healthWritesJson: {
    kind: 'sync',
    envelope: true,
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "[HealthWrite] JSON",
  },
  historyJson: {
    result: HISTORY,
    unhashedResult: true,
    kind: 'sync',
    envelope: true,
    args: [['recordJson', text], ['metric', text], ['nowIso', text], ['deviceId', text], ['unitsJson', maybeText]],
    returns: "MetricHistory JSON",
    optionalAt: 0,
    optionalArgs: [['series', maybeText]],
    optionalReturns: "singleReadingLine (US-77 AC47) replaces the chart for active rows with fewer than two distinct plotted days unless units vary. Limits count, blood pressure needs complete pairs. rows[].bound and rows[].note (US-12 AC20): a lab result printed as a limit carries bound, its number in the row's unit, and its value reads \"> 60\"; the chart plots it at bound, hollow and out of the line. note is the plan's word on an active limit the shared rule (row-grade.ts limitUngraded) leaves ungraded, shown in place of \"Used in your plan\"; since US-12 AC21 also on weight, waist and blood pressure rows. An engine before them sends neither, so the app draws every point from value as before; an app before them finds no number in a limit's value, so it leaves that point off the chart and still lists it with its symbol. Also, for series \"lab\" (US-25 AC25): metric is a lab test's series key and the answer is that test's history (labHistory), the same shape; every row carries unit (its own, as displayed) and an exact row number (its value unrounded, for the chart; a limit has bound instead); unitsNote (health-core mixedUnitsNote) is present only for a series reported in more than one unit, so the page draws no chart. An engine before it takes no series and answers a lab key as no core metric (the read fails), so the app shows no history; an app before it sends none. Also, for series \"egfr\" and \"whtr\" (US-73 AC7): the worked-out series of that name, metric unread, in the same shape, one row a day, newest first, each row's id \"<series>:<source row id>\" (read only: a correction by it finds no row) and its number; an egfr row carries source (\"lab\" or \"calculated\"), and the whtr answer carried target (\"Normal <0.5\", health-core WHTR_TARGET) until the record build left it out (US-77 AC7). The egfr answer also carries plan {day, source}: the day and source (\"lab\" or \"calculated\") of the eGFR the plan uses now, a lab limit included (no point in the series), left out when the plan has none; an engine before it sends none, and the app draws the series' newest point as before. An engine before them answers these two series as a core metric of that name, an empty or failed history, so the app shows none; an app before them sends none. Also the whtr answer's trend (US-62 AC43): the row's trend values, oldest first, health-core recentTrend as the web draws it; an engine before it sends none and the app draws no trend (a new app never runs one, by anti-rollback); an app before it ignores it and draws the newest seven. Also, for blood_pressure, rows[].systolicLimit and rows[].diastolicLimit (US-12 AC20a, #922): a half printed as a limit, as read (\"< 125\"), absent for an exact half; the chart draws that half hollow and out of its line. An engine before them sends neither, so the app draws every half as an exact point; an app before them ignores both. Also rows[].systolicValue and rows[].diastolicValue (US-03 AC14): each half as stored, unrounded, absent for a missing half; a correction sends a half left as printed at this value, so 128.4 printed \"128\" is not rewritten. An engine before them sends neither, so the app sends a half as printed; an app before them ignores both.",
  },
  mergeJson: {
    kind: 'sync',
    envelope: true,
    args: [['localJson', text], ['remoteJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "merged record JSON",
  },
  newRecordJson: {
    kind: 'sync',
    envelope: true,
    args: [['nowIso', text], ['deviceId', text], ['locale', text], ['timeZone', text]],
    returns: "record JSON",
  },
  numberJson: {
    kind: 'sync',
    envelope: true,
    args: [['text', text]],
    returns: "number or null JSON",
  },
  convertJson: {
    kind: 'sync',
    envelope: true,
    result: CONVERSION,
    args: [['metric', text], ['value', number], ['from', text], ['to', text]],
    returns: "{value, text, feetInches|null} JSON: a typed value in the other units by health-core's factors, for onboarding's entry-only unit switches (US-54 AC6)",
  },
  planJson: {
    kind: 'sync',
    envelope: true,
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text], ['unitsJson', maybeText]],
    returns: "RecordPlan JSON (health-core computeRecordPlan, US-77): the record plan, not the full plan; a record with no usable height its failure",
  },
  libraryIndexJson: {
    kind: 'sync',
    envelope: true,
    args: [],
    returns: "{groups: [{title, pages: [{id, title, summary}]}]} JSON: the reference library's index in its fixed order, the same for every reader (US-77); takes no record",
  },
  libraryPageJson: {
    kind: 'sync',
    envelope: true,
    args: [['id', text]],
    returns: "LibraryPage JSON {id, title, summary, group, sections: [{heading, blocks}], sources: [{label, url}]}, or null for an id the library does not hold; blocks are paragraph {text}, bullets {items}, steps {items}, view {label, paragraphs} or note {text} (US-77); takes no record",
  },
  aboutPageFor: {
    kind: 'sync',
    envelope: true,
    args: [['metricKey', text]],
    returns: "{id, title} JSON of a measure's library page by the measure's key alone, or null when it has none (US-77); takes no record or value",
  },
  remindersJson: {
    result: REMINDERS,
    refusal: REMINDER_REFUSAL,
    unhashedResult: true,
    kind: 'sync',
    envelope: true,
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "PhoneReminders JSON",
    optionalAt: 3,
    optionalArgs: [['firstSeenJson', maybeText]],
    optionalReturns: "firstSeen (US-17 AC15): the day each follow-up reminder was first seen on this phone, keyed <category>:<organize|checkin|repeat>:<due day>, so a moved due date starts a new reminder, returned only when the app sent firstSeenJson; the app keeps it on the phone and sends it back, so a follow-up fires the first morning it is seen and then every 90 days from that day. An app before it sends none and gets none, and its follow-ups repeat from the due day as before; an engine before it ignores the argument and sends no firstSeen, and the app leaves what it keeps unchanged. Also notifications[].hour (US-25 AC32): the hour on the phone's clock each notification shows, the engine's NOTIFY_HOUR (9), so the app keeps no copy of it; the list was already cut to iOS's 64, soonest first, and the app keeps no copy of that either. An app before it ignores the field and shows them at its own 9:00, the same hour; an engine before it sends none (a stale bundled engine; anti-rollback keeps older delivered ones off the phone), and the app shows it at its fallback 9:00, kept equal to NOTIFY_HOUR by a test, so no reminder is dropped. On record-too-new, reminderHeader (US-25 AC76) carries schemaVersion and eraseEpoch when both read. Older apps ignore it.",
  },
  screenJson: {
    result: SCREEN,
    unhashedResult: true,
    kind: 'sync',
    envelope: true,
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text], ['unitsJson', maybeText]],
    // The hashed wording below uses "layout" for planSections. The timer starts before
    // input derivation and stops after US product selection, before rows and topicSections.
    returns: "{myData: MyData, plan: {sections: [PlanSection], tiles: [StatTile], ms} or {error, planError}} JSON from one read and one record plan (health-core computeRecordPlan, US-77): My data, plain rows with no grade or target, and the plan's layout and plain number tiles (US-25 AC2, AC22), each tile with its required `about` line (US-57 AC5); tiles [] when they cannot be drawn; myData.vo2Bands is the VO2 max bands row {sex, fromAge, toAge, p20, p50, p80} or null (US-56 AC8), where p20 is the Low line: FRIEND's P20, or from age 60 Apple's Low Cardio Fitness alert line, which can exceed p50 (men 80 to 89), so an app that assumes p20 < p50 must not receive it; ms the whole milliseconds from the plan through the tiles and the layout; planError true for a record with no usable height; throws when My data cannot be drawn",
    optionalAt: 1,
    optionalArgs: [['isUS', maybeFlag], ['market', maybeText]],
    // The myData.creatinineLink entry below describes older engines. Since US-77 the engine omits it
    // and the iPhone links only from creatinine to lab eGFR (US-73 AC15).
    optionalReturns: "plan.usProducts (US-61; no longer sent since US-80, whose products sit in myData.supplements.list, so an app that reads it draws the plain sections): the [PlanSection] ready to draw, for isUS true (the App Store storefront USA) and a known adult: on the Supplements section each product card's suggestion carries usProduct {product, name, line, url} and its US description and references, and the section carries ownershipLine. Left out when no block shows (US-61). An app before it sends no isUS, so it gets none; an engine before it sends no usProducts, so the app draws the plain sections. Its first shape (2026-10-31, {blocks, ownershipLine}) was read by no shipped app, so the change is safe for builds 3 and 4. Also myData.vitals[], bloodTests[] and psa rows' target (health-core rowTarget(...).alone for a row with no value, else .bare, or null; null on every core row since the record build, US-77 AC7) and previous (the newest earlier day's value in the row's units, or null), US-62 AC8/AC9: an engine before them sends neither, and the app draws the row with its date alone and no bracketed value; an app before them ignores both. Also every such row's status (health-core row-grade.ts valueStatus or pressureStatus: \"ok\", \"warn\", \"bad\" or null) and gradeWords (gradeWords: the words a screen reader says after an off-target value, or null), US-62 AC8 / US-25 AC17, and myData.labTests, the lab tests beyond the core ones as rows of the same shape (lab-series.ts groupLabValues, the web's MyDataRows.tsx labRows): an engine before them sends none, and the app draws every value plain, speaks no grade and lists no lab test row; an app before them ignores all three. Also every such row's note (US-12 AC21): \"Printed as a limit, so the plan cannot grade it against its cutoff.\" for a latest value printed as a limit the rule leaves ungraded, else null, which the app says where the grade would be; an engine before it sends none, and the app says nothing there; an app before it ignores it. Also myData.labTests rows' series: \"lab\" (US-25 AC25): the app opens, reads and adds to a lab test by it, never by name, so a lab test named like a core metric keeps its own page; an engine before it sends no labTests at all. Also movedRecord (US-66 AC14): the record as text when reading recordJson moved its blood tests into one table; the app opening the phone's file writes it there once. An engine before it sends none, so the file stays in the old shape until the next edit, as before; an app before it ignores it. Also plan.topics (US-73 AC3): health-core topicSections over usProducts when it shows, else sections, placed against myData's medication and screening questions: {sections: [{topic, title, cards, ownershipLine?}], medicines: [{key, suggestions}], screenings: [{group, suggestions}]}; every suggestion is in a card or a row, an urgent one in both; topic ids are weight, sleep, fitness, bloodPressure, cholesterol, screening, skin, bloodTests, supplements and other, and the app draws an id it does not know under Other. Left out when the plan cannot be laid out by topic. An engine before it sends none, and the app draws the sections; an app before it ignores it. Also myData.supplements' active and stopped rows' stoppedDay (US-73 AC10b): a stopped one's latest stop, YYYY-MM-DD on the phone, null when active or no stop is recorded; the app says \"Stopped <day>\" on a stopped row. An engine before it sends none, and the app says \"Stopped\" alone; an app before it ignores it. Also myData.documents (US-73 AC12, documents.ts documentShelf): {scans, others}, each [{id, title, typeLabel, day (YYYY-MM-DD or null), content (the extracted markdown), sourceFileName (or null), original ({name, mimeType}, null for a text-only row)}], newest first and an undated one last; live rows only and never a lab report's archive row, as the web's Documents list. An engine before it sends none, and the app lists no documents; an app before it ignores it. Also each original's previewName (US-14 AC14, health-core file-kinds.ts originalPreview): the name Quick Look may open it under, or null when it may not open; an engine before it sends none, and the app opens no original in Quick Look (stricter, never looser); an app before it ignores it. Also myData.vo2Bands' bands and note (US-56 AC16, health-core vo2max-bands.ts vo2MaxBandsFor): bands is [{band (\"low\", \"belowAverage\", \"aboveAverage\" or \"high\"), label, from (number or null for Low), below (number or null for High)}], the bands with room, low to high, each including its lower bound; note is the sentence under the legend. The app places a value in the first band it is below the below of, and draws the labels and note as sent, keeping no cut-point rule or band word of its own. An engine before them sends neither, and the app shows no bands; an app before them ignores both and draws from p20, p50 and p80 as before. Also myData.creatinineLink (US-73 AC15, health-core egfr-links.ts creatinineLinkShows): true when creatinine has an active value, so the lab eGFR's page links to \"Creatinine\"; the app keeps no rule of its own. An engine before it sends none, and the app shows no Creatinine link; an app before it ignores it and links only when creatinine has a value, the same rule. Also the reduce-alcohol suggestion's alcoholQuestion {title, message, stillDrinks} (US-60 AC7, health-core alcohol-question-words.ts appAlcoholQuestion), on that suggestion in sections, usProducts and topics: the Dismiss question's words for the answer the record holds; the app keeps no copy. An engine before it sends none, and the app shows no Dismiss on the card (About you still sets the answer); an app before it ignores it and draws its own copy. Also, on that alcoholQuestion, choices [{label, answer}] (lead M22, health-core alcoholChoices: the dialog's buttons in order, answer \"none\" or \"drinks\" to save, null for the one that saves nothing and shows stillDrinks) and dismiss, the Dismiss button's word (ALCOHOL_DISMISS); and myData.alcoholAnswers {unanswered, options: [{value, label}]}, About you's Alcohol choices (ALCOHOL_UNANSWERED, ALCOHOL_OPTIONS). An engine before them sends none, and the app shows no Dismiss on the card and no Alcohol row in Settings; an app before them ignores them and draws its own copy. Also each document's blocks (US-14 AC17, health-core document-blocks.ts documentBlocks with IPHONE_BLOCK_RULES): its content as [{kind: \"heading\", level, text} | {kind: \"paragraph\", text} | {kind: \"bullets\", items: [text]} | {kind: \"numbered\", items: [{marker, text}]} | {kind: \"table\", rows: [[cell]]}], a first heading that repeats the title left out, the text in each as written; the app draws them and keeps its own splitter only for an answer without them. An engine before it sends none, or blocks the app cannot read (a kind it does not know), and the app splits content itself, the same rules; an app before it ignores it. Also myData.supplements.takenNames (US-06 AC29, health-core input-form.ts takenSupplementNames): each active supplement's name, trimmed; the add sheet offers no Add for a typed name equal to one, ignoring case, since that add changes nothing (the web hides its Add the same way). An engine before it sends none, and the app offers Add as before; an app before it ignores it. Also myData.profile.heightText (US-25 AC45, health-core units-display.ts formatHeightDisplay): the height as the web's About you prints it, 5'10\" in US units or 178 cm, null with no height; the app draws a US height as it, and VoiceOver still says feet and inches. An engine before it sends none, and the app draws the feet and inches as before; an app before it ignores it. Also myData.inputRanges[metric][unit].above and .below (US-02 AC19): the words applyEdit's add and correct refuse a number past that end with (health-core rangeMessage), absent for height and PSA; the app shows them while a number is typed. An engine before them sends neither, so the app shows the words only when Save is refused; an app before them ignores both. Also myData.screeningHistory (health-core screening-history.ts): {colorectal, breast, cervical, lung, prostate, dexa}, each [{id (null for a derived entry), method, methodLabel, date (YYYY-MM), dateLabel, result (or null), resultLabel (or null), derived, current}], newest month first; a derived entry is the record's current answers that no history row holds, never written; current is true on the one entry that is the record's current test (the one the plan uses), so the sheet's Latest test is that entry, not the newest month (an engine before it sends none, and the app shows the first entry as before). The edits screeningTest, screeningTestCorrect and screeningTestRetract change them. An engine before it sends none, and the app shows no history; an app before it ignores it. Also myData.screeningResults: {colorectal, breast, cervical, lung, prostate, dexa}, each [{value, label}], the screening's result answers as its result question offers them (health-core screening-rules.ts), so the add sheet asks for a result without writing the test's method and month first. An app runs only an engine at least as new as its bundled one, so the app that reads it always gets it; an app before it ignores it. Also myData.screeningResultQuestions: {colorectal, breast, cervical, lung, dexa}, each the result question's words (health-core input-form.ts SCREENING_LABELS.result), which head the add sheet's result step before the form asks the question. An engine before it sends none, and the step has no heading; an app before it ignores it. Also plan.questions (US-77 AC32, health-core library/question-cards.ts placeQuestionCards): {cards: [{id, label, lead, intro?, sections: [{heading, blocks}], sources: [{label, url}]}], topics: {topic id: {underRows: [id], amongCards: [id], cardsAbove, last: [id]}}}, sent with every answer, a failed plan's too: the question cards the record offers (a person the record's birth data shows to be under 18 is offered protein alone, plan or not) and, per topic, which sit under its value rows, which among plan.topics' cards for that topic after the first cardsAbove of them, and which last, after its medicines; from the same plan and layout as plan.topics, none to sit among when there is no layout. The app keeps no copy and no rule. An engine before it sends none, and the app shows no question rows; an app before it ignores it. Also myData.planRows.egfrOnPage (US-77 AC46, health-core record-plan-rows.ts): the row id of the page the eGFR row opens when that page is not the eGFR's own history (creatinine's, for a calculated eGFR), where the page shows myData.egfr plainly; null otherwise. An engine before it sends none, and the page shows no eGFR value; an app before it ignores it. Also myData.supplements.layout (US-73 AC19, health-core input-form.ts supplementLayout): {order (\"taking\" and \"cards\", in the order drawn), taking (the heading over what the person takes and the add control), cards (the heading over the general supplement cards), add (the add control's words)}. An engine before it sends none, and the app draws the cards first and the add control as before; an app before it ignores it. Also myData.planRows.listsPsa and offersPsa (US-77 AC48, health-core record-plan-rows.ts): listsPsa is true when Blood tests lists the saved PSA as a plain row, since a PSA is saved and no screening question shown holds its field; offersPsa is true when a PSA is saved or the prostate screening group is on screen, so the add-a-blood-test sheet offers PSA. An engine before them sends neither, and the app lists no PSA under Blood tests and offers none in the add sheet; an app before them ignores both. Also myData.topicLabels (US-73 AC23, health-core plan-sections.ts TOPICS): [{topic, title, shortcut}], every My health section's heading and the word its jump shortcut says. An engine before it sends none, and the app draws each heading's symbol with no words and its shortcut with none; an app before it ignores it. Also myData.supplements.list (US-80, health-core supplement-list.ts shownSupplements over us-products.ts productSupplementMenu, else the generic supplementMenu): {words, rows, group, others, lines, fdaLine}, the suggested supplement list as the record ticks it; words are {inside (over a product's ingredient rows), whichOne and placeholder (a ticked generic row's optional name box)}. Each row is {key (the supplementKey a tick saves), name (the name it saves), title, line, card (the Suggestion it opens, in its US form beside a product), dose (a ticked row offers a dose; a product row saves none), product, ticked, savedName}; product is {product, image (a photo's file name; the app draws the asset catalog image of its stem, none for a name it does not hold), safety (the safety sentences of its ingredients' explainers, verbatim, drawn first in the opened card; an engine before it sends none, and the app draws none), headline, subline, points [{text, sources}], lines, link {label, url} (none for omega-3 on the iPhone; only https on microvitamin.com or potassiumfiber.com, or their www., health-core PRODUCT_LINK_HOSTS, and the app opens no other), linkNote, inside [{title, card, note}]}. group is the \"Not in the capsules\" rows, sent only while the capsules are ticked; others are the keys of the person's other active supplements; lines go under the list; fdaLine is the FDA sentence for My health's disclaimer, US adults only. The optional trailing market argument (an App Store storefront code, \"USA\" or two letters) chooses the products: the US list for USA with isUS true or alone, the generic list and the drink elsewhere but New Zealand, the generic list with none. The drink row is left out when the record holds an eGFR below 45, current or outdated (US-80 AC26), or a current medicine or an active supplement its warning names (AC27); the list never carries the eGFR or a medicine. The drink's link is the plain page, with no UTM tag (AC27). Left out when there is no plan. An engine before it sends none, and the app draws today's section; an app before it ignores it, and an app that sends no market gets the generic list unless isUS is true.",
  },
  sectionsJson: {
    kind: 'sync',
    envelope: true,
    args: [['planJson', text]],
    returns: "[PlanSection] JSON",
  },
  fileNamesJson: {
    kind: 'sync',
    envelope: true,
    args: [['filesJson', text]],
    returns: "JSON array: each file's sourceFileName by health-core's rules (zipMemberName for {zip, path}, fileNameLine and the 255 cap for {name}), one call per read (US-52 AC13d)",
  },
  settledJson: {
    kind: 'sync',
    args: [],
    returns: "the last settled async door's answer as the envelope: {ok: true, value} or its failure",
  },
  ...OPTIONAL_DOORS,
  phoneEdit: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    result: EDIT_OUTCOME,
    args: [['recordJson', text], ['editJson', text], ['shownEpoch', z.int()], ['shownUnits', text], ['shownLpaUnit', text],
      ['nowIso', text], ['deviceId', text], ['unitsJson', text]],
    returns: "US-25 AC11g, AC17e. EditOutcome for the phone file in the sheet's units and per-test choices. An unchanged edit returns the original text. A refusal carries its reason and any occupied row id. The app keeps its own pin, hold and erase-count checks; this door adds the units, Lp(a) unit and epoch checks. With the door absent the app saves nothing and fails the edit (US-25 AC75).",
  },
} satisfies Record<string, Door>;

export type DoorName = keyof typeof DOORS;

/**
 * Refuses a call whose arguments are not the door's wire types (I-2 step 2): each door's first
 * line, `checkArgs('name', arguments)`, so a malformed call stops where it enters. Never the
 * value in the message: it may be health data.
 */
export function checkArgs(name: DoorName, values: ArrayLike<unknown>): void {
  const door: Door = DOORS[name];
  [...door.args, ...(door.optionalArgs ?? [])].forEach(([arg, type], at) => {
    if (!type.safeParse(values[at]).success) throw new TypeError(`${name}: ${arg} is not the contract's type`);
  });
}
