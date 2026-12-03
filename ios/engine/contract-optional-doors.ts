// The optional doors (contract.ts, bridge-optional.json optionalDoors): exported by entry.ts but left
// out of the hashed file, so adding one keeps the bridge id. DOORS spreads them in at this place.
import type { Door } from './contract';
import { callback, flag, text } from './contract-wire';

export const OPTIONAL_DOORS = {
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
  phoneUnitSystem: {
    kind: 'sync',
    optionalDoor: true,
    args: [['locale', text], ['timeZone', text], ['measurement', text], ['regionMeasurement', text]],
    returns: "US-05 AC8: one bare word, never JSON (health-core phoneUnitSystem): \"conventional\" or \"si\", the units a new record starts in, for the phone's BCP 47 tag, IANA time zone, measurement system and its region's own one (CLDR's ms values: \"metric\", \"ussystem\", \"uksystem\"). The US system gives \"conventional\"; another system chosen over the region's gives \"si\"; else health-core detectUnitSystem, the web's first-visit rule. An app runs only an engine at least as new as its bundled one, so the door is there; without it (a broken engine) optionalCall answers nil, and the app takes newRecordJson's region answer.",
  },
} satisfies Record<string, Door>;
