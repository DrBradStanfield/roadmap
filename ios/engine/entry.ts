// The engine the iPhone app runs in JavaScriptCore (ios/architecture.md D2).
// The same health-core the web runs; this file only gives Swift a string-in, string-out door, because JSON is the one shape both sides share.
// Its door list is bridge-contract.json; bridge.test.ts holds the two together.
// bundle.ts is what the app loads: these doors, those the contract marks `envelope`
// answering the failure envelope (I-10). The engine's tests call them here, plain.
import { appAlcoholQuestion } from '../../packages/health-core/src/alcohol-question-words';
import { eraseIdentityOf } from '../../packages/health-core/src/erase-identity';
import { mergeFiles } from '../../packages/health-core/src/merge';
import { buildRecordScreen, recordPlanOf } from '../../packages/health-core/src/record-screen';
import type { RecordPlan } from '../../packages/health-core/src/record-plan';
import { CURRENT_SCHEMA_VERSION, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { planSections } from '../../packages/health-core/src/plan-sections';
import { parseLocalisedNumber } from '../../packages/health-core/src/parseNumber';
import { fromCanonicalValue, toCanonicalValue, UNIT_DEFS, type MetricType, type UnitSystem } from '../../packages/health-core/src/units';
import { cmToFeetInches, formatDisplayValue } from '../../packages/health-core/src/units-display';
import { labSearch } from '../../packages/health-core/src/lab-extraction';
import { bpSysAdvance as sysAdvance } from '../../packages/health-core/src/bp-advance';
import { phoneUnitSystem as unitsForPhone } from '../../packages/health-core/src/phone-units';
import { HEALTH_RECORDS_RULES_VERSION } from '../../packages/health-core/src/health-records-import';
import { uploadFileName } from '../../packages/health-core/src/upload-flow';
import { deviceWrites } from '../../packages/health-core/src/device-export';
import { productSupplementMenu } from '../../packages/health-core/src/us-products';
import { editPhoneRecord } from './phone-edit';
import { appleHealthDays } from './apple-health-days';
import { moveTestAnswer } from './move-test-door';
import { movedRecord, idOf, newRecord, readRecord, readView, Refusal } from './my-data';
import { newerRecord } from './contract-reminder-refusal';
import { currentValueRows } from '../../packages/health-core/src/blood-tests';
import { chartState, valueReadings } from '../../packages/health-core/src/chart-state';
import { labPage, metricHistory } from './my-data-forms';
import { derivedHistory } from '../../packages/health-core/src/record-derived-rows';
import { chatEditsPreview } from './chat-edits';
import { readUnitChoices } from './unit-choices';
import { phoneReminders } from './reminders';
import { libraryReading } from '../../packages/health-core/src/library/reading';
import { installShim, type Natives } from './shim';
import { eraseHeld, NOT_OPEN, open } from './cloud';
import { cloudFailure } from './cloud-adapters';
import { CloudFailure } from './failure';
import { StorageError } from '../../packages/health-core/src/adapter';
import { documentShelf } from './documents';
import { fileVerdict, PHONE_FILE_TYPES, UPLOAD_LIMITS, zipMemberVerdict } from '../../packages/health-core/src/upload-rules';
import { checkArgs } from './contract';
import { uploadPlanOf, uploadStart, uploadStep, uploadUsage, uploadViewOf } from './upload-doors';
import { medicationEdit, medicationView } from './medication-doors';
import { uploadSaveRun, type OriginalReader } from './upload-save-door';
import { onboardingSteps } from '../../packages/health-core/src/onboarding-steps';
import { ONBOARDING_PLAN_ASK } from './contract-onboarding-plan';
import { SUPPLEMENT_DOSE_ASK, SUPPLEMENT_SEARCH_ASK } from './contract-supplement-dose';
import { withDoseUnit, supplementDoseSave, supplementSearchOptions, whichOneName } from '../../packages/health-core/src/supplement-sheet';
import { SUPPLEMENT_DOSE_REFUSED } from '../../packages/health-core/src/supplement-dose';

// Swift supplies the cloud adapters’ web APIs (shim.ts). Node runs the parity goldens without them.
declare const __native: Natives | undefined;
if (typeof __native !== 'undefined') installShim(globalThis as unknown as Record<string, unknown>, __native);

// scripts/build-engine.mjs stamps the engine version. The app checks the version and
// record schema against the signed manifest before trusting a download (D3, US-25 AC18).
declare const __ENGINE_VERSION__: number | undefined;
/** This bundle's version, UTC yyyymmddHHMM; 0 when run from source. */
export const engineVersion: number = typeof __ENGINE_VERSION__ === 'number' ? __ENGINE_VERSION__ : 0;
/** The record schema this engine writes; an update may never change it (D3). */
export const schemaVersion: number = CURRENT_SCHEMA_VERSION;

/** health-core's merge of two records, as JSON: the app's self-test runs it on a
 *  downloaded engine before trusting it (rows kept, entered-in-error sticky, the
 *  higher eraseEpoch). */
export function mergeJson(localJson: string, remoteJson: string, nowIso: string, deviceId: string): string {
  checkArgs('mergeJson', arguments);
  const ctx = { deviceId, now: nowIso };
  return JSON.stringify(mergeFiles(readRecord(localJson, nowIso, deviceId), readRecord(remoteJson, nowIso, deviceId), ctx));
}

// Cloud sync (cloud.ts): cloudOpen, cloudRefresh, cloudFlush, cloudClose, cloudErase and
// documentSave answer a Promise; the rest answer at once.
export { cloudClose, cloudEdit, cloudErase, cloudFlush, cloudHidden, cloudOpen, cloudRefresh, cloudVisible } from './cloud';
export { cloudStepJson, placeName } from './cloud-step';
export { documentSave } from './cloud-documents';
// "Delete all my data" on the phone's own file (erase.ts); a cloud's is cloudErase.
export { erasePhoneJson } from './erase';
/** The `sourceFileName` of each file read, as JSON (US-52 AC13d): the document
 *  dedup key, by health-core's own rule (uploadFileName, the shared upload's too), one call per read. A
 *  ZIP member (`{ zip, path }`) by zipMemberName, the web's rule and cap; any other file (`{ name }`) on
 *  one line and cut to the cap, as the connector stores one. */
export function fileNamesJson(filesJson: string): string {
  checkArgs('fileNamesJson', arguments);
  const files = JSON.parse(filesJson) as Array<{ name: string } | { zip: string; path: string }>;
  return JSON.stringify(files.map((f) => uploadFileName('zip' in f ? { zip: f.zip, name: f.path } : { name: f.name })));
}

/** The record plan for the app's self-test and parity goldens. Tests pin `nowIso`. `unitsJson`,
 *  here and on the doors below: the phone's per-test units (unit-choices.ts); an app older
 *  than them sends nothing, and every metric shows in the record's units. */
export function planJson(recordJson: string, nowIso: string, deviceId: string, unitsJson?: string): string {
  checkArgs('planJson', arguments);
  return JSON.stringify(recordPlanOf(readView(recordJson, nowIso, deviceId), nowIso, readUnitChoices(unitsJson)));
}

/** The parity goldens read this layout as JSON. The web's results panel uses the same function. */
export function sectionsJson(planJsonText: string): string {
  checkArgs('sectionsJson', arguments);
  const plan = JSON.parse(planJsonText) as RecordPlan;
  return JSON.stringify(planSections(plan.suggestions));
}

// My health and Settings (my-data.ts and record-rows.ts). A record from disk is read as the plan's is,
// migrated, so a record the web wrote in an older shape reads the same.

/** A first-launch record, as JSON. */
export function newRecordJson(nowIso: string, deviceId: string, locale: string, timeZone: string): string {
  checkArgs('newRecordJson', arguments);
  return JSON.stringify(newRecord(nowIso, deviceId, locale, timeZone));
}

/** RecordStore and the app's self-test read `{myData, plan}`, from one read and one
 *  record plan (health-core computeRecordPlan, US-77), so My health's rows and its plan always
 *  show the same record (US-25 AC2). `plan` is `{sections, tiles, ms}`: the layout sectionsJson
 *  gives and the record plan's plain numbers as tiles (record-tiles.ts), in the phone's per-test
 *  units. D2's plan budget (ms) runs from input derivation through the tiles, planSections
 *  and the supplement list's menu, before My health rows and topicSections. The clock gives whole ms.
 *  A tile that cannot be drawn never blanks the plan
 *  (adversary R7): no tiles instead. A record that cannot be planned gives `{error, planError}`,
 *  `planError` true when it has no usable height, and never blanks My health. My health's rows that cannot be drawn throw the whole call.
 *  `isUS`: the App Store storefront is the US (US-61), read only when no `market` is given. `plan.usProducts`, US-61's
 *  product cards, is no longer sent (US-80): the products live in `myData.supplements.list`, and an app that reads
 *  `usProducts` draws `sections` without it.
 *  `movedRecord`: the record as text, when reading `recordJson` moved its blood tests into
 *  one table (US-66 AC14); the app writes it to the phone's file once, as it opens it. Left
 *  out when nothing moved, so the written record never gives it again.
 *  `erase`: the record's erase identity, as a cloud view sends it (US-25 AC16g).
 *  `plan.topics`: the same cards by topic for My health (health-core topicSections, US-73 AC3),
 *  from `sections`, placed against My health's own questions.
 *  `market` (US-80): the App Store storefront code; `myData.supplements.list` is the suggested supplement list,
 *  with Dr Brad's products for a known adult in the US (or `isUS` true with no market), the drink elsewhere but
 *  New Zealand, and the generic list otherwise. The iPhone is the doctor's posture. */
export function screenJson(recordJson: string, nowIso: string, deviceId: string, unitsJson?: string, isUS?: boolean, market?: string, includeLayout?: boolean): string {
  checkArgs('screenJson', arguments);
  const file = readView(recordJson, nowIso, deviceId);
  const choices = readUnitChoices(unitsJson);
  return JSON.stringify({ erase: eraseIdentityOf(file), ...buildRecordScreen(file, nowIso, choices, {
    idOf, documentShelf, includeLayout,
    // The alcohol card carries its Dismiss question. It mentions every device only
    // while a cloud record is open here (US-60 AC7). An app drawn from the layout has no Settings (US-83 AC5).
    alcoholQuestion: appAlcoholQuestion(file.profile.alcohol ?? undefined, open !== null, includeLayout === true),
    supplementMenu: (suggestions, results, drinkWarning) => productSupplementMenu(suggestions, {
      results, drinkWarning, market: typeof market === 'string' ? market : isUS === true ? 'US' : null, posture: 'doctor', medium: 'ios',
    }),
    startTimer: () => {
      const start = Date.now();
      return () => Date.now() - start;
    },
    movedRecord: () => movedRecord(recordJson, nowIso, deviceId),
  }) });
}

export { applyEditJson } from './phone-edit';
export { typedEntryJson, onboardingAnswerJson } from './typed-doors';
export { bloodTestSearchJson, medicineSheetSaveJson, otherUnitJson, phoneHoldsJson, removeValueJson, updateCheckMinutes } from './value-doors';
/** The captured sheet on the phone's file (US-25 AC11g). */
export function phoneEdit(recordJson: string, editJson: string, shownEpoch: number, shownUnits: string, shownLpaUnit: string, nowIso: string, deviceId: string, unitsJson: string): string {
  checkArgs('phoneEdit', arguments);
  return editPhoneRecord(recordJson, editJson, nowIso, deviceId, unitsJson, { epoch: shownEpoch, units: shownUnits, lpaUnit: shownLpaUnit });
}

export function moveTestJson(request: string): string {
  checkArgs('moveTestJson', arguments);
  return JSON.stringify(moveTestAnswer(request));
}

export async function appleHealthDaysJson(request: string): Promise<string> {
  checkArgs('appleHealthDaysJson', arguments);
  return JSON.stringify(await appleHealthDays(request));
}

/** What the chat's proposed edits would do (US-67 AC3), as JSON: `{ medications: { lines, undo } | null,
 *  review: { lines, refusal, seen } | null }`, in the phone's units; `seen` goes back on the review's
 *  chatEdits edit, so a Save refuses when the record changed since. `editsJson`: the reply's `proposedEdits` as
 *  received; `today`: the phone's day. The record is read raw, as the chatEdits edit writes it. */
export function chatEditsJson(recordJson: string, editsJson: string, nowIso: string, deviceId: string, today: string, unitsJson?: string): string {
  checkArgs('chatEditsJson', arguments);
  return JSON.stringify(chatEditsPreview(readRecord(recordJson, nowIso, deviceId), JSON.parse(editsJson), nowIso, today, readUnitChoices(unitsJson)));
}

/** A typed number as JSON, by the web's reader (Arabic-Indic digits too, US-25 AC39): the
 *  number, or null when it is not a plain decimal. */
export function numberJson(text: string): string {
  checkArgs('numberJson', arguments);
  return JSON.stringify(parseLocalisedNumber(text) ?? null);
}

/** A typed value in the other units, as JSON, by health-core's own factors (units.ts):
 *  `value` unrounded, for an edit; `text` as the record would show it; `feetInches` for
 *  a height. Onboarding's unit switches are for entry only (US-54 AC6). */
export function convertJson(metric: string, value: number, from: string, to: string): string {
  checkArgs('convertJson', arguments);
  const systems = ['si', 'conventional'];
  if (!Object.prototype.hasOwnProperty.call(UNIT_DEFS, metric) || !systems.includes(from) || !systems.includes(to) || !Number.isFinite(value)) {
    throw new Error('convertJson: unknown metric, units or value');
  }
  const canonical = toCanonicalValue(metric as MetricType, value, from as UnitSystem);
  return JSON.stringify({
    value: fromCanonicalValue(metric as MetricType, canonical, to as UnitSystem),
    text: formatDisplayValue(metric as MetricType, canonical, to as UnitSystem),
    feetInches: metric === 'height' ? cmToFeetInches(canonical) : null,
  });
}

/** The values to write to Apple Health, as JSON (US-25 AC14, device-export.ts): the values
 *  a person entered, never the app's own imports. */
export function healthWritesJson(recordJson: string, nowIso: string, deviceId: string): string {
  checkArgs('healthWritesJson', arguments);
  // The raw record: a correction's chain and source run through hidden rows too, and
  // deviceWrites takes only active rows of known metrics with a valid number (US-65).
  return JSON.stringify(deviceWrites(readRecord(recordJson, nowIso, deviceId), 'apple_health'));
}

/** Every value recorded for one metric, newest first, as JSON (US-25 AC9). `series` "lab": `metric`
 *  is a lab test's series key (US-25 AC25); an app before it sends none, and is answered as before.
 *  "whtr": the waist-to-height series (US-73 AC7); `metric` "whtr-summary" asks for its newest two rows
 *  and the trend, which an engine before it answers with every row (US-25 AC61). The record profile shows
 *  no worked-out eGFR series (US-77). */
export function historyJson(recordJson: string, metric: string, nowIso: string, deviceId: string, unitsJson?: string, series?: string): string {
  checkArgs('historyJson', arguments);
  const file = readView(recordJson, nowIso, deviceId);
  const page = series === 'lab' ? labPage(file, metric) : undefined;
  const history = page?.history ?? (series === 'whtr' ? derivedHistory(file, nowIso, metric === 'whtr-summary')
    : metricHistory(file, metric, nowIso, readUnitChoices(unitsJson)));
  const readings = series === 'whtr' ? history.rows : valueReadings(page ? page.lab : currentValueRows(file), metric);
  const state = chartState(readings, history.metric, page?.lab?.mixedUnits, history.rows.some(row => row.status === 'active'));
  return JSON.stringify('line' in state ? { ...history, singleReadingLine: state.line } : history);
}

/** The core and catalogue blood tests a typed name finds, best first, as JSON (health-core labSearch,
 *  US-73 AC8): the add sheet's matches. An optional door (bridge-optional.json): not in the hashed
 *  contract, so an app reaches it only through HealthEngine.optionalCall. */
export function labSearchJson(text: string): string {
  checkArgs('labSearchJson', arguments);
  return JSON.stringify(labSearch(text));
}

/** Whether the typed systolic moves the focus to the diastolic, as one bare word (health-core
 *  bpSysAdvance, US-02 AC6, AC12): "advance" at once, "defer" after the pause, or "stay". The
 *  blood pressure sheet asks it for each systolic typed. An optional door, like labSearchJson. */
export function bpSysAdvance(systolic: string, diastolic: string): ReturnType<typeof sysAdvance> {
  checkArgs('bpSysAdvance', arguments);
  return sysAdvance(systolic, diastolic);
}

/** The units a new record starts in on the phone, as one bare word, "si" or "conventional"
 *  (health-core phoneUnitSystem, US-05 AC8). An optional door, like labSearchJson: an app reaches
 *  it only through HealthEngine.optionalCall; the app always runs an engine at least as new as its own. */
export function phoneUnitSystem(locale: string, timeZone: string, measurement: string, regionMeasurement: string): string {
  checkArgs('phoneUnitSystem', arguments);
  return unitsForPhone(locale, timeZone, measurement, regionMeasurement);
}

/** The lab results rules version (health-core HEALTH_RECORDS_RULES_VERSION, US-72, lead M1), as JSON
 *  {version}: the phone reads every Apple Health lab result again when it moves. Optional, like labSearchJson. */
export function labResultsRulesJson(): string {
  checkArgs('labResultsRulesJson', arguments);
  return JSON.stringify({ version: HEALTH_RECORDS_RULES_VERSION });
}

/** The iPhone's onboarding plan, as JSON (health-core onboardingSteps' phone.plan, US-54 AC14): the first page and
 *  each page's next and previous, for `ask` as the contract describes it. Optional, like labSearchJson. */
export function onboardingPlanJson(ask: string): string {
  checkArgs('onboardingPlanJson', arguments);
  return JSON.stringify(onboardingSteps({ rule: 'phone.plan', ...ONBOARDING_PLAN_ASK.parse(JSON.parse(ask)) }));
}

/** What the supplement sheet sends on Save, as JSON {dose} (health-core supplementDoseSave, US-06 AC35); a dose the
 *  rule does not allow is refused in health-core's words. Optional, like labSearchJson. */
export function supplementDoseSaveJson(ask: string): string {
  checkArgs('supplementDoseSaveJson', arguments);
  const { text, stored, shown, unit, previousUnit } = SUPPLEMENT_DOSE_ASK.parse(JSON.parse(ask));
  const save = withDoseUnit(supplementDoseSave(text, stored, shown), unit, stored, previousUnit);
  if (save.kind === 'refused') throw new Refusal('invalid-value', SUPPLEMENT_DOSE_REFUSED);
  if (save.kind === 'needsUnit') throw new Refusal('invalid-value', save.message);
  return JSON.stringify({ dose: save.dose });
}

/** The add search's rows in order, as JSON {state, options} (health-core supplementSearchOptions, US-06 AC36): the matching
 *  choices by key, then the typed name last when it is new. Optional, like labSearchJson. */
export function supplementSearchJson(ask: string): string {
  checkArgs('supplementSearchJson', arguments);
  const { search, choices, taken, own } = SUPPLEMENT_SEARCH_ASK.parse(JSON.parse(ask));
  const { state, options } = supplementSearchOptions(search, choices, taken);
  return JSON.stringify({ state, named: own === undefined ? undefined : whichOneName(search, own), options: options.map((o) => (o.kind === 'choice'
    ? { kind: 'choice', key: o.choice.key, name: o.choice.name } : { kind: 'custom', key: null, name: o.name })) });
}

/** The upload's verdicts for one pick on the phone, as JSON (health-core upload-rules, US-52 AC7):
 *  `request` {files: [{name, bytes}], zipMembers: [path]} answers {limits, files: [verdict],
 *  zipMembers: [verdict], fileTypes}, in order, each "keep", "tooLarge", "unsupported" or "hidden". An optional
 *  door: an app reaches it only through HealthEngine.optionalCall and keeps nothing without it (lead U14). */
export function uploadVerdictsJson(request: string): string {
  checkArgs('uploadVerdictsJson', arguments);
  const { files = [], zipMembers = [] } = JSON.parse(request) as { files?: Array<{ name: string; bytes: number }>; zipMembers?: string[] };
  return JSON.stringify({
    limits: UPLOAD_LIMITS.phone,
    files: files.map(({ name, bytes }) => fileVerdict({ name, bytes, platform: 'phone' })),
    zipMembers: zipMembers.map((path) => zipMemberVerdict(path, 'phone')),
    fileTypes: PHONE_FILE_TYPES,
  });
}

// The shared upload (upload-doors.ts, design PR 12, US-52 AC8c): optional doors, each answering
// its JSON or refusing in its own words (the envelope's refused, I-10 step 3). The state is opaque.

/** A new upload's state for `platform` ("web" or "phone"). */
export function uploadStartJson(platform: string): string {
  checkArgs('uploadStartJson', arguments);
  return uploadStart(platform);
}

/**
 * One event: `{state, effects}`. The contract the app's upload runner is written against: Swift
 * sends only what it saw; the door fills in what only the engine knows (health-core upload-schema.ts
 * UPLOAD_EVENTS is the full shape). Times are ISO strings; `run` is the effect's run being answered.
 * - picked {files: [{id, name, bytes, kind: "file" | "zip"}], needsConsent, now}
 * - consented {} · stop {} · close {} · discard {} · retry {id (a file id or "all")}
 * - saveStarted {reviewed?, reviewedFits?, reviewedLetters?}: the view's `reviewed` and its ready `fits` and `letters` as drawn at the tap; Save writes only those.
 * Before every event (and in the view and plan doors), a chosen Replace whose target left its slot on the record is
 * dropped and its value unticked (health-core replacesLost): the app never sends that event itself.
 * - listed {run, zip (the ZIP's file id), members: [{id, name, bytes}]} · zipFailed {run, zip}
 * - hashed {run, id, hash}: the door adds `known` (knownIndex and knownAs over the record).
 * - hashFailed {run, id} · converted {run, id, pages, truncated} · convertFailed {run, id, reason: "unreadable" | "timeout"}
 * - streamEnded {run, id, line, now}: the streaming lab route (lab-read) ended. `line`: its last
 *   NDJSON line exactly as received, text; null when the stream ended without one. The door reads
 *   it (health-core labStreamAnswer): `{status: 200, body: {success: true, data}}` with data a
 *   checked read becomes `answered` (legacy added); any other status or body becomes `sendFailed`
 *   with the shared code (a 429 daily limit stops the run); no line or an unreadable one is the
 *   network failure, which Try again mends. The app never decides read or failed itself.
 * - sendFailed {run, id, status (HTTP status, null when no answer came), body (its text, null when
 *   none), contentType (its header, null when none)}: a real HTTP refusal before any stream (the
 *   gate's 401, 413, 429, 503) or a thrown request; the door adds `failure` (appGateFailure: a final 401, and any other 4xx but 422 and 429, is
 *   app_refused, a 413 too_large; the gate's own `error` words, trimmed and capped, travel as text).
 *   `local` (optional), the phone's own outcome when no lab-read answer came; status and body are
 *   then not read (US-52 AC7e): {kind: "cannotAttest"}; {kind: "attestFailed", stage, code} (each
 *   letters, digits, dash or underscore, at most 24); {kind: "refused", status, message}, the App
 *   Attest registration or challenge refused (under 500 app_refused, from 500 server_error, with
 *   its words); {kind: "badAnswer"}; or {kind: "timeout" | "dropped" | "unreachable"}, how the
 *   request failed on the way. The gate's 400 `body_read_failed` is the network's, mended.
 * - answered {run, id, extraction (a read, as received), now}: for a route that answers the read
 *   whole; the door checks it (health-core UPLOAD_EXTRACTION) and adds `legacy` (readIsLegacy).
 * - chose {id, change, now}: change is one of {tick, on}, {testDay}, {previousDay}, {replace,
 *   correctsId}, {edit, value}, {document: {title?, kind?, date?, and with `fits` screening?, result?}}.
 * - saved {run, attempt, outcome: {values, documents, archived}} · saveFailed {run, attempt, message}
 * Every event is strict: a key it does not name (`known`, `legacy` or `failure` from the app, a
 * change naming two kinds) is refused ("invalid-event"), and the parsed event is what runs.
 * `recordJson` ("" for none) is read only for hashed, answered and streamEnded, through `deviceId`,
 * the app's own, as the screen doors read it.
 * Steps are strictly serial: one call at a time, each given the state the previous one returned.
 * Two steps from one state, or a step given an older state, lose an event (a landing, a run
 * number, a choice): its effects may already be running, and their answers then match no file or
 * a stale run and are dropped, so a file can wait forever or a send can run twice.
 */
export function uploadStepJson(stateJson: string, eventJson: string, recordJson: string, deviceId: string, fits?: boolean, letters?: boolean): string {
  checkArgs('uploadStepJson', arguments);
  return uploadStep(stateJson, eventJson, recordJson, deviceId, fits, letters);
}

/**
 * The drawable view (health-core uploadView), from one review of the state against the record.
 * Cost: about 20 ms in Node and 50 ms jitless for 200 read ten-value reports, so likely 100 to 200
 * ms on a phone's JavaScriptCore; a step is about a fifth of that. Call it at most once per frame,
 * after the latest step of a burst (coalesce, never one view per event), and off the main thread.
 */
export function uploadViewJson(stateJson: string, recordJson: string, nowIso: string, cloudConnected: boolean, deviceId: string, fits?: boolean, letters?: boolean): string {
  checkArgs('uploadViewJson', arguments);
  return uploadViewOf(stateJson, recordJson, nowIso, cloudConnected, deviceId, fits, letters);
}

/** What Save writes (health-core uploadSavePlan), from the same review rule as the view. */
export function uploadSavePlanJson(stateJson: string, recordJson: string, nowIso: string, cloudConnected: boolean, deviceId: string, fits?: boolean, letters?: boolean): string {
  checkArgs('uploadSavePlanJson', arguments);
  return uploadPlanOf(stateJson, recordJson, nowIso, cloudConnected, deviceId, fits, letters);
}

/** The run's usage counts for `upload_outcome` (health-core uploadUsageCounts): counts only. */
export function uploadUsageJson(stateJson: string): string {
  checkArgs('uploadUsageJson', arguments);
  return uploadUsage(stateJson);
}

/**
 * The shared upload's Save (upload-save-door.ts, health-core uploadSave): the pick's values and its
 * document and lab archive rows in one step, for a state in its `saving` phase. With a cloud open
 * (`erase`, as documentSave takes it) through the session, and the engine writes each original the
 * plan stores, reading its bytes with `readOriginal(fileId)` (an ArrayBuffer, or null) for the
 * files `originalsJson` ({fileId: mimeType}) names; with none (`erase` '') onto `recordJson`.
 * Resolves `{ok, record, erase?, outcome: {values, documents, archived, unstored}}`; Swift then
 * sends `saved {run, attempt, outcome}`. A refusal rejects as a Refusal, which the app's envelope
 * answers as refused (bundle.ts, US-25 AC51); Swift then sends `saveFailed`.
 */
export async function uploadSaveJson(stateJson: string, recordJson: string, erase: string, nowIso: string, deviceId: string, originalsJson: string, readOriginal: OriginalReader, fits?: boolean, letters?: boolean): Promise<string> {
  checkArgs('uploadSaveJson', arguments);
  return uploadSaveRun(stateJson, recordJson, erase, nowIso, deviceId, originalsJson, readOriginal, fits, letters);
}

/** The network came back (the app's NWPathMonitor, US-09 AC30): retry a failed save, at most once a
 *  minute and, on this trigger, never after a refused sign-in (LiveRefresh), then catch up. The
 *  catch-up's re-read still retries a failed save first, a refused sign-in's included (lead A25).
 *  Optional, like labSearchJson: an app before it never calls it. Answers '{}', nothing to read. */
export function cloudOnline(): string {
  checkArgs('cloudOnline', arguments);
  open?.live.online();
  return '{}';
}

/** Is an erase made here still unsent over a failure that may pass (S50b, US-25 AC16i)? Swift asks
 *  before Disconnect or a switch, and holds only on 'transient' (cloud.ts eraseHeld). Optional,
 *  like cloudOnline: an app before it never calls it. */
export async function cloudEraseHeld(): ReturnType<typeof eraseHeld> {
  checkArgs('cloudEraseHeld', arguments);
  return eraseHeld();
}

/** A listed document's original from the person's cloud, as bytes (US-73 AC12; the web's "View
 *  original file", US-14): the document page's door, optional like labSearchJson. By the document's
 *  id, so only a file the record names is read. Its failure is the envelope's cloud failure (US-25
 *  AC52; review R6 of PR 972): reason "not-open" when no cloud is open, "no-original" when the record
 *  names none for it, else the cloud's own, classed as a save's is (`cloudFailure`: sign-in, unreachable...). */
export async function documentOriginal(id: string): Promise<ArrayBuffer> {
  checkArgs('documentOriginal', arguments);
  const at = open;
  if (!at) throw new CloudFailure('not-open', NOT_OPEN);
  const doc = at.session.file.documents.find((d) => d.id === id && !d.deleted);
  if (!doc?.fileRef) throw new CloudFailure('no-original', 'This document has no original in your cloud.');
  try {
    return await (await at.host.store.readDocument(doc.fileRef, undefined, doc.contentHash)).arrayBuffer();
  } catch (error) {
    if (originalGone(error)) throw new CloudFailure('no-original', 'This document\'s original is not in your cloud.');
    throw cloudFailure(at.provider, error);
  }
}

/** The cloud no longer holds the original (PR 1051 review R1): any 404; Dropbox answers a download
 *  of a missing path 409 (path/not_found; dropbox-rest.ts `dropboxDownload` keeps the status, not
 *  the body, so every download 409 counts); Drive finds no file of that name (drive-rest-files.ts
 *  `driveDownloadDocument`, which sets no status but the reason not-found, #979). */
function originalGone(error: unknown): boolean {
  return error instanceof StorageError && (error.status === 404 || error.status === 409 || error.reason === 'not-found');
}
// The reference library (library.ts, US-77): static pages, the same for every reader; no door takes a record.
export { aboutPageFor, guideLinkFor, libraryFigureJson, libraryIndexJson, libraryPageJson } from './library';

/** How a library page reads, as JSON (health-core libraryReading, US-77 AC34): its sections in reading order, the
 *  words grouped, each drawing and the urgent ground placed; `null` for an id the library does not hold. Optional. */
export function libraryReadingJson(id: string): string {
  checkArgs('libraryReadingJson', arguments);
  return JSON.stringify(libraryReading(id));
}

export { inboxRunJson, inboxStart } from './inbox';
// Chat (US-52): app-doors.ts.
export { chatContextJson, chatListJson, chatMessagesJson, chatRecordExchangeJson, chatDeleteJson, settledJson } from './app-doors';
/** The phone's reminders (reminders.ts): health-core's record schedule plus the notification days, as JSON.
 *  `firstSeenJson` (US-17 AC15): the follow-up first-seen days the app keeps, unread: the record keeps no follow-up
 *  reminder (US-77 AC17), so the answer's firstSeen is empty and the app's entries clear. An app before it sends none. */
export function remindersJson(recordJson: string, nowIso: string, deviceId: string, firstSeenJson?: string): string {
  checkArgs('remindersJson', arguments);
  let file: RoadmapFile;
  try {
    file = readView(recordJson, nowIso, deviceId);
  } catch (error) {
    // US-25 AC76: only this door's refusal carries the newer record's checked header.
    if (!(error instanceof Refusal) || error.reason !== 'record-too-new') throw error;
    const record = newerRecord.safeParse(JSON.parse(recordJson)).data;
    const header = record && { schemaVersion: record.schemaVersion, eraseEpoch: record.meta.eraseEpoch };
    throw new Refusal(error.reason, error.message, undefined, header);
  }
  return JSON.stringify(phoneReminders(file, new Date(nowIso), undefined, firstSeenJson !== undefined));
}


export function medicationRecordsRulesJson(): string {
  checkArgs('medicationRecordsRulesJson', arguments);
  return JSON.stringify({ version: 1 });
}

export function medicationListJson(recordJson: string, nowIso: string, deviceId: string): string {
  checkArgs('medicationListJson', arguments);
  return medicationView(recordJson, nowIso, deviceId);
}

export function medicationReviewJson(recordJson: string, recordId: string, incomplete: boolean, nowIso: string, deviceId: string): string {
  checkArgs('medicationReviewJson', arguments);
  return medicationView(recordJson, nowIso, deviceId, { recordId, incomplete });
}

export async function medicationImportJson(recordsJson: string, recordJson: string, recordId: string, erase: string, nowIso: string, deviceId: string): Promise<string> {
  checkArgs('medicationImportJson', arguments);
  return medicationEdit({ records: recordsJson }, recordJson, recordId, erase, nowIso, deviceId);
}

export async function medicationReviewSaveJson(draftJson: string, incomplete: boolean, recordJson: string, recordId: string, erase: string, nowIso: string, deviceId: string): Promise<string> {
  checkArgs('medicationReviewSaveJson', arguments);
  return medicationEdit({ draft: draftJson, incomplete }, recordJson, recordId, erase, nowIso, deviceId);
}
