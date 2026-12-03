// The contract between the iPhone app and its JavaScript engine (I-2, ios/architecture.md D3,
// D14): the one source. contract-json.ts generates bridge-contract.json (hashed: its first 16
// SHA-256 hex digits are the bridge id) and bridge-optional.json (additions that keep the id)
// from it, byte for byte; contract.test.ts fails when either file drifts from it. Edit here,
// then regenerate: npx tsx ios/scripts/gen-contract.ts
//
// Per door: how it answers (kind), its arguments in order with their wire types, and the
// prose the app reads (returns). Results are opaque for now (step 1). A door's optionalArgs and
// optionalReturns are bridge-optional.json's both-way additions; optionalAt is the door's place
// in that file. An optionalDoor is exported but left out of the hashed file.
import * as z from '../../packages/health-core/src/zod';

/** How a door answers: JSON text now, a Promise, or a settle handle read with settledJson. */
export type DoorKind = 'sync' | 'promise' | 'settle';
/** One positional argument: its name in entry.ts and its wire type. */
export type Arg = readonly [name: string, type: z.ZodType];

export interface Door {
  kind: DoorKind;
  args: readonly Arg[];
  /** What the door answers, in words: hashed for a contract door. */
  returns: string;
  /** The answer's wire type, for the generated Swift; left out (opaque text) until it is typed. */
  result?: z.ZodType;
  /** A whole door outside the hashed file (bridge-optional.json optionalDoors). */
  optionalDoor?: true;
  /** The door's place among bridge-optional.json's doors, when it has additions there. */
  optionalAt?: number;
  optionalArgs?: readonly Arg[];
  optionalReturns?: string;
}

// Wire types. Positional values JavaScriptCore hands the engine.
const text = z.string();
const nullableText = z.string().nullable();
const number = z.number();
const flag = z.boolean();
const provider = z.enum(['dropbox', 'google-drive']);
// An ArrayBuffer from any context: JavaScriptCore's own, or Node's vm in the tests.
/** An ArrayBuffer from any context (JavaScriptCore's, or Node's vm in the tests). */
export const isArrayBuffer = (v: unknown): v is ArrayBuffer => Object.prototype.toString.call(v) === '[object ArrayBuffer]';
const nullableBytes = z.custom<ArrayBuffer>(isArrayBuffer).meta({ wire: 'bytes' }).nullable();
// An argument entry.ts declares optional (`unitsJson?`): the app sends it, the engine's own
// callers and tests may leave it out, and the door answers as before without it.
const maybeText = text.optional();
const maybeFlag = flag.optional();
const callback = z.custom<(text: string) => unknown>((v) => typeof v === 'function').meta({ wire: 'callback' });
const maybeCallback = z.custom<(text: string) => string>((v) => typeof v === 'function').meta({ wire: 'callback' }).optional();

// --- Edit: every change My health, Settings, the chat and Apple Health ask for -------------
// Wire shapes only; `.meta({ id })` names one for the generated Swift (contract-swift.ts). A field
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
  replace: z.boolean().optional(),
  /** With `replace`: the ids of the day's active halves the user saw. Any other set refuses. */
  seenIds: z.array(z.string()).optional(),
});

/** Medication and screening answers and a typed supplement (my-data-forms.ts, US-25 AC8). */
export const FORM_EDIT = z.discriminatedUnion('kind', [
  /** One answer to a medication question (`field` is a key of `medications`). */
  z.object({ kind: z.literal('medicationField'), field: z.string(), value: z.string() }),
  /** One screening answer; '' clears it. */
  z.object({ kind: z.literal('screening'), key: z.string(), value: z.string() }),
  /** A supplement typed by name, not on the list. */
  z.object({ kind: z.literal('customSupplement'), name: z.string() }),
]);

/** A medication row as the chat's change and its Undo read it (health-core ChatMedicationRow). */
const chatMedicationRow = z.object({ medicationKey: z.string(), drugName: z.string(), doseValue: z.number().nullable().default(null), doseUnit: z.string().nullable().default(null) })
  .meta({ id: 'ChatMedicationRow' });

/** The chat's edits, as Swift passes them back to cloudEdit or applyEditJson (chat-edits.ts). */
export const CHAT_EDIT = z.discriminatedUnion('kind', [
  /** One part ('medications' or 'review') of a reply's `proposedEdits`, exactly as the server sent
   *  them. `today`: the phone's day, YYYY-MM-DD. `seen`: the review preview's `seen`, passed back as it
   *  came; when the record no longer holds what the banner named, the review part is refused (US-67 AC3). */
  z.object({ kind: z.literal('chatEdits'), part: z.string(), edits: z.unknown(), today: z.string(), seen: z.unknown().optional() }),
  /** The medications part's Undo: each row as it was, written in order (chatEditsPreview's `undo`). */
  z.object({ kind: z.literal('chatUndo'), medications: z.array(chatMedicationRow) }),
]);

/** One reading from Apple Health (health-core DeviceSample): in SI, at an instant with its zone's offset.
 *  `pairId`: shared by the two halves of one blood pressure, which land together or not at all. */
const healthSample = z.object({ externalId: z.string(), metricType: z.string(), value: z.number(), measuredAt: z.string(), pairId: z.string().optional() })
  .meta({ id: 'HealthSample' });
/** One Health Records resource as HealthKit gave it (health-core ClinicalRecordInput). */
const healthRecord = z.object({ sourceId: z.string(), resourceType: z.string(), fhirVersion: z.string(), json: z.string() }).meta({ id: 'HealthRecord' });

const dose = { doseValue: z.number().nullable().optional(), doseUnit: z.string().nullable().optional() };

/** Every change the tab can ask for. Numbers are in the user's units. */
export const EDIT = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('profile'), sex: z.enum(['male', 'female']).optional(), birthYear: z.number().optional(), birthMonth: z.number().optional(),
    height: z.number().optional(), heightFeet: z.number().optional(), heightInches: z.number().optional(),
  }),
  PRESSURE_EDIT,
  /** 'si' or 'conventional'. */
  z.object({ kind: z.literal('units'), unitSystem: z.string() }),
  /** "Do you drink alcohol?" (US-60): set from the plan card or About you; null clears it. */
  z.object({ kind: z.literal('alcohol'), alcohol: z.string().nullable() }),
  /** Lp(a)'s unit, written to the record as the web writes it (US-05 AC2). */
  z.object({ kind: z.literal('lpaUnit'), unit: z.string() }),
  z.object({ kind: z.literal('add'), metric: z.string(), value: z.number(), day: z.string().optional() }),
  z.object({ kind: z.literal('correct'), id: z.string(), value: z.number() }),
  /** A medication's current state (US-06): the web's write, history row included. */
  z.object({ kind: z.literal('medication'), medicationKey: z.string(), drugName: z.string(), ...dose }),
  /** A supplement's current state; `status: 'stopped'` is the soft stop (US-06). */
  z.object({ kind: z.literal('supplement'), supplementKey: z.string(), supplementName: z.string(), ...dose, status: z.string(), startedAt: z.string().optional() }),
  /** Readings from Apple Health (US-25 AC13), in SI, each at an instant with its zone's offset:
   *  health-core's device-import decides what lands. */
  z.object({
    kind: z.literal('appleHealth'),
    samples: z.array(healthSample),
  }),
  /** Lab results from Health Records (US-72): health-core's health-records-import decides what lands. */
  z.object({ kind: z.literal('healthRecords'), records: z.array(healthRecord) }),
  ...FORM_EDIT.options,
  /** The ticked values of an uploaded lab report (US-52 AC8), written by the web's bulk rule. */
  z.object({ kind: z.literal('labImport'), extractionJson: z.string(), refs: z.array(z.string()), reportDay: z.string() }),
  /** A new value for a lab test the record holds, on a day, in the unit the sheet showed (US-25 AC25):
   *  health-core's `addLabValue`, the web's lab add too, named by its series key (`labSlotKey`). */
  z.object({ kind: z.literal('labAdd'), series: z.string(), value: z.number(), day: z.string().optional(), unit: z.string().optional() }),
  /** The add sheet's add (US-73 AC8): any test by name, in the unit typed, as the web's general add
   *  (AddLabTest.tsx). An engine before it knows no such kind, and the edit fails. */
  z.object({ kind: z.literal('labAddName'), name: z.string(), value: z.number(), unit: z.string(), day: z.string().optional() }),
  ...CHAT_EDIT.options,
]).meta({ id: 'EngineEdit' });

// --- Answers the app decodes (typed; every other door's answer is still opaque) -------------

/** What a Health Records batch did (US-72), counts only. `undated` (AC18): of `notRead`, those
 *  with a bad date; optional, so an engine before it still decodes. */
const healthRecordCounts = z.object({ added: z.int(), corrected: z.int(), withdrawn: z.int(), alreadyInRecord: z.int(), notRead: z.int(), undated: z.int().optional() })
  .meta({ id: 'HealthRecordCounts' });

/** applyEditJson's and cloudEdit's answer: the new record, or why it refused. `reason`: the engine's
 *  code ("out-of-range", "slot-occupied", "invalid-edit"); `message`: its words for the person;
 *  `existingId`: the row holding the day; `erase`: in the cloud, the erase the new record is at. */
export const EDIT_OUTCOME = z.object({
  ok: z.boolean(), record: z.string().optional(), reason: z.string().optional(), message: z.string().optional(),
  existingId: z.string().optional(), erase: z.string().optional(), healthRecords: healthRecordCounts.optional(),
}).meta({ id: 'EditOutcome' });

/** convertJson's answer: `value` unrounded, for an edit; `text` as the record shows it; `feetInches` for a height. */
export const CONVERSION = z.object({
  value: z.number(), text: z.string(),
  feetInches: z.object({ feet: z.int(), inches: z.int() }).meta({ id: 'HeightFeetInches' }).nullable(),
}).meta({ id: 'UnitConversion' });

// --- Failure: one shape for every door's refusal or fault (I-10), declared ahead of use ----------
// No door answers it yet; each reason is one given today. `open`: a build reads a later reason as `unknown`.
/** Why the engine refused; `message` holds its words for the person. */
export const REFUSAL_REASON = z.enum([
  'invalid-edit', 'invalid-value', 'out-of-range', 'slot-occupied', 'record-changed', 'chat-refused', 'units-changed', 'not-open', 'erased',
  'phone-write', 'not-found', 'invalid-date', 'core-name', 'unknown-metric', 'core-metric', 'unknown-unit', 'future-date', 'not-active',
  'value-changed', 'invalid-platform', 'invalid-state', 'invalid-event', 'invalid-record', 'record-too-new', 'engine-error', 'invalid-originals',
  'not-saving', 'not-ready',
]).meta({ id: 'RefusalReason', open: true });
/** What went wrong with the cloud: the app says it in its own words (SyncProblem.swift). */
export const CLOUD_REASON = z.enum(['sign-in', 'too-new', 'storage-full', 'unreachable', 'not-open', 'no-original']).meta({ id: 'CloudReason', open: true });
/** A fault; its `message` is for code, never shown. */
export const FAILED_REASON = z.enum(['engine-error', 'invalid-record']).meta({ id: 'FailedReason', open: true });
export const FAILURE = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('refused'), ok: z.literal(false), reason: REFUSAL_REASON, message: z.string(), existingId: z.string().optional() }),
  z.object({ kind: z.literal('cloud'), ok: z.literal(false), reason: CLOUD_REASON, message: z.string() }),
  z.object({ kind: z.literal('failed'), ok: z.literal(false), reason: FAILED_REASON, message: z.string() }),
]).meta({ id: 'EngineFailure' });
/** A door's answer once it carries the failure: its value, or why not. */
export const answerOf = <T extends z.ZodType>(value: T) => z.union([z.object({ ok: z.literal(true), value }), FAILURE]);
export type RefusalReason = z.infer<typeof REFUSAL_REASON>;

export type Edit = z.infer<typeof EDIT>;
export type PressureEdit = z.infer<typeof PRESSURE_EDIT>;
export type FormEdit = z.infer<typeof FORM_EDIT>;
export type ChatEdit = z.infer<typeof CHAT_EDIT>;

export const CONTRACT_ABOUT = "The contract between the native app and its JavaScript engine (ios/architecture.md D3, US-25 AC18). The app's bridge id is the first 16 hex digits of this file's SHA-256 (EngineRelease.bridge in Swift); a downloaded engine is accepted only for the same id. Any change here is a new bridge, so an engine that needs it waits for an app update. bridge.test.ts and EngineBridgeContractTests.swift fail if either side drifts from this file.";

export const OPTIONAL_ABOUT = "Additions to bridge-contract.json that work both ways, so they do not feed its hash and keep the bridge id (ios/architecture.md D3, D14). Three kinds only. An optional trailing argument: an app built before it sends one fewer, and the engine must answer as it did before when the argument is undefined. An optional return field: an engine built before it leaves it out, and the app must read its absence as none; an app built before it ignores a field it does not know. An optional door (optionalDoors, 2026-11-05, orchestrator decision): a whole new door entry.ts exports but bridge-contract.json leaves out, so adding it keeps the bridge id. An old app never calls a door it does not know. A new app normally runs an engine at least as new as its bundled one (the version must beat the bundled engine, anti-rollback), so the door is normally there, but safety does not rest on that: Swift calls an optional door only through HealthEngine.optionalCall, which reads a missing door as the feature being unavailable, never a crash. That nil is the insurance, not the expected path. A door's arguments and answer are frozen once added (bridge.test.ts snapshots them): append-only, a field may be added, never renamed, retyped or dropped. Anything else, or anything an older app cannot do without, belongs in bridge-contract.json and is a new bridge. bridge.test.ts and EngineBridgeContractTests.swift count each door's arity as its contract args plus these; bridge.test.ts also checks each optional argument trails the contract ones by name and that a call with only the contract args answers as one with them undefined. An optional return field's absence is tested per feature (US-61: USProductsTests). A real bridge change never goes here.";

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
export const EVENTS: readonly string[] = ['changed', 'failed', 'saved', 'saving', 'synced'];

/** Values the engine exports beside its doors. */
export const VALUES: Record<string, string> = {
  engineVersion: "number, UTC yyyymmddHHMM",
  schemaVersion: "number, the record schema the engine writes",
};

/** Every door, contract doors in the hashed file's order, then the optional doors. */
export const DOORS = {
  applyEditJson: {
    kind: 'sync',
    result: EDIT_OUTCOME,
    args: [['recordJson', text], ['editJson', text], ['nowIso', text], ['deviceId', text], ['unitsJson', maybeText]],
    // The counts also carry an optional `undated` (US-72 AC18; `healthRecordCounts` above). This text
    // is left as it is on purpose: it is hashed into the bridge id, and an optional count that an
    // older app ignores and an older engine leaves out needs no bridge move (cloudEdit's too).
    returns: "{ok:true, record} or {ok:false, reason, message}; the edit kinds include healthRecords {kind:'healthRecords', records:[{sourceId, resourceType, fhirVersion, json}]} (US-72), whose answer adds healthRecords {added, corrected, withdrawn, alreadyInRecord, notRead}; an engine without that kind must not reach an app that sends it",
  },
  chatContextJson: {
    kind: 'sync',
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "chat context JSON; the app forwards every top-level key it holds, labEgfrOutdated included (US-07 AC8: true when a newer creatinine outdates the lab eGFR, so the server's chat plan withholds potassium advice as the engine does); and limits (US-12 AC20: a lab result printed as a limit, by input field, {comparator, bound, graded}; the field itself never holds the plan's representative, and the server grades the limit again); an app whose allow-list lacks a key the engine produces must not run this engine",
  },
  chatEditsJson: {
    kind: 'sync',
    args: [['recordJson', text], ['editsJson', text], ['nowIso', text], ['deviceId', text], ['today', text], ['unitsJson', maybeText]],
    returns: "{medications: {lines: [{text}], undo: Edit} | null, review: {lines: [{text, replaces}], refusal} | null} JSON: what the chat's proposedEdits would do, in the phone's units (US-67 AC3); apply with the chatEdits and chatUndo edits through applyEditJson or cloudEdit",
    optionalAt: 2,
    optionalReturns: "review.seen: opaque JSON, what the record held for each review line (US-67 AC3). The app passes it back as `seen` on the review part's chatEdits edit, and the engine refuses that Save when the record has changed since. An engine before it sends none, and the app sends no seen; an edit without seen saves as before. Also medications.refusal (string or null; with a refusal, lines is [] and undo is null): the reply's medication change could not be read, so nothing is saved and the app says so. An engine before it sends medications null instead, and an app before it ignores the field.",
  },
  chatDeleteJson: {
    kind: 'settle',
    args: [['historyText', nullableText], ['conversationId', text], ['nowIso', text], ['deviceId', text]],
    returns: "settle handle; read with settledJson",
  },
  chatListJson: {
    kind: 'settle',
    args: [['historyText', nullableText], ['nowIso', text], ['deviceId', text]],
    returns: "conversation list JSON",
  },
  chatMessagesJson: {
    kind: 'settle',
    args: [['historyText', nullableText], ['conversationId', text], ['nowIso', text], ['deviceId', text]],
    returns: "messages JSON",
  },
  chatRecordExchangeJson: {
    kind: 'settle',
    args: [['historyText', nullableText], ['exchangeJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "settle handle; read with settledJson",
  },
  cloudClose: {
    kind: 'promise',
    args: [['copyDown', flag]],
    returns: "Promise of JSON",
  },
  cloudEdit: {
    kind: 'sync',
    result: EDIT_OUTCOME,
    args: [['editJson', text], ['erase', text], ['shownUnits', text], ['nowIso', text], ['unitsJson', maybeText], ['shownLpaUnit', maybeText]],
    returns: "JSON outcome; for a healthRecords edit it adds healthRecords, as applyEditJson's",
  },
  cloudErase: {
    kind: 'promise',
    args: [['historyText', nullableText], ['nowIso', text], ['keepChat', maybeCallback]],
    returns: "Promise of JSON",
  },
  cloudFlush: {
    kind: 'promise',
    args: [],
    returns: "Promise of JSON",
  },
  cloudHidden: {
    kind: 'sync',
    args: [],
    returns: "JSON",
  },
  cloudLabImport: {
    kind: 'sync',
    args: [['extractionJson', text], ['refsJson', text], ['reportDay', text], ['erase', text], ['shownUnits', text], ['nowIso', text], ['unitsJson', text]],
    returns: "cloudEdit's JSON outcome with the labSaveSummary taken in the same step (US-52 AC8)",
    optionalAt: 6,
    optionalReturns: "summary.sameDay (US-52 AC8b), as labSaveSummaryJson's. An engine before it sends none; an app before it ignores it.",
  },
  cloudOpen: {
    kind: 'promise',
    args: [['provider', provider], ['deviceId', text], ['firstConnect', flag], ['mergePhone', flag]],
    returns: "Promise of JSON",
    optionalAt: 4,
    optionalReturns: "eraseEpoch (lead H200, US-25 AC16j): the record's own meta.eraseEpoch (0 when unset), beside record, erase and session in the view. The same view is the 'changed' news's payload and cloudErase's view, so both carry it too. The app holds a new session's first record undrawn when its eraseEpoch differs from the one the record shown was drawn at, even when it cannot draw it, so the pre-erase copy is never shown over another device's erase. An engine before it sends none, and the app holds only on its other evidence, as before; an app before it ignores the key.",
  },
  cloudRefresh: {
    kind: 'promise',
    args: [],
    returns: "Promise of JSON",
  },
  cloudVisible: {
    kind: 'sync',
    args: [],
    returns: "JSON",
  },
  documentSave: {
    kind: 'promise',
    args: [['recordJson', text], ['extractionJson', text], ['choiceJson', text], ['original', nullableBytes], ['erase', text], ['nowIso', text], ['deviceId', text]],
    returns: "Promise of JSON: {ok, record, erase?, saved, unstored, stored} or {ok:false, reason, message}; files one document or a lab report's original through health-core's saveDocuments (US-52 AC13d)",
  },
  erasePhoneJson: {
    kind: 'settle',
    args: [['recordText', text], ['historyText', nullableText], ['nowIso', text], ['deviceId', text]],
    returns: "settle handle; read with settledJson",
  },
  healthWritesJson: {
    kind: 'sync',
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "[HealthWrite] JSON",
  },
  historyJson: {
    kind: 'sync',
    args: [['recordJson', text], ['metric', text], ['nowIso', text], ['deviceId', text], ['unitsJson', maybeText]],
    returns: "MetricHistory JSON",
    optionalAt: 0,
    optionalArgs: [['series', maybeText]],
    optionalReturns: "rows[].bound and rows[].note (US-12 AC20): a lab result printed as a limit carries bound, its number in the row's unit, and its value reads \"> 60\"; the chart plots it at bound, hollow and out of the line. note is the plan's word on an active limit the shared rule (row-grade.ts limitUngraded) leaves ungraded, shown in place of \"Used in your plan\"; since US-12 AC21 also on weight, waist and blood pressure rows. An engine before them sends neither, so the app draws every point from value as before; an app before them finds no number in a limit's value, so it leaves that point off the chart and still lists it with its symbol. Also, for series \"lab\" (US-25 AC25): metric is a lab test's series key and the answer is that test's history (labHistory), the same shape; every row carries unit (its own, as displayed) and an exact row number (its value unrounded, for the chart; a limit has bound instead); unitsNote (health-core mixedUnitsNote) is present only for a series reported in more than one unit, so the page draws no chart. An engine before it takes no series and answers a lab key as no core metric (the read fails), so the app shows no history; an app before it sends none. Also, for series \"egfr\" and \"whtr\" (US-73 AC7): the worked-out series of that name, metric unread, in the same shape, one row a day, newest first, each row's id \"<series>:<source row id>\" (read only: a correction by it finds no row) and its number; an egfr row carries source (\"lab\" or \"calculated\"), and the whtr answer carries target (\"Normal <0.5\", health-core WHTR_TARGET). The egfr answer also carries plan {day, source}: the day and source (\"lab\" or \"calculated\") of the eGFR the plan uses now, a lab limit included (no point in the series), left out when the plan has none; an engine before it sends none, and the app draws the series' newest point as before. An engine before them answers these two series as a core metric of that name, an empty or failed history, so the app shows none; an app before them sends none. Also the whtr answer's trend (US-62 AC43): the row's trend values, oldest first, health-core recentTrend as the web draws it; an engine before it sends none and the app draws no trend (a new app never runs one, by anti-rollback); an app before it ignores it and draws the newest seven. Also, for blood_pressure, rows[].systolicLimit and rows[].diastolicLimit (US-12 AC20a, #922): a half printed as a limit, as read (\"< 125\"), absent for an exact half; the chart draws that half hollow and out of its line. An engine before them sends neither, so the app draws every half as an exact point; an app before them ignores both.",
  },
  labReviewJson: {
    kind: 'sync',
    args: [['extractionJson', text], ['nowIso', text], ['recordJson', text], ['sourceFileName', text], ['contentHash', text], ['deviceId', text]],
    returns: "lab review JSON, with the document card (US-52 AC13d)",
  },
  labSaveSummaryJson: {
    kind: 'sync',
    args: [['recordJson', text], ['extractionJson', text], ['refsJson', text], ['reportDay', text], ['nowIso', text], ['deviceId', text]],
    returns: "summary JSON",
    optionalAt: 5,
    optionalReturns: "summary.sameDay (US-52 AC8b): the ticked values another reading of the same test that day displaced, as lines \"<labels>: another reading of this test is on the same day\" (health-core notSavedGroups); save all names them in its notes. An engine before it sends none, and the app names none; an app before it ignores it.",
  },
  mergeJson: {
    kind: 'sync',
    args: [['localJson', text], ['remoteJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "merged record JSON",
  },
  newRecordJson: {
    kind: 'sync',
    args: [['nowIso', text], ['deviceId', text], ['locale', text], ['timeZone', text]],
    returns: "record JSON",
  },
  numberJson: {
    kind: 'sync',
    args: [['text', text]],
    returns: "number or null JSON",
  },
  convertJson: {
    kind: 'sync',
    result: CONVERSION,
    args: [['metric', text], ['value', number], ['from', text], ['to', text]],
    returns: "{value, text, feetInches|null} JSON: a typed value in the other units by health-core's factors, for onboarding's entry-only unit switches (US-54 AC6)",
  },
  planJson: {
    kind: 'sync',
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text], ['unitsJson', maybeText]],
    returns: "Plan JSON",
  },
  remindersJson: {
    kind: 'sync',
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "PhoneReminders JSON",
    optionalAt: 3,
    optionalArgs: [['firstSeenJson', maybeText]],
    optionalReturns: "firstSeen (US-17 AC15): the day each follow-up reminder was first seen on this phone, keyed <category>:<organize|checkin|repeat>:<due day>, so a moved due date starts a new reminder, returned only when the app sent firstSeenJson; the app keeps it on the phone and sends it back, so a follow-up fires the first morning it is seen and then every 90 days from that day. An app before it sends none and gets none, and its follow-ups repeat from the due day as before; an engine before it ignores the argument and sends no firstSeen, and the app leaves what it keeps unchanged. Also notifications[].hour (US-25 AC32): the hour on the phone's clock each notification shows, the engine's NOTIFY_HOUR (9), so the app keeps no copy of it; the list was already cut to iOS's 64, soonest first, and the app keeps no copy of that either. An app before it ignores the field and shows them at its own 9:00, the same hour; an engine before it sends none (a stale bundled engine; anti-rollback keeps older delivered ones off the phone), and the app shows it at its fallback 9:00, kept equal to NOTIFY_HOUR by a test, so no reminder is dropped.",
  },
  screenJson: {
    kind: 'sync',
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text], ['unitsJson', maybeText]],
    returns: "{myData: MyData, plan: {sections: [PlanSection], tiles: [StatTile], ms} or {error, planError}} JSON from one read and one computePlan: My data and the Plan tab's layout and summary tiles, the web's Quick Stats (US-25 AC2, AC22), each tile with its required `about` line (US-57 AC5); tiles [] when they cannot be drawn; myData.vo2Bands is the VO2 max bands row {sex, fromAge, toAge, p20, p50, p80} or null (US-56 AC8), where p20 is the Low line: FRIEND's P20, or from age 60 Apple's Low Cardio Fitness alert line, which can exceed p50 (men 80 to 89), so an app that assumes p20 < p50 must not receive it; ms the whole milliseconds from computePlan through the tiles and the layout; planError true for health-core's PlanError; throws when My data cannot be drawn",
    optionalAt: 1,
    optionalArgs: [['isUS', maybeFlag]],
    optionalReturns: "plan.usProducts: us-products.ts's usProductSections, the [PlanSection] ready to draw, for isUS true (the App Store storefront USA) and a known adult: on the Supplements section each product card's suggestion carries usProduct {product, name, line, url} and its US description and references, and the section carries ownershipLine. Left out when no block shows (US-61). An app before it sends no isUS, so it gets none; an engine before it sends no usProducts, so the app draws the plain sections. Its first shape (2026-10-31, {blocks, ownershipLine}) was read by no shipped app, so the change is safe for builds 3 and 4. Also myData.vitals[], bloodTests[] and psa rows' target (health-core rowTarget(...).alone for a row with no value, else .bare, or null) and previous (the newest earlier day's value in the row's units, or null), US-62 AC8/AC9: an engine before them sends neither, and the app draws the row with its date alone and no bracketed value; an app before them ignores both. Also every such row's status (health-core row-grade.ts valueStatus or pressureStatus: \"ok\", \"warn\", \"bad\" or null) and gradeWords (gradeWords: the words a screen reader says after an off-target value, or null), US-62 AC8 / US-25 AC17, and myData.labTests, the lab tests beyond the core ones as rows of the same shape (lab-series.ts groupLabValues, the web's MyDataRows.tsx labRows): an engine before them sends none, and the app draws every value plain, speaks no grade and lists no lab test row; an app before them ignores all three. Also every such row's note (US-12 AC21): \"Printed as a limit, so the plan cannot grade it against its cutoff.\" for a latest value printed as a limit the rule leaves ungraded, else null, which the app says where the grade would be; an engine before it sends none, and the app says nothing there; an app before it ignores it. Also myData.labTests rows' series: \"lab\" (US-25 AC25): the app opens, reads and adds to a lab test by it, never by name, so a lab test named like a core metric keeps its own page; an engine before it sends no labTests at all. Also movedRecord (US-66 AC14): the record as text when reading recordJson moved its blood tests into one table; the app opening the phone's file writes it there once. An engine before it sends none, so the file stays in the old shape until the next edit, as before; an app before it ignores it. Also plan.topics (US-73 AC3): health-core topicSections over usProducts when it shows, else sections, placed against myData's medication and screening questions: {sections: [{topic, title, cards, ownershipLine?}], medicines: [{key, suggestions}], screenings: [{group, suggestions}]}; every suggestion is in a card or a row, an urgent one in both; topic ids are weight, sleep, fitness, bloodPressure, cholesterol, screening, skin, bloodTests, supplements and other, and the app draws an id it does not know under Other. Left out when the plan cannot be laid out by topic. An engine before it sends none, and the app draws the sections; an app before it ignores it. Also myData.supplements' active and stopped rows' stoppedDay (US-73 AC10b): a stopped one's latest stop, YYYY-MM-DD on the phone, null when active or no stop is recorded; the app says \"Stopped <day>\" on a stopped row. An engine before it sends none, and the app says \"Stopped\" alone; an app before it ignores it. Also myData.documents (US-73 AC12, documents.ts documentShelf): {scans, others}, each [{id, title, typeLabel, day (YYYY-MM-DD or null), content (the extracted markdown), sourceFileName (or null), original ({name, mimeType}, null for a text-only row)}], newest first and an undated one last; live rows only and never a lab report's archive row, as the web's Documents list. An engine before it sends none, and the app lists no documents; an app before it ignores it. Also each original's previewName (US-14 AC14, health-core file-kinds.ts originalPreview): the name Quick Look may open it under, or null when it may not open; an engine before it sends none, and the app opens no original in Quick Look (stricter, never looser); an app before it ignores it. Also myData.vo2Bands' bands and note (US-56 AC16, health-core vo2max-bands.ts vo2MaxBandsFor): bands is [{band (\"low\", \"belowAverage\", \"aboveAverage\" or \"high\"), label, from (number or null for Low), below (number or null for High)}], the bands with room, low to high, each including its lower bound; note is the sentence under the legend. The app places a value in the first band it is below the below of, and draws the labels and note as sent, keeping no cut-point rule or band word of its own. An engine before them sends neither, and the app shows no bands; an app before them ignores both and draws from p20, p50 and p80 as before. Also myData.creatinineLink (US-73 AC15, health-core egfr-links.ts creatinineLinkShows): true when creatinine has an active value, so the lab eGFR's page links to \"Creatinine\"; the app keeps no rule of its own. An engine before it sends none, and the app shows no Creatinine link; an app before it ignores it and links only when creatinine has a value, the same rule. Also the reduce-alcohol suggestion's alcoholQuestion {title, message, stillDrinks} (US-60 AC7, health-core alcohol-question-words.ts appAlcoholQuestion), on that suggestion in sections, usProducts and topics: the Dismiss question's words for the answer the record holds; the app keeps no copy. An engine before it sends none, and the app shows no Dismiss on the card (About you still sets the answer); an app before it ignores it and draws its own copy.",
  },
  sectionsJson: {
    kind: 'sync',
    args: [['planJson', text]],
    returns: "[PlanSection] JSON",
  },
  fileNamesJson: {
    kind: 'sync',
    args: [['filesJson', text]],
    returns: "JSON array: each file's sourceFileName by health-core's rules (zipMemberName for {zip, path}, fileNameLine and the 255 cap for {name}), one call per read (US-52 AC13d)",
  },
  settledJson: {
    kind: 'sync',
    args: [],
    returns: "the last settled async door's answer",
  },
  labSearchJson: {
    kind: 'sync',
    optionalDoor: true,
    args: [['text', text]],
    returns: "US-73 AC8: the core and catalogue blood tests a typed name finds, best first, as JSON [{name, key, kind (\"core\" or \"catalogue\"), units (the stored unit first)}] (health-core labSearch); [] for blank text. An engine before it has no such door: the app reads that as no search (optionalCall answers nil), never a crash.",
  },
  bpSysAdvance: {
    kind: 'sync',
    optionalDoor: true,
    args: [['systolic', text], ['diastolic', text]],
    returns: "US-02 AC6, AC12: one bare word, never JSON (health-core bpSysAdvance): \"advance\" (move the focus to the diastolic at once), \"defer\" (move it after the pause, if the systolic still has it) or \"stay\", for the systolic and diastolic as typed; \"stay\" whenever the diastolic holds text. An engine before it has no such door: the app reads that as no move (optionalCall answers nil), as before, never a crash.",
  },
  documentOriginal: {
    kind: 'promise',
    optionalDoor: true,
    args: [['id', text]],
    returns: "US-73 AC12: a Promise of the listed document's original as an ArrayBuffer, read from the open cloud by the document's id (the record's fileRef, never a path from the app); rejects when no cloud is open, the record names no original for that id, or the cloud cannot give it. Since review R6 of PR 972 the rejection's message is failure JSON, {kind, detail}: kind \"not-open\", \"no-original\", or the cloud's failure as a save classes it (\"sign-in\", \"unreachable\", \"storage-full\", \"too-new\"); an app before it reads any rejection as the original not loading. An engine before it has no such door: the app reads that as no original to open (optionalCall answers nil), never a crash.",
  },
  uploadVerdictsJson: {
    kind: 'sync',
    optionalDoor: true,
    args: [['request', text]],
    returns: "Shared upload PR 3 (US-52 AC7): the upload's verdicts for one pick, by health-core upload-rules (fileVerdict, zipMemberVerdict, UPLOAD_LIMITS.phone), as JSON {limits: {fileBytes, zipBytes, filesPerPick, zipMembers, pdfPages, textPageChars, folderBytes, photoPx, sendsInFlight, convertsInFlight}, files: [verdict], zipMembers: [verdict]} for request {files: [{name, bytes}], zipMembers: [path]}, in order; each verdict \"keep\", \"tooLarge\", \"unsupported\" or \"hidden\". An engine before it has no such door: the app reads that as unavailable (optionalCall answers nil) and keeps nothing: the shared upload runs only on an engine that has the door, and the app holds no Swift copy of these rules (lead U14). Also fileTypes (US-52 AC19, health-core PHONE_FILE_TYPES): {extension: MIME type} for each kind a picked file is read as; a folder's walk keeps these, so it keeps what a direct pick keeps. The app also reads limits' pdfPages, textPageChars, photoPx and filesPerPick. An engine before fileTypes sends none, and the app walks today's kinds (pdf, jpg, jpeg, png, heic); a limit missing reads as today's value; an app before them ignores both.",
  },
  labReviewGroupsJson: {
    kind: 'sync',
    optionalDoor: true,
    args: [['recordJson', text], ['extractionJson', text], ['refsJson', text], ['reportDay', text], ['nowIso', text], ['deviceId', text]],
    returns: "US-13 AC13, US-52 AC8: one lab report's import review for the refs ticked now (refsJson, a JSON array of labReviewJson item refs) and the test day (reportDay, YYYY-MM-DD, or \"\" while none is set: values with no day of their own are then \"waiting\", never sent; a value with its own day keeps it), by health-core import-review.ts against the record read raw: JSON {summary, items: [{ref, group (\"sure\", \"unsure\", \"saved\", \"notSaved\" or \"waiting\"), reasons? (unsure only), conflict? (the words for a different value already held that day), refusal? (the save's own refusal line for a value outside its range)}], omitted (the extraction's own refused and unread rows as lines), check: {title, footer} | null, sure: {willSave, showAll, hide} | null, alreadySaved: string | null, notSaved: {title, lines, footer} | null, saveRefs (the ticked refs Save sends, in the order it must send them), save (the Save button's words, or null when no value could be written: no Save)}. Every word is health-core's; the app asks again when a tick or the day changes. An engine before it has no such door: the app reads that as no groups (optionalCall answers nil) and lists every value as a row, never a crash.",
  },
  cloudOnline: {
    kind: 'sync',
    optionalDoor: true,
    args: [],
    returns: "US-09 AC30: '{}'. The app calls it when NWPathMonitor reports the network satisfied again: the open cloud session retries a failed save (at most once a minute; this trigger never after a refused sign-in) and catches up as a return does, and that catch-up's re-read still retries a failed save first, a refused sign-in's included (lead A25); nothing when no cloud is open. An engine before it has no such door: optionalCall answers nil and nothing is retried on that trigger, never a crash.",
  },
  cloudEraseHeld: {
    kind: 'promise',
    optionalDoor: true,
    args: [],
    returns: "S50b (US-25 AC16i): a Promise of one word, asked before Disconnect or a switch closes anything. It flushes the open session first, as a close does, then says whether an erase made on this phone is still unsent: 'none' (no session, no such erase, or a save has carried it), 'transient' (its last save failed in a way known to pass: a network call with no answer, a timeout, an abort, 408, 429, a 5xx, or Google's rate or daily limit), 'definite' (the provider refused it: storage full, a refused sign-in, another 4xx) 'unknown' (anything else, a failure no report explained included) or 'expired' (a transient failure 24 hours or more after the erase's first failed send, owner 2026-11-14). Only 'transient' holds the Disconnect; the app runs today's path on every other word and on one it does not know. cloudClose's answers are unchanged. An engine before it has no such door: optionalCall answers nil and Disconnect runs as before, never a crash.",
  },
  // The shared upload (design PR 12, US-52 AC8c, upload-doors.ts). Each answers its JSON, or on
  // malformed input the refusal {ok: false, reason, message}: reason "invalid-platform",
  // "invalid-state", "invalid-event", "invalid-record", "record-too-new" or "engine-error"; never a throw. The
  // state is health-core UploadState, opaque to the app: it stores what a door answered and
  // sends it back. An engine before them has no such doors: optionalCall answers nil, and the
  // app says the pick was not read, never a crash.
  uploadStartJson: {
    kind: 'sync',
    optionalDoor: true,
    args: [['platform', text]],
    returns: "Shared upload (US-52 AC8c): a new upload's state JSON (health-core initialUpload) for platform \"web\" or \"phone\"; any other platform is refused (\"invalid-platform\").",
  },
  uploadStepJson: {
    kind: 'sync',
    optionalDoor: true,
    args: [['stateJson', text], ['eventJson', text], ['recordJson', text], ['deviceId', text]],
    returns: "Shared upload (US-52 AC8c): one event through health-core transition, as JSON {state, effects}. The event is health-core UploadEvent less what only the engine knows, strict (an unnamed key is refused, invalid-event); the parsed event runs: hashed {run, id, hash} (the engine adds known from the record, knownIndex and knownAs); streamEnded {run, id, line, now}, the streaming lab route's end, line its last NDJSON line as received or null when there was none: the engine reads it (health-core labStreamAnswer), status 200 with a checked read becomes answered, anything else sendFailed with the shared code, no line or an unreadable one the network failure; sendFailed {run, id, status (null when no answer came), body (the answer's text, or null), contentType (its header, or null), local (optional, the phone's own outcome when no lab-read answer came; status and body are then not read: {kind: cannotAttest}; {kind: attestFailed, stage, code}, short words; {kind: refused, status, message}, its App Attest registration or challenge refused, under 500 app_refused, from 500 server_error, with the words; {kind: badAnswer}; or {kind: timeout | dropped | unreachable}, how the request failed on the way, the network failure with today's iPhone words)} for a real HTTP refusal before any stream, read by health-core appGateFailure (a final 401 and other 4xx but 422 and 429 app_refused, the gate's 400 body_read_failed the network's, a 413 too_large, the gate's own error words carried as text) or for the phone's own outcome; a streamed 5xx keeps the server's words too; answered {run, id, extraction, now} for a whole read, checked (UPLOAD_EXTRACTION), the engine adds legacy (readIsLegacy); saveStarted {reviewed (optional)}, reviewed being the list the view drawn at the tap carried, sent back untouched: Save writes only those values and counts or names each one it could not write. Before any event, a chosen Replace whose target no longer holds its slot on the record (another writer moved, corrected or deleted it) is dropped and its value unticked (health-core replacesLost); uploadViewJson and uploadSavePlanJson draw the state the same way. recordJson: the record as text, \"\" for none; read only for hashed, answered and streamEnded, and while a Replace is chosen (\"\" drops no Replace), through deviceId (the app's own, as the screen doors take it). Steps are strictly serial: one call at a time, each given the state the previous one returned; otherwise an event is lost and its effects' answers are dropped as stale. A record a newer app wrote is refused as record-too-new, in readRecord's words. The full wire per event is entry.ts uploadStepJson's comment.",
  },
  uploadViewJson: {
    kind: 'sync',
    optionalDoor: true,
    args: [['stateJson', text], ['recordJson', text], ['nowIso', text], ['cloudConnected', flag], ['deviceId', text]],
    returns: "Shared upload (US-52 AC8c): the drawable view, health-core UploadView as JSON {progress, summary, sections, sure, documents, files, notices, save, stop, done, phase, refused, closeEnabled, doneLabel, editable, alreadySaved, reviewed (what this page would write, [{file, ref, lab}], for the app to send back on saveStarted)} plus engineError (this door's own engine-error words, for a later call that answers nothing), every string resolved and every count made; one uploadReview of the state against the record per call, so it counts what uploadSavePlanJson writes for the same inputs. cloudConnected: originals are stored and counted only with a cloud. deviceId: the app's own, as the screen doors take it. Costly for a large upload (entry.ts): at most one call per frame, coalesced, off the main thread.",
  },
  uploadSavePlanJson: {
    kind: 'sync',
    optionalDoor: true,
    args: [['stateJson', text], ['recordJson', text], ['nowIso', text], ['cloudConnected', flag], ['deviceId', text]],
    returns: "Shared upload (US-52 AC8c): what one Save writes, health-core UploadSavePlan as JSON {labRows: [{fileId, rows}], documents: [{fileId, fields}], labArchives: [{fileId, sourceFileName, reportDate}], archiveOnly: [{fileId, fields}], counts: {values, documents, archived, originals}}, from the same review rule as uploadViewJson. Read only: the save itself goes through uploadSaveJson.",
  },
  uploadUsageJson: {
    kind: 'sync',
    optionalDoor: true,
    args: [['stateJson', text]],
    returns: "Shared upload (US-12 AC10): the run's usage counts for upload_outcome, health-core uploadUsageCounts as JSON {known?, failedFinal?, firstReadSeconds?}, each a whole number capped at 1000; {} before a pick. Counts only, never a name, hash or value.",
  },
  uploadSaveJson: {
    kind: 'promise',
    optionalDoor: true,
    args: [['stateJson', text], ['recordJson', text], ['erase', text], ['nowIso', text], ['deviceId', text], ['originalsJson', text], ['readOriginal', callback]],
    returns: "Shared upload (US-52 AC8c, US-14 AC10): a Promise of one Save, health-core uploadSave: the pick's values (bulkAppendValues) and its document and lab archive rows (saveDocuments, labArchivePayload listing the rows the values wrote) in one step, for a state in its saving phase. erase as documentSave takes it: with a cloud open, the engine first writes each original the save plan stores, once, reading its bytes by calling readOriginal(fileId) only for the files originalsJson ({fileId: mimeType}) names as its own, as it writes it; anything but a non-empty ArrayBuffer within the per-file cap (UPLOAD_LIMITS fileBytes) is no original. Then every row is written on the session's record as it stands at that moment (the phone's copy and its pending marker first), so an edit that landed meanwhile is kept and a value whose (metric, day) it took is skipped; nothing new commits nothing. The Save is held to the session open when it is asked: none open then, or another one open by the time it runs (even at the same erase), refuses as not-open. '' for no cloud: onto recordJson, keeping no original. One Save at a time, in documentSave's queue. Answers JSON {ok: true, record (the record as text), erase? (with a cloud), outcome: {values (rows written), documents (the letters and documents the review listed to be saved that were saved, as the Save label counts them: never a lab report's archive row nor an original filed behind a held row), archived (originals filed behind a held row), unstored (originals the plan stores that did not land: unreadable, over the cap, or refused by the cloud; their rows keep the hash alone), skippedValues and skippedLabValues (each present only when above 0: values the reviewed page would write, carried by saveStarted, whose slot another writer took before the commit, a core value or another lab; the done view names them), refused (present only when the commit refused a value because the record changed meanwhile: each {label, reason} in the review's not-saved reasons or {line}, the web's refusal words; the done view names them)}}, the app's saved event's outcome as it is (the done view then warns when unstored is above 0), or {ok: false, reason, message}: reason invalid-state, invalid-record, record-too-new, invalid-originals, not-saving, not-ready (a selected value Save would refuse, or a report waiting for its day, in the view's words; nothing written), not-open, erased, phone-write or engine-error; the app sends each as a saveFailed, which Save can try again. A repeat on the record it saved writes nothing and answers zero counts.",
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
