// The optional doors (contract.ts, bridge-optional.json optionalDoors): exported by entry.ts but left
// out of the hashed file, so adding one keeps the bridge id. DOORS spreads them in at this place.
import { problemCodes } from '../../packages/health-core/src/medication-review';
import * as z from '../../packages/health-core/src/zod';
import type { Door } from './contract';
import { callback, flag, maybeFlag, text } from './contract-wire';
import { UPLOAD_STEP } from './contract-upload-step';
import { UPLOAD_VIEW } from './contract-upload-view';
import { APPLE_HEALTH_DAYS_ANSWER } from './contract-apple-health-days';
import { BLOOD_TEST_SEARCH, LAB_SEARCH } from './contract-lab-search';
import { UPLOAD_VERDICTS } from './contract-upload-verdicts';
import { UPLOAD_SAVE_PLAN } from './contract-upload-save-plan';
import { UPLOAD_USAGE } from './contract-upload-usage';
import { UPLOAD_SAVE } from './contract-upload-save';
import { LIBRARY_READING } from './contract-library-reading';
import { LIBRARY_FIGURE } from './contract-library-figure';
import { libraryLink } from './contract-library';
import { ONBOARDING_ANSWER, TYPED_ENTRY } from './contract-typed';
import { ONBOARDING_PLAN } from './contract-onboarding-plan';
import { SUPPLEMENT_DOSE_SAVE, SUPPLEMENT_SEARCH } from './contract-supplement-dose';
import { INBOX_ANSWER } from './contract-inbox';
import { MEDICINE_SHEET_SAVE } from './contract-medicine-sheet';
import { OTHER_UNIT, REMOVE_VALUE_ANSWER } from './contract-value-doors';
import { CLOUD_STEP } from './contract-cloud-step';
import { PHONE_WORDS_ANSWER } from './contract-phone-words';
import { PLACE_NAMES } from './place';

export const OPTIONAL_DOORS = {
  moveTestJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['request', text]],
    returns: "US-04 AC10: eligible blood test rows, a preview, or the result of moving the whole test. Without this door the app offers no move.",
  },
  removeValueJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['request', text]],
    result: REMOVE_VALUE_ANSWER,
    returns: "US-04 AC12: a request of kind offer answers each active history row that can be removed, its record row ids and the confirmation's words, with each day written as the request's dates give it; kind remove marks those rows entered-in-error on the phone's record or the open cloud (saved), or writes nothing when they changed or an erase landed since (changed). Without this door the app offers no Remove.",
  },
  otherUnitJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['metric', text], ['typed', text], ['unit', text]],
    result: OTHER_UNIT,
    returns: "US-03 AC8: health-core otherUnitOffer as JSON {unit, question, action}, or null, for a number typed in unit (\"si\" or \"conventional\"): outside that unit's limits but inside the other's. Without this door the app asks nothing.",
  },
  appleHealthDaysJson: {
    kind: 'promise',
    envelope: true,
    optionalDoor: true,
    args: [['request', text]],
    result: APPLE_HEALTH_DAYS_ANSWER,
    returns: "US-81: a Promise of whose apple-health.json is, {kind}: \"off\", \"mine\", \"other\" (another phone writes it) or \"recordChanged\" (the open record is at another erase), after a status, turnOn, takeOver, save or turnOff request naming the erase identity the app showed; or {kind: \"erased\", warning} after an erase request. A cloud that cannot be read or written, or none open, is its cloud failure. An engine before it has no such door: the app's switch says it could not be turned on.",
  },
  labSearchJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['text', text]],
    result: LAB_SEARCH,
    returns: "US-73 AC8: the core and catalogue blood tests a typed name finds, best first, as JSON [{name, key, kind (\"core\" or \"catalogue\"), units (the stored unit first)}] (health-core labSearch); [] for blank text. An engine before it has no such door: the app reads that as no search (optionalCall answers nil), never a crash.",
  },
  bloodTestSearchJson: {
    kind: 'sync', envelope: true, optionalDoor: true, args: [['ask', text]], result: BLOOD_TEST_SEARCH,
    returns: "US-83 AC5: what Add blood test lists, health-core bloodTestSearch over labSearch, as JSON {tests: [{row, name, units}], add}. A test the record can hold already names its row, and units holds the one it is shown in. Another has row null and the units it is saved in, the stored unit first. add is the typed name, trimmed, when nothing is listed for it, else null. ask is JSON {search (the box as typed), held ([{id, key (the metric or the series key), core, label, unit}], myData's bloodTests, psa and labTests in that order), offersPsa (myData.planRows.offersPsa)}, strict: an ask that does not read is refused as engine-error.",
  },
  bpSysAdvance: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['systolic', text], ['diastolic', text]],
    returns: "US-02 AC6, AC12: one bare word, never JSON (health-core bpSysAdvance): \"advance\" (move the focus to the diastolic at once), \"defer\" (move it after the pause, if the systolic still has it) or \"stay\", for the systolic and diastolic as typed; \"stay\" whenever the diastolic holds text. An engine before it has no such door: the app reads that as no move (optionalCall answers nil), as before, never a crash.",
  },
  phoneHoldsJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['phoneJson', text], ['shownJson', text], ['nowIso', text], ['deviceId', text]],
    returns: "US-25 AC92: true (health-core copyHolds) when merging the record shown (shownJson) into the phone's file (phoneJson) would change nothing, else false. The app asks it before it closes this engine for a newer one, and stays on this engine for any other answer. A text that does not read is refused, as readRecord refuses it. An engine before it has no such door: the app reads that as false (optionalCall answers nil), never a crash.",
  },
  documentOriginal: {
    kind: 'promise',
    envelope: true,
    optionalDoor: true,
    bytes: true,
    args: [['id', text]],
    returns: "US-73 AC12: a Promise of the listed document's original as an ArrayBuffer, read from the open cloud by the document's id (the record's fileRef, never a path from the app); answers the envelope (US-25 AC52), its value the bytes, or a cloud failure when no cloud is open (reason \"not-open\"), the record names no original for that id (\"no-original\"), or the cloud cannot give it (the cloud's failure as a save classes it: \"sign-in\", \"unreachable\", \"storage-full\", \"too-new\"); never rejects. Until AC52 it rejected with failure JSON, {kind, detail}, in the message (review R6 of PR 972). An engine before it has no such door: the app reads that as no original to open (optionalCall answers nil), never a crash.",
  },
  uploadVerdictsJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['request', text]],
    result: UPLOAD_VERDICTS,
    returns: "Shared upload PR 3 (US-52 AC7): the upload's verdicts for one pick, by health-core upload-rules (fileVerdict, zipMemberVerdict, UPLOAD_LIMITS.phone), as JSON {limits: {fileBytes, zipBytes, filesPerPick, zipMembers, pdfPages, textPageChars, folderBytes, photoPx, sendsInFlight, convertsInFlight}, files: [verdict], zipMembers: [verdict]} for request {files: [{name, bytes}], zipMembers: [path]}, in order; each verdict \"keep\", \"tooLarge\", \"unsupported\" or \"hidden\". An engine before it has no such door: the app reads that as unavailable (optionalCall answers nil) and keeps nothing: the shared upload runs only on an engine that has the door, and the app holds no Swift copy of these rules (lead U14). Also fileTypes (US-52 AC19, health-core PHONE_FILE_TYPES): {extension: MIME type} for each kind a picked file is read as; a folder's walk keeps these, so it keeps what a direct pick keeps. The app also reads limits' pdfPages, textPageChars, photoPx and filesPerPick, and (US-52 AC24) textPageThreshold: a PDF page with more characters than it is read as text, else as a scan. The optional pdfRenderScale, pdfMaxRenderSide and pdfJpegQuality set the scan size and JPEG quality (US-12 AC22). An engine before fileTypes sends none, and the app walks today's kinds (pdf, jpg, jpeg, png, heic); a limit missing reads as today's value; an app before them ignores both.",
  },
  cloudOnline: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [],
    returns: "US-09 AC30: '{}'. The app calls it when NWPathMonitor reports the network satisfied again: the open cloud session retries a failed save (at most once a minute; this trigger never after a refused sign-in) and catches up as a return does, and that catch-up's re-read still retries a failed save first, a refused sign-in's included (lead A25); nothing when no cloud is open. An engine before it has no such door: optionalCall answers nil and nothing is retried on that trigger, never a crash.",
  },
  cloudEraseHeld: {
    kind: 'promise',
    envelope: true,
    optionalDoor: true,
    args: [],
    returns: "S50b (US-25 AC16i): a Promise of one word, asked before Disconnect or a switch closes anything. It flushes the open session first, as a close does, then says whether an erase made on this phone is still unsent: 'none' (no session, no such erase, or a save has carried it), 'transient' (its last save failed in a way known to pass: a network call with no answer, a timeout, an abort, 408, 429, a 5xx, or Google's rate or daily limit), 'definite' (the provider refused it: storage full, a refused sign-in, another 4xx) 'unknown' (anything else, a failure no report explained included) or 'expired' (a transient failure 24 hours or more after the erase's first failed send, owner 2026-11-14). Only 'transient' holds the Disconnect; the app runs today's path on every other word and on one it does not know. cloudClose's answers are unchanged. An engine before it has no such door: optionalCall answers nil and Disconnect runs as before, never a crash.",
  },
  // Return an envelope even for malformed input (US-52 AC8c, US-25 AC50). Save is asynchronous (AC51).
  // Round-trip UploadState unchanged. Older engines lack these doors, so treat nil as an unread pick.
  uploadStartJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['platform', text]],
    returns: "Shared upload (US-52 AC8c): a new upload's state JSON (health-core initialUpload) for platform \"web\" or \"phone\"; any other platform is refused (\"invalid-platform\").",
  },
  uploadStepJson: {
    result: UPLOAD_STEP,
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['stateJson', text], ['eventJson', text], ['recordJson', text], ['deviceId', text]],
    optionalArgs: [['fits', maybeFlag], ['letters', maybeFlag]],
    returns: "Shared upload (US-52 AC8c): one event through health-core transition, as JSON {state, effects}. The event is health-core UploadEvent less what only the engine knows, strict (an unnamed key is refused, invalid-event); the parsed event runs: hashed {run, id, hash} (the engine adds known from the record, knownIndex and knownAs); streamEnded {run, id, line, now}, the streaming lab route's end, line its last NDJSON line as received or null when there was none: the engine reads it (health-core labStreamAnswer), status 200 with a checked read becomes answered, anything else sendFailed with the shared code, no line or an unreadable one the network failure; sendFailed {run, id, status (null when no answer came), body (the answer's text, or null), contentType (its header, or null), local (optional, the phone's own outcome when no lab-read answer came; status and body are then not read: {kind: cannotAttest}; {kind: attestFailed, stage, code}, short words; {kind: refused, status, message}, its App Attest registration or challenge refused, under 500 app_refused, from 500 server_error, with the words; {kind: badAnswer}; or {kind: timeout | dropped | unreachable}, how the request failed on the way, the network failure with today's iPhone words)} for a real HTTP refusal before any stream, read by health-core appGateFailure (a final 401 and other 4xx but 422 and 429 app_refused, the gate's 400 body_read_failed the network's, a 413 too_large, the gate's own error words carried as text) or for the phone's own outcome; a streamed 5xx keeps the server's words too; answered {run, id, extraction, now} for a whole read, checked (UPLOAD_EXTRACTION), the engine adds legacy (readIsLegacy); saveStarted {reviewed (optional)}, reviewed being the list the view drawn at the tap carried, sent back untouched: Save writes only those values and counts or names each one it could not write. Before any event, a chosen Replace whose target no longer holds its slot on the record (another writer moved, corrected or deleted it) is dropped and its value unticked (health-core replacesLost); uploadViewJson and uploadSavePlanJson draw the state the same way. recordJson: the record as text, \"\" for none; read only for hashed, answered and streamEnded, and while a Replace is chosen (\"\" drops no Replace), through deviceId (the app's own, as the screen doors take it). Steps are strictly serial: one call at a time, each given the state the previous one returned; otherwise an event is lost and its effects' answers are dropped as stale. A record a newer app wrote is refused as record-too-new, in readRecord's words. The full wire per event is entry.ts uploadStepJson's comment. US-13 AC31: fits (an optional trailing argument) true is an app that draws the FIT row; without it the door answers as it did before. With it, chose also takes document {screening, result} and saveStarted takes reviewedFits, the fileIds of the view's ready fits; without that list no FIT is saved. US-13 AC33: letters (a trailing optional argument, read only with fits) true is an app that also draws a letter's screening row; without it nothing here changes. With it saveStarted takes reviewedLetters, the fileIds of the view's ready letters; without that list no letter writes a screening answer.",
  },
  uploadViewJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['stateJson', text], ['recordJson', text], ['nowIso', text], ['cloudConnected', flag], ['deviceId', text]],
    optionalArgs: [['fits', maybeFlag], ['letters', maybeFlag]],
    result: UPLOAD_VIEW, // US-25 AC59: the generated readers type it; the door still answers its JSON text
    returns: "Shared upload (US-52 AC8c): the drawable view, health-core UploadView as JSON {progress, summary, sections, sure, documents, files, notices, save, stop, done, phase, refused, closeEnabled, doneLabel, editable, alreadySaved, reviewed (what this page would write, [{file, ref, lab}], for the app to send back on saveStarted)} plus engineError (this door's own engine-error words, for a later call that answers nothing), every string resolved and every count made; one uploadReview of the state against the record per call, so it counts what uploadSavePlanJson writes for the same inputs. cloudConnected: originals are stored and counted only with a cloud. deviceId: the app's own, as the screen doors take it. Costly for a large upload (entry.ts): at most one call per frame, coalesced, off the main thread. US-13 AC31: fits (an optional trailing argument) true is an app that draws the FIT row; without it the door answers as it did before. With it the view may carry fits, one row per lab report with a stool test: its printed words, day, tick, Result question and line, and ready when a Save would write it. US-13 AC33: letters (a trailing optional argument, read only with fits) true is an app that also draws a letter's screening row; without it nothing here changes. With it the view may carry letters, one row in the same shape per letter that offers a screening update or says why not.",
  },
  uploadSavePlanJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['stateJson', text], ['recordJson', text], ['nowIso', text], ['cloudConnected', flag], ['deviceId', text]],
    optionalArgs: [['fits', maybeFlag], ['letters', maybeFlag]],
    result: UPLOAD_SAVE_PLAN,
    returns: "Shared upload (US-52 AC8c): what one Save writes, health-core UploadSavePlan as JSON {labRows: [{fileId, rows}], documents: [{fileId, fields}], labArchives: [{fileId, sourceFileName, reportDate}], archiveOnly: [{fileId, fields}], counts: {values, documents, archived, originals}}, from the same review rule as uploadViewJson. Read only: the save itself goes through uploadSaveJson. US-13 AC31: fits (an optional trailing argument) true is an app that draws the FIT row; without it the door answers as it did before. With it a state holding those answers is read. US-13 AC33: letters (a trailing optional argument, read only with fits) true is an app that also draws a letter's screening row; without it nothing here changes. With it documents may carry screening and line.",
  },
  uploadUsageJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['stateJson', text]],
    result: UPLOAD_USAGE,
    returns: "Shared upload (US-12 AC10): the run's usage counts for upload_outcome, health-core uploadUsageCounts as JSON {known?, failedFinal?, firstReadSeconds?}, each a whole number capped at 1000; {} before a pick. Counts only, never a name, hash or value.",
  },
  uploadSaveJson: {
    kind: 'promise',
    envelope: true,
    optionalDoor: true,
    args: [['stateJson', text], ['recordJson', text], ['erase', text], ['nowIso', text], ['deviceId', text], ['originalsJson', text], ['readOriginal', callback]],
    optionalArgs: [['fits', maybeFlag], ['letters', maybeFlag]],
    result: UPLOAD_SAVE,
    returns: "Shared upload (US-52 AC8c, US-14 AC10): a Promise of one Save, health-core uploadSave: the pick's values (bulkAppendValues) and its document and lab archive rows (saveDocuments, labArchivePayload listing the rows the values wrote) in one step, for a state in its saving phase. erase as documentSave takes it: with a cloud open, the engine first writes each original the save plan stores, once, reading its bytes by calling readOriginal(fileId) only for the files originalsJson ({fileId: mimeType}) names as its own, as it writes it; anything but a non-empty ArrayBuffer within the per-file cap (UPLOAD_LIMITS fileBytes) is no original. Then every row is written on the session's record as it stands at that moment (the phone's copy and its pending marker first), so an edit that landed meanwhile is kept and a value whose (metric, day) it took is skipped; nothing new commits nothing. The Save is held to the session open when it is asked: none open then, or another one open by the time it runs (even at the same erase), refuses as not-open. '' for no cloud: onto recordJson, keeping no original. One Save at a time, in documentSave's queue. The Promise resolves the envelope and never rejects (US-25 AC51): its value JSON {ok: true, record (the record as text), erase? (with a cloud), outcome: {values (rows written), documents (the letters and documents the review listed to be saved that were saved, as the Save label counts them: never a lab report's archive row nor an original filed behind a held row), archived (originals filed behind a held row), unstored (originals the plan stores that did not land: unreadable, over the cap, or refused by the cloud; their rows keep the hash alone), skippedValues and skippedLabValues (each present only when above 0: values the reviewed page would write, carried by saveStarted, whose slot another writer took before the commit, a core value or another lab; the done view names them), refused (present only when the commit refused a value because the record changed meanwhile: each {label, reason} in the review's not-saved reasons or {line}, the web's refusal words; the done view names them)}}, the app's saved event's outcome as it is (the done view then warns when unstored is above 0), or its refusal as the failure, refused with reason invalid-state, invalid-record, record-too-new, invalid-originals, not-saving, not-ready (a selected value Save would refuse, or a report waiting for its day, in the view's words; nothing written), not-open, erased, phone-write or engine-error; the app sends each as a saveFailed, which Save can try again. A repeat on the record it saved writes nothing and answers zero counts. US-13 AC31: fits (an optional trailing argument) true is an app that draws the FIT row; without it the door answers as it did before. With it Save writes the method, day and result of each FIT in reviewedFits, for the record's own age and sex, and outcome.labScreenings counts them. US-13 AC33: letters (a trailing optional argument, read only with fits) true is an app that also draws a letter's screening row; without it nothing here changes. With it Save writes the screening answers of each letter in reviewedLetters, as the website does.",
  },
  phoneUnitSystem: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['locale', text], ['timeZone', text], ['measurement', text], ['regionMeasurement', text]],
    returns: "US-05 AC8: one bare word, never JSON (health-core phoneUnitSystem): \"conventional\" or \"si\", the units a new record starts in, for the phone's BCP 47 tag, IANA time zone, measurement system and its region's own one (CLDR's ms values: \"metric\", \"ussystem\", \"uksystem\"). The US system gives \"conventional\"; another system chosen over the region's gives \"si\"; else health-core detectUnitSystem, the web's first-visit rule. An app runs only an engine at least as new as its bundled one, so the door is there; without it (a broken engine) optionalCall answers nil, and the app takes newRecordJson's region answer.",
  },
  medicationRecordsRulesJson: {
    kind: 'sync', envelope: true, optionalDoor: true, args: [],
    returns: 'US-78 AC16. {version} for provider parsing. A changed version requires a full read.',
  },
  medicationListJson: {
    kind: 'sync', envelope: true, optionalDoor: true,
    args: [['recordJson', text], ['nowIso', text], ['deviceId', text]],
    returns: 'US-78 AC6. health-core medicationList {current, past, empty}, grouped provider lines for drawing.',
  },
  medicationReviewJson: {
    kind: 'sync', envelope: true, optionalDoor: true,
    args: [['recordJson', text], ['recordId', text], ['incomplete', flag], ['nowIso', text], ['deviceId', text]],
    returns: 'US-78 AC9. reviewSnapshot {recordId, epoch, offers}. recordId is phone or the open session number as text. An incomplete read blocks offers.',
  },
  medicationImportJson: {
    kind: 'promise', envelope: true, optionalDoor: true,
    args: [['recordsJson', text], ['recordJson', text], ['recordId', text], ['erase', text], ['nowIso', text], ['deviceId', text]],
    result: z.object({
      ok: flag, record: text, erase: z.optional(text),
      outcome: z.object({ medicines: z.int(), added: z.int(), withdrawn: z.int(), alreadyInRecord: z.int(), notRead: z.int() }).check(z.meta({ id: 'MedicationImportCounts' })),
    }).check(z.meta({ id: 'MedicationImportResult' })),
    returns: 'US-78 AC24. HealthRecord[] into the live session at recordId and erase, or recordJson for phone and empty erase. {ok, record, erase?, outcome} with counts only in outcome.',
  },
  medicationReviewSaveJson: {
    kind: 'promise', envelope: true, optionalDoor: true,
    args: [['draftJson', text], ['incomplete', flag], ['recordJson', text], ['recordId', text], ['erase', text], ['nowIso', text], ['deviceId', text]],
    result: z.object({
      ok: flag, record: text, erase: z.optional(text),
      problem: z.optional(z.object({
        code: z.enum(problemCodes).check(z.meta({ id: 'MedicationProblemCode' })), index: z.optional(z.int()),
      }).check(z.meta({ id: 'MedicationProblem' }))),
      outcome: z.object({ confirmed: z.int() }).check(z.meta({ id: 'MedicationReviewCounts' })),
    }).check(z.meta({ id: 'MedicationReviewResult' })),
    returns: 'US-78 AC24. Draft (snapshot plus choices) on the same target as medicationImportJson. {ok, record, erase?, outcome: {confirmed}, problem?} or refusal, record-changed for stale choices.',
  },
  libraryReadingJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['id', text]],
    result: LIBRARY_READING,
    returns: "US-77 AC34: how the library page id reads, health-core libraryReading, as JSON {sections: [{heading, pieces, figure?, figurePlace?, urgent?}], foldSources?} in reading order, or null for an id the library does not hold. Each piece is prose {runs} (a long paragraph as runs of whole sentences, each with its space, joining back to it exactly), list {lead?, ordered, items: [{label?, text, whole?}], layout?, labelColumn?, tiesFigure?} (steps, rows or bullets, with an optional lead. AC35 sends whole exactly and removes one separator space from labelled text. Earlier answers keep that space in text), or a paragraph, view or note block as libraryPageJson gives it. figure names the section's drawing (waistMeasuring, waistHeight, bloodPressureCuff, apobParticles), figurePlace leads or after its words; in a section with a figure each list's tiesFigure (US-77 AC43) says whether its steps go with the play, one segment each (an engine before it leaves it out and the app marks no step); urgent marks a section to act on at once. Presentation only: the words are the page's, whole and in order. An engine before it has no such door: optionalCall answers nil, and the app draws the page's plain blocks.",
  },
  libraryFigureJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['id', text]],
    result: LIBRARY_FIGURE,
    returns: "US-77 AC37: a library drawing as data, health-core's shared scene for the figure id (libraryReadingJson's figure), as JSON {scene, palette, contrastWeight, minimumStroke, miterLimit?, figureLabel?, replayLabel?, pauseLabel?}, or null for a figure with no shared scene. scene is the internal figure format, version 1 (health-core library/figures/scene.ts), checked before it is sent; palette maps each colour name the scene uses to its light, dark, strongLight and strongDark hex; line widths are multiplied by contrastWeight under Increase Contrast and never drawn under minimumStroke points. miterLimit (optional, US-77 AC43) is the miter limit for a stroke without round set; an engine before it leaves it out and the app uses the system default (US-25 AC74). pauseLabel is the optional pause hint. figureLabel and replayLabel (optional, AC43) are the drawing's and Replay's accessible names; an engine before them leaves them out and the app hides the element from accessibility, with no words of its own. An engine before it has no such door: optionalCall answers nil, and the app draws no drawing for that figure; every word of the page stays.",
  },
  guideLinkFor: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['place', text], ['key', text]],
    result: z.nullable(libraryLink),
    returns: "US-77 AC44: the guide linked at a place, health-core guideLink, as JSON {id, title, label} or null when the place links none. place is value (key: the metric key a value's page shows), question (key: the question card id) or record (key: export, beside the record's export). The label is the words to draw. An engine before it has no such door: optionalCall answers nil, and the app draws no link there.",
  },
  labResultsRulesJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [],
    returns: "Lead M1 (US-72): the lab results rules version, health-core HEALTH_RECORDS_RULES_VERSION, as JSON {version} (a whole number, 4 when added). The app keeps the version its lab results anchor was kept under; a different one clears the anchor, so every result is read again. An engine before it has no such door: optionalCall answers nil, and the app moves nothing: the anchor and the stored version are kept.",
  },
  typedEntryJson: {
    kind: 'sync', envelope: true, optionalDoor: true, args: [['ask', text]], result: TYPED_ENTRY,
    returns: 'US-83 AC5. TYPED_ENTRY_ASK JSON to {message, canSave, editJson}. Pass editJson to phoneEdit with the same epoch, units, lpaUnit and serialized choices. For a lab correction include labUnit. For labAddName a blank labUnit answers canSave false. For pressure replacement include pairIds, and original when correcting. Text the box must not hold (a space, a sign, too many digits) answers canSave false with no message, so the box puts the old text back.',
  },
  onboardingAnswerJson: {
    kind: 'sync', envelope: true, optionalDoor: true, args: [['ask', text]], result: ONBOARDING_ANSWER,
    returns: 'US-83 AC5. ONBOARDING_ANSWER_ASK JSON to {message, canContinue, editJson}. A repeat continues without an edit. As for typedEntryJson, keep the frozen units and epoch through phoneEdit.',
  },
  onboardingPlanJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['ask', text]],
    result: ONBOARDING_PLAN,
    returns: "US-54 AC14: the iPhone's onboarding plan, health-core onboardingSteps' phone.plan, as JSON {supplied, first, steps: [{step, next, previous}]}: the questions Apple Health supplied that still count (held by the record; a weight only when its day is on or after the same day a Gregorian year before today, US-54 AC9), the first page, and each page's next and previous (null for none), every page in order (health, sex, birth, height, weight, review). ask is JSON {profile: {sex, birth, height} (each held or not), hasWeight, weightDay (the newest weight's day or null), today (the phone's local Gregorian day, YYYY-MM-DD), healthAsked, onlyMissing, fromHealth (the questions Apple Health filled in)}, strict: an ask that does not read is refused as engine-error. An engine before it has no such door: optionalCall answers nil, and the app asks every page in order from Apple Health with nothing supplied, nothing skipped and no summary, never its own copy of the rule. US-83 AC5: healthPage false skips Health and adds needsFlow. profile.birth can be {year, month, today} with nullable month and today an ISO instant.",
  },
  supplementDoseSaveJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['ask', text]],
    result: SUPPLEMENT_DOSE_SAVE,
    returns: "US-06 AC35: what the iPhone's supplement sheet sends on Save, health-core supplementDoseSave, as JSON {dose} (a number, or null for no dose): the stored dose as stored when the box still shows the text it was filled with, else the typed dose read. A typed dose the rule does not allow is refused (reason invalid-value) with health-core's words, SUPPLEMENT_DOSE_REFUSED. ask is JSON {text (the box as typed), stored (the stored dose or null), shown (the text the box was filled with), optional unit and previousUnit (empty for none, US-06 AC1b, a new or changed number requires a unit)}, strict: an ask that does not read is refused as engine-error. An engine before it has no such door: optionalCall answers nil, and the sheet saves nothing and shows the generic engine failure, never its own copy of the rule.",
  },
  supplementSearchJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['ask', text]],
    result: SUPPLEMENT_SEARCH,
    returns: "US-06 AC36: the iPhone's add-a-supplement search, health-core supplementSearchOptions, as JSON {state, options}: state is empty, listed (the typed name is a choice's), recorded (a supplement taken now, so no add) or new; options are the rows in the order drawn, each choice whose name holds the typed name ({kind: \"choice\", key, name}, every choice while nothing is typed), then the typed name last when state is new ({kind: \"custom\", key: null, name}, the name an add saves). ask is JSON {search (the box as typed), choices ([{key, name}], the choices offered), taken (takenNames), optional own (US-83 AC5, a suggested row's own name: the answer then holds named, the name its \"Which one?\" box saves, own when the box is empty)}, strict: an ask that does not read is refused as engine-error. An engine before it has no such door: optionalCall answers nil, and the sheet lists nothing, never its own copy of the rule.",
  },
  medicineSheetSaveJson: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['ask', text]],
    result: MEDICINE_SHEET_SAVE,
    returns: "US-79 AC29a: what the iPhone's medicine sheet does on Save, health-core medicineSheetSave, as JSON {kind, answer?}: wait (no answer to save yet), close (the answer is the one the sheet opened with, so nothing is written) or write (answer {key, status, drug, dose} goes to the medicine edit). ask is JSON {row (the medicine row as the screen sent it when the sheet opened), held {status, drug?, dose? ({kind: listed or held, mg}, {kind: typed, text} or {kind: notSure})}}, strict: an ask that does not read is refused as engine-error. An engine before it has no such door: optionalCall answers nil, and the sheet saves nothing and shows the generic engine failure, never its own copy of the rule.",
  },
  inboxStart: {
    kind: 'sync',
    envelope: true,
    optionalDoor: true,
    args: [['port', callback]],
    returns: "US-82 AC13: ''. Gives the engine the Inbox port, called before a cloud opens. It takes (request, bytes, done): request is JSON with a kind; bytes, when there are any, is an ArrayBuffer. It answers at once with JSON text, {} unless said here, or anything else when it failed. account: {account}, the connected Dropbox account's id or null. folders: {folders: boolean}, whether the app allows a listing of folders inside Inbox; an app before this answers with an error, which means no. agreed: {agreed: boolean}, the existing Upload labs permission. load: {text}, the list on file or null. save {text}; remove; both must have landed. hash (bytes): {hash}, their SHA-256 in lowercase hex. read {id, name, timeoutMs} (bytes, done): sends one file to be read as an Inbox read; done takes the end once, as JSON {line, pages: {count, truncated}}, line the last NDJSON line or null; {status, body, contentType, local}, as uploadStepJson's sendFailed takes them; or {failure: unreadable}. cancelRead {id}: stop that read; its done is ignored from then on. original {id, name, mimeType} (bytes): hold a review's file for uploadSaveJson, by id. forget: close the Inbox review and drop its files. view {answer}: inboxRunJson's answer without a review, whenever it changes. With no port the engine keeps no Inbox. An engine before this has no such door: the app shows no Inbox.",
  },
  inboxRunJson: {
    kind: 'promise',
    envelope: true,
    optionalDoor: true,
    args: [['request', text]],
    result: INBOX_ANSWER,
    returns: "US-82 AC13: one Inbox step, by health-core InboxController, answered when it ends. request is JSON {kind}: auto (the check on opening and returning; nothing while the Inbox is off or a review is open), open (also switch back on), enable (Agree), show or acknowledge (a line's command), off, or reviewed {state, answer: closed | declined}, how a review ended, state its last upload state; a saved one counts as saved whatever the answer. Answers {view, busy, review}. view is null when no Dropbox record is open, else what to draw, every word included: settings {label, checked (boolean)}, message, ask (show the permission dialog), consent, picker (text or null), line {text, label, command}. review, once, is a review to show: state for the upload doors, decline the word on its second button. A step other than reviewed, enable or off is dropped while another runs. A request it cannot read fails (engine-error). An engine before it has no such door.",
  },
  cloudStepJson: {
    kind: 'sync', envelope: true, optionalDoor: true, args: [['ask', text]], result: CLOUD_STEP,
    returns: "US-83 AC6: one step of health-core cloud-connection or cloud-leave, for an app that keeps no copy of the rules. The ask is CLOUD_STEP_ASK (contract-cloud-step.ts): connection and leave take the last answer's state (none for the first) and an event, status and press read a state, heldBack and afterClose decide a Disconnect. The app keeps the state as text, runs the effects in order and never reads the state.",
  },
  phoneWordsJson: {
    kind: 'sync', envelope: true, optionalDoor: true, args: [], result: PHONE_WORDS_ANSWER,
    returns: "US-25: ordinary phone labels without a record. Keep packaged wording for a missing door, group or label, blank text or changed placeholders.",
  },
  placeName: {
    kind: 'sync', envelope: true, optionalDoor: true, args: [['name', z.enum(PLACE_NAMES)]],
    returns: "US-83 AC6: ''. Called once after loading: what the engine's own sentences call the device, 'iPhone' (what they say without this call) or 'phone'.",
  },
} satisfies Record<string, Door>;
