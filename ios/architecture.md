# iPhone app: architecture and decisions

Status: **feature complete in the simulator, waiting on Brad's accounts** (2026-10-21,
overnight). Built and on main: My data with medications, screenings, supplements and
history (US-25 AC5-AC9); the plan (AC1, AC2, AC6); welcome, rating prompt, icon (AC10);
Dropbox and Google Drive sync on the shared sync engine (AC11);
reminders (AC12); Apple Health (AC13-AC15); erase and export (AC16); chat and lab upload
behind App Attest (US-52, server routes off until deployed with a team id); over-the-air
engine updates, signed (D3, AC18, 2026-10-22). What Brad must do before TestFlight:
[launch-checklist.md](launch-checklist.md). This file records what we decided for the
iPhone app and why. It is the entry point for anyone, human or agent, working in
`ios/`.

**Keep it current (HARD).** Any change to an architectural decision below updates this file
in the same commit: the decision, the date, who made it and why. A decision reversed stays
here, struck through, with the reason it fell. The story behind the app is US-25 in
[docs/user-stories.md](../docs/user-stories.md); the web's system map is
[docs/architecture-v2.md](../docs/architecture-v2.md).

The repo is open source under the MIT license, and so is this app.

## What the app is

The Health Roadmap tool on the iPhone, built native for speed. It is the constitution's
"architectural destination" (US-25): reminders with no server, Apple Health instead of
typing, storage that a browser cannot wipe. It reads and writes the same
`health-roadmap.json` the website, the CLI and the hosted MCP use, so a user can move
between phone and web on one record.

## Decisions

### D1 · Native SwiftUI for everything the user touches (Brad, 2026-10-21)

Every screen, gesture, Apple Health call, notification, Keychain item, file write and
network call is Swift. No web view and no web UI. Brad's requirement: native, fast.

### D2 · One clinical and merge engine: health-core, run in JavaScriptCore (Brad, 2026-10-21)

The pure computation (plan, suggestions, evidence, units, validation, lab catalogue, merge,
migrate, schema) stays the TypeScript in `packages/health-core`. The app bundles it and
runs it in-process in Apple's JavaScriptCore. No WebView.

Why not a Swift rewrite:
- **The phone and the website write the same file.** Two merge implementations that differ
  in one tie-break lose rows silently between devices, the bug class US-10 spent months
  closing.
- **Advice must match.** A threshold fixed in TypeScript and missed in Swift would give a
  phone user different advice from the web. The three-file clinical sync rule would become
  four files.
- **Clinical fixes can ship over the air** (D3). Compiled Swift cannot.

**The VO2 max fitness bands stay in the engine too (US-56 AC8, Brad 2026-10-26).** The table is
health-core's `vo2max-bands.ts` (FRIEND 2022 percentiles), recorded in `health_roadmap_algorithm.md`
with its reference in `evidence.ts` and `roadmap_text.html`. The engine serves the person's row on
My health (`vo2Bands`, from the profile's sex and `calculateAge`), as it serves the guides. Since
US-56 AC16 (lead M9) the row carries the bands themselves (`bands`: each band's name, lower bound and
next bound, empty ones left out) and the note under the legend (`note`), from health-core's
`vo2MaxBandsFor`; Swift only places a value in the bands the engine sends and draws the engine's
labels and note (`AppleHealthMetrics/Vo2MaxBands.swift`). No VO2 max enters
the engine (US-56 AC1), and a fix ships over the air. An older engine sends none, and the app
shows no bands. **The row's meaning is in the bridge contract (2026-10-27, adversary R1, Codex
R1):** from 60 its `p20`, the Low line, is Apple's Low Cardio Fitness alert line and can exceed
`p50` (men 80 to 89), which an app built before it cannot draw. `screenJson`'s returns in
`bridge-contract.json` name the row and that meaning, so the bridge id moved to
`2d467ff50c66c42d` (D3) and an older app refuses any engine that serves it; `bridge.test.ts`
fails if the contract stops naming it.

**The engine without sex moves the bridge (2026-11-01, US-07 AC8, Codex R1 on PR 402).** The
engine's chat context gained a key, `labEgfrOutdated`: true when a creatinine newer than the
lab eGFR exists but cannot be used yet (no sex or no birth year), so the server's chat plan
withholds potassium advice as the engine's own plan does. The app forwards only the keys in
`ChatClient.contextKeys`. A binary built before the key would take the new engine over the air
and strip it, and its chat would give the advice the plan withheld. So `chatContextJson`'s
returns in `bridge-contract.json` name the key and the rule (an app whose allow-list lacks a
key the engine produces must not run it), the bridge id moved from `d0ffd9e53f8499b3` to
`dc156e7c19dc8573`, and `EngineRelease.bridge` and the allow-list moved with it. Older binaries
keep their bridge's engines and never read the new one's releases; the change needs an App
Store build. `ios/engine/chat-context-keys.test.ts` holds the previous binary's bridge and
allow-list, and fails if the engine produces a key that list lacks while the bridge id is
unchanged.
**Bridge moved again, 2026-11-01 (Brad: "We don't have any downloads yet, and we're still in
beta, so it's fine").** Main had kept `2d467ff50c66c42d` so US-61's engine (its optional
`isUS` and `usProducts`) could reach builds 3 and 4 over the air; merged with the change
above, the contract hashes to `8dee92d80c028ed3`, which `EngineRelease.bridge` and
`bridge.test.ts` now carry. Builds 3 and 4 stop receiving over-the-air engines: the US-61
engine and this one reach them only through the next App Store build.
**Bridge moved, 2026-11-02 (US-67, the chat's edits).** The new `chatEditsJson` door is one
an older app cannot serve. Merged with US-12 AC20's move below, the contract hashes to
`8ced272282162ff2`; `EngineRelease.bridge` and `bridge.test.ts` carry it. The chat's writes are new `Edit` kinds (`chatEdits`, `chatUndo`)
inside the existing `applyEditJson` and `cloudEdit`, so they need no door of their own.

**Bridge moved again, 2026-11-02 (US-12 AC20, D15).** `chatContextJson` now sends `limits`
(a lab result printed as a limit) and `ChatClient.contextKeys` takes it, so the contract
hashes to `49b2af86805825f0`. Build 5 (`8dee92d80c028ed3`) stops receiving over-the-air
engines from this release on. Had it kept them, its allow-list would drop `limits`; the
engine no longer sends a limit field's representative, so it would lose that value rather
than misreport it.

**Bridge moved a third time, 2026-11-02 (US-72, D10).** The contract now names the `healthRecords` edit, so
it hashes to `f4ba71cf3e7425f9`. A new app never runs an older over-the-air engine that lacks
the edit; earlier builds keep their own bridge and get the edit only through the App Store.

**Bridge moved, 2026-11-03 (merge of US-67 and US-72).** Main's `chatEditsJson` door
(`8ced272282162ff2`) and this branch's `healthRecords` edit (`f4ba71cf3e7425f9`) meet in
one contract, which hashes to `40fc97db4ca12547` with the story numbered US-72 in its text;
`EngineRelease.bridge` and `bridge.test.ts` carry it. The earlier ids `9bf2188d4f963385` and
`ad98aa80d4353126` never shipped.

**Bridge moved, 2026-12-04 (US-52 AC20; Brad: "do it. delete the stale code. I don't care about cutting the current build off from the over-the-air updates").** The first lab import's three doors, `labReviewJson`, `labSaveSummaryJson` and `cloudLabImport`, left the contract with their code, so it hashes to `0c254b5629ad7d96`; `EngineRelease.bridge` (generated), `bridge.test.ts`, `contract.test.ts` and `cloud-erase-held.test.ts` carry it. Every build cut before it, build 16 (in App Review that day) included, keeps `40fc97db4ca12547`: it runs its bundled engine, or the last release it took from `ios/engine-release/bridge-40fc97db4ca12547/`, and gets no later engine release; it needs the next app build. That folder stays on `main` for them. The first release on the new bridge has no earlier manifest in `bridge-0c254b5629ad7d96/`, so `release-build.mjs` starts its `minAppBuild` at the floor in `ios/engine-floor.json` (11) instead of 1, and the automatic CI release cuts it unattended (`release-engine.test.ts`); later releases carry that value over.

**Bridge moved again, 2026-12-04 (US-25 AC49, untangle lead I-10 step 2; owner ruled 2026-12-03).** The app loads `ios/engine/bundle.ts`, which answers each door the contract marks `envelope` (the reads and the two edit doors) with `{ok: true, value}` or AC37's failure, never a throw; `HealthEngine.call` reads it. The hashed `bridge-contract.json` now holds each contract door's wire (kind, envelope, argument types, typed answer) and the required fields of the types those answers and the failure name. A new reason in an open list keeps the id, and so does a new optional answer field whose type is a primitive or a type already hashed (Swift reads an unknown reason as `unknown` and a missing optional field as nil); an optional field of a new named type moves it, since every type an answer reaches is hashed. Optional fields are listed in `bridge-optional.json` `optionalFields`, a union's with its case, frozen append-only field by field by `bridge.test.ts`. A required field added or retyped moves the id. Not hashed, held by tests instead: the Edit union the app sends, untyped (opaque text) answers, and the optional doors' envelope flag and answers. It hashes to `240ba281cc07e5e8`. No shipped build was on `0c254b5629ad7d96`.

**Hard condition (orchestrator, 2026-12-04): no app build is cut between this step and the last envelope step (I-10 steps 3 to 5).** Lifted from the merge of step 5b, the last (US-25 AC53, bridge `3b90ccc3e0a1b1ec`). The last envelope step moves the bridge id (orchestrator, 2026-12-05), so a build cut in between would sit on an id no later engine release serves. That step also carries a test that no door, sync or Promise, contract or optional, is left outside the envelope but `settledJson`, whose text already is one. A step before it that changes only optional doors keeps the id (step 3). Until a build ships on the final id, the folder of the id before it under `ios/engine-release/` has no reader; it stays for now. The upload, settle and cloud Promise doors moved in steps 3 to 5b; this section's full rewrite, now due, is not done yet.

**Step 3, 2026-12-05 (US-25 AC50): the shared upload's sync doors.** `uploadStartJson`, `uploadStepJson`, `uploadViewJson`, `uploadSavePlanJson` and `uploadUsageJson` answer the envelope: each refusal they gave as `{ok: false, reason, message}` text is `refused` with the same reason and words (`upload-doors.ts` throws a `Refusal`, an unexpected throw inside a door still `engine-error`). Swift's one reader, `UploadDoors.answer`, takes the refusal from `EngineError.refused`; the check that read any answer starting `{"ok":false` as a refusal is deleted. The bridge id stays `240ba281cc07e5e8`: the five are optional doors, whose envelope flag is outside the hash, and under the hard condition above no shipped build reads their old shape. An engine release on this id is already published (202612041218, built before this step) and speaks the old shape. What keeps it off a build made after this step is anti-rollback: a build's bundled engine version is its HEAD commit's UTC time (`build-engine.mjs` `commitVersion`), and the app takes only a release newer than that. So never build from a commit older than that release, and never set `ENGINE_VERSION` by hand. Picked as step 3 because they are one Swift reader's worth; the upload's Promise doors (`uploadSaveJson`, `documentSave`) need a Promise envelope and follow in a later step.

**Step 4, 2026-12-05 (US-25 AC51): the Promise envelope, and the upload's Promise doors and the settle doors on it. Bridge moved to `a0af84faa6a920eb`.** A Promise door marked `envelope` resolves `{ok: true, value}` or the failure and never rejects: `bundle.ts` `answeringPromise` turns a throw or a rejection into `failureOf`'s answer, so a door raises a refusal as a `Refusal` and resolves only its value's text. Swift reads the resolved answer in `HealthEngine.settle` through `answered`, the reader `call` uses, so a Promise door's refusal is `EngineError.refused` with its reason and a fault `callFailed`, and no rejection is classified by name for these doors. A settle door answers in two halves: the call `{ok: true, value: ''}` or its failure at once, and `settledJson`'s text the work's envelope, its value JSON; `settled` throws `EngineError(failure)`, its `refused` flag gone. `uploadSaveJson` and `documentSave` (the upload's), and `chatListJson`, `chatMessagesJson`, `chatRecordExchangeJson`, `chatDeleteJson` and `erasePhoneJson` (the settle doors) carry the flag. For a Save nothing else changes: `uploadSave` turns a refused Save into the not-saved answer its `{ok: false}` text gave, in the same words, and a failed one still throws; the Save's catch-all stays refused `engine-error` (lead I-10b). `documentSave`'s and the settle doors' flag is hashed, so the id moved; under the hard condition above no build is cut on it. Left for step 5: the cloud's Promise doors (`cloudOpen`, `cloudRefresh`, `cloudFlush`, `cloudClose`, `cloudErase`, `documentOriginal`, `cloudEraseHeld`), which still reject with failure JSON in a plain `Error`, and `EngineError.refusal`'s name check in `settle`'s rejection handler, which only they now reach (none of them rejects with a `Refusal` today). `door-envelope.test.ts` lists exactly those seven and `settledJson` as the doors outside the envelope. `settledJson` is read once (the slot empties), so a settle door that throws before its work starts never hands back the earlier door's answer; Swift reads each answer right after its call. Before step 5 moves the cloud's plain-string doors (`cloudRefresh`, `cloudFlush`, `cloudClose`), the Promise reader must be as strict as the sync one: today `settle(_ value:)` turns an undefined value into "" and `stamped` turns a non-string into its `toString` ("[object Object]"), where `call` throws "the engine returned no text", so an empty or missing value could read as a real answer such as "same". Step 5 makes them throw the same way.

**Step 5a, 2026-12-05 (US-25 AC52): the cloud's Promise doors. Bridge moved to `a72f97e54019285a`.** `cloudOpen`, `cloudRefresh`, `cloudFlush`, `cloudClose`, `documentOriginal` and `cloudEraseHeld` resolve the envelope and never reject. A cloud the door cannot read is the failure's `cloud` case with the reason the cloud's failure gives (`sign-in`, `too-new`, `storage-full`, `unreachable`; `documentOriginal` adds `not-open` and `no-original`): the door throws a `CloudFailure` (`cloud-adapters.ts` `cloudFailure`, the same kind and words the rejection's `{kind, detail}` JSON carried) and `failureOf` answers it. A superseded open and a call of the wrong type are `failed` `engine-error`; no cloud door answers `refused`. Swift reads `EngineError.cloud(reason)`: `SyncProblem.init(_ error:)` maps the reason to its kind, an unknown one to unreachable, and `RecordStore.failure` reads `not-open` and `no-original`; both JSON parses of a fault's message are deleted, and so is `EngineError.refusal`, the rejection handler's name check. What the person sees and every outcome the engine can produce are unchanged: each kind still reaches the same words, a flush the cloud refused still answers `failed` (never done), nothing is retried, and a held erase still holds. One difference in theory only: a Sync now whose flush resolved a value that is not text used to read it as "" and end waiting; it now throws and ends failed, unreachable. The engine cannot produce such a value. The 'failed' news (`notify`) still carries `{kind, detail}`, read by `SyncProblem.init(json:)`; since US-10 AC23 it may also carry the optional `eraseHeldWords`, which the Sync screen says in place of the kind's sentence. The Promise reader is now as strict as `call`'s: `settle(_ value:)`, `stamped` and the generated optional reader throw "the engine returned no text" on an undefined or non-string value, so an empty answer never reads as "same", "none" or a word. `documentOriginal`'s value is the original's bytes, an ArrayBuffer, read as bytes: the one envelope value that is not text (contract.ts `envelope`). **`cloudErase` is the one door left outside** (`door-envelope.test.ts` lists exactly it and `settledJson`, whose text already is the settle doors' envelope): a test fixture under the `DataEraser*` rule, which only the owner can lift, reads its resolved text as JSON. It still rejects with a plain `Error` only, which Swift reads as `callFailed` with its message. When it moves (lead I-10 step 5b), the bridge id moves again, so the hard condition above holds until then: no app build is cut on `a72f97e54019285a`.

**Step 5b, 2026-12-07 (US-25 AC53): `cloudErase`, the last door. Bridge moved to `3b90ccc3e0a1b1ec`, the last move of lead I-10.** `cloudErase` resolves the envelope and never rejects: its value is the erase's answer text, unchanged (`success`, `error`, `erased`, the chat fields, `view`), so every outcome of an erase (done, not sent and held, nothing erased because the cloud could not be read, the phone's chat write refused inside the chat step) is still an `ok` answer, as it was a resolved text. Only a fault (a call of the wrong type, an unexpected throw) is a failure, `failed`, which Swift reads as `callFailed`, as it read the rejection before; nothing in the erase throws a `CloudFailure`, so it never answers `cloud`. DataEraser shows "Something went wrong inside the app." for either, CloudSync's catch sends `SyncProblem` unreachable for either, and nothing is retried. `HealthEngine.cloudErase` already read its answer through `answered`; the only other change is the owner's one-line test edit (7 Dec) to `DataEraserTests`' reply-rewriting fixture, which now unwraps and rewraps the value. `door-envelope.test.ts` now lists `settledJson` alone outside the envelope, and checks that every function the app's `HealthEngine` holds is a contract door, sync, Promise or settle, contract or optional. `settle`'s rejection handler stays, a fault (`callFailed` with the rejection's message): no door rejects any more, but one that did must never leave Swift waiting. **The hard condition is lifted from this merge on:** an app build may be cut on `3b90ccc3e0a1b1ec`. Not part of the envelope: the 'failed' news (`notify`) still carries `{kind, detail}`, read by `SyncProblem.init(json:)` (a follow-up note on lead I-10).

Speed, measured 2026-10-21 (Node 22, esbuild bundle, an Intel iMac, the sample record
padded to 526 rows; `--jitless` stands in for an app's JavaScriptCore, which runs without a
JIT): build the plan 1.3 ms with JIT, 1.6 ms without; merge two copies 3.2 ms vs 4.6 ms.
Bundle 368 KB with merge included (the app's bundle, plan and layout only, is 335 KB). A frame is 16 ms, so the cost is invisible. Re-measure on a real iPhone in
the spike; the limit is 100 ms for plan plus merge, 300 ms for a cold engine load.

**Measured on an iPhone 15 Pro Max, 2026-10-22** (`HealthRoadmapTests/EngineSpeedTests`,
opt-in; daily weight and blood pressure plus quarterly labs). Cold load 25 ms. One year
(1,100 rows): each call 9 to 31 ms (merge the most). Three years (3,300 rows): 22 to 74
ms. Ten years (11,000 rows): 77 to 130 ms, merge 330 ms. Every call is linear in the
record's size, and each parses the whole record again. The first run found My data's
blood pressure history quadratic, 17 s at ten years; fixed (one pass, same output). A year
of daily readings already costs a frame or more per call on the main thread. Brad wants
engine work off the main thread (2026-10-22); stages 1 and 2 are built (below).

**A cold launch on an iPhone 15 Pro Max, 2026-10-26** (Release, Brad's 103 KB record, a cloud
connected; five true cold launches, the app killed and no process left before each, each with a new
pid and process start; temporary marks, removed). In ms from process start: app init 55 to 95;
launch view on screen 80 to 111; the JSContext made in 2 ms, the 759 KB bundle evaluated in 27 to 34
ms and the record drawn (`screenJson`) in 12 to 14 ms, all on the engine's queue; the parts handed to
the UI at 149 to 182; **My data on screen at 184 to 226**; then the first render holds the main
thread 105 to 121 ms, the only stall over 50 ms. Clarity's start takes about 1 ms and the update
check, not due, 3 ms, both after the first frame. The cloud record opens 1.4 to 2.2 s after start and
My data redraws once more. No downloaded engine was staged, so no self-test ran. The engine is
not what a person waits for; what showed was the launch view's logo, about 100 ms between the system
launch screen and My data, now a plain background (below, Launch). The simulator is no guide to
launch time: there, pre-main alone is 1.4 to 3 s (docs/reference.md gotcha).

**The parsed-record slot (2026-10-22, stage 1 of moving engine work off the main thread).** Every engine call took the record as text and parsed and migrated it; migration is most of a call's time (Node, ten years of rows: parse about 3 ms, migrate about 18 ms). `readRecord` (ios/engine/my-data.ts) now keeps one slot: the last text read, its device id and its parsed record, served again only for the identical text and device id. Metadata recovery uses a valid companion clock, or the latest valid stored row clock (epoch if none), never `now`; the slot no longer duplicates a metadata-shape predicate from migration. Only reads are kept, never a door's own output: a written record need not equal what its text reads back as, since migration clamps counters (Codex R1). The rule this binds every door, and every health-core function a door reaches, to: **a record from `readRecord` is read-only.** A function that writes in place gets a copy first (the phone document save copies before `saveDocuments`' commit). Under the tests the kept record is deep-frozen, so every engine test checks the rule on every branch it runs; never in the app. No bridge change.

**The engine off the main thread (2026-10-22, stage 2; US-25 AC21).** Brad: "we want the main/UI thread to only be for UI elements."
- `HealthEngine` is an actor whose executor is its own serial queue (`DispatchSerialQueue`, user-initiated). The JSContext is made on that queue and touched only there; DEBUG checks it in `callValue` and `settle`. Timers, URLSession answers and token answers land on that queue. Tokens come from the main actor and hop back with `queue.async`. The phone's file and the pending marker are plain files (`PhoneFiles`) read and written there. A phone edit made while a cloud is connected but not open sets the marker in the same engine step that writes it, before the write, so an app killed between the two never leaves an unmarked edit. Swift's set (`PhoneFiles.setPending`) throws when the marker file cannot be written, and the edit is refused with nothing written (US-09 AC87); the engine's `pending` native keeps its integer answer (a refused write puts back the generation it found, so a session holding it can still clear it), decided when its turn comes (an edit asked for before a first connect and landing after it is marked too).
- **The invariant: the engine's queue never waits on the main thread.** News goes to main with `DispatchQueue.main.async`, in order, never waited for. Nothing in the natives uses `main.sync` or `assumeIsolated` (EngineThreadTests greps for both). A cloud erase writes the chat tombstones on the engine queue, with a lock-guarded erase counter.
- **One ordered pipeline, and every record-level decision is a step in it.** Every record change in `RecordStore` (apply, applyNow, saveUpload, showCloud, showPhone, switchUnits, the cloud erase's record) runs after the one before it (`chain`), so two quick edits land in order. On the phone, one engine call does the edit, My health and the atomic write; main then publishes the record, My health and the unit choices together (Codex R1). Three decisions are steps too:
  - **The cloud handover** (`handOver`): after an open resolves, one step decides whether to show it. Every edit asked for before that step has landed on the phone's file and been counted; if any came in, the app opens again, and that reopen merges the phone's file in whatever its marker says (`cloudOpen`'s `mergePhone`). An edit asked for after the step lands after the cloud record is shown. A record or a failure the opening session sends meanwhile is held and shown with it, not dropped, and the status is set in the same turn the session is shown: news after that turn is never overwritten by the open finishing.
  - **The phone erase** (`erasePhone`): the record is read, erased by the engine, the chat tombstones kept and the erase written, in one step, so an import accepted meanwhile lands after the erase, never under it. It is marked and counted like any phone edit, so a first connect that lifted the pre-erase file opens again and merges the erase in, whose higher eraseEpoch wins (US-09 AC23).
  - **The master units switch** holds entry while it lands, as a per-test switch does (`unitSwitches`).
- **Which record is shown is one value (2026-11-12, US-25 AC11, leads S10, S23, H28).** `RecordStore.source` is a `Source` union: `phone(link:)`, `leaving(from:)` (showPhone's read of the phone's file), or `cloud(Cloud)`, where a `Cloud` carries its erase, its engine session, the link and the account it was drawn under (`drawnAccount`, set when a session's first record is drawn, kept by a re-read, an edit or an erase in the same session, and never moved by a link; engine sessions only rise, so the session alone tells a re-read from a new open: Apple Health's source is that account only while the link still names it, else nil, so a switch that links a new account over the old record adopts nothing; review R1), and a `Link` is CloudSync's account and pending marker (compared by identity). It changes only through the pure `Source.transition` (RecordStore+Source.swift: 3 states by 7 events, no default arm, `RecordSourceTests`), landed by one private door, `land`, which sets the record, the drawing and the problem in the same synchronous step and assigns `source` only on change. `cloudErase`, `screen`, `mark` and `recordSource` derive from it; `recordJSON` and `problem` are `private(set)`. Why: the fields it replaced (`cloudErase`, `cloudSession`, `cloudName`, `cloudAccount`, `marksPending`) were hand-pushed copies that could disagree. In `leaving` the screen still draws and reports the cloud, so an edit asked during the read is checked against the cloud and refused in its turn with the usual words, never written to the phone's file; Apple Health's gate reads no source then. `applyNow(_:on:)` also refuses a mark taken on the other side (cloud or phone); `Mark.holds` is unchanged, so the chat still reads connecting or disconnecting as no erase (US-67). Cells no caller reaches today are `drop`: nothing moves. Known gap (lead S27): a failed phone read keeps the previous record text.
- **Every write asks one rule (2026-12-20, US-25 AC80).** `RecordStore.admission(kind, pinHolds:)` (RecordStore+Readable.swift) answers `allowed`, `recordChanged` or `unreadable(problem)` from the derived `Hold`, the problem and the writer's own pin, before the engine is asked. The four writers ask it in their turn: `applyInTurn` (sheets, Apple Health, chat, units), `saveUploadInTurn` (a lab report or document, kind `upload`), `saveMedicationInTurn` and `moveInTurn`. An edit needs a drawn record; an upload is also taken by a record held undrawn (AC16f). Each writer keeps its own pin (a `Screen`, or the medication target's `Mark`), its words and its post-await checks. Why: each writer held its own copy of the check. A new `Hold` case fails to compile until the rule answers it; a new writer still has to call the rule, and `WriteAdmissionTests` lists the four that do.
- **The marker's generation (engine, cloud.ts).** The pending marker is a number that rises at every set. A session holds the generation it saw as it read the phone's file, or set itself, and clears only that one (`clear-if:<n>`; there is no plain clear), so a marker set after it read the phone (an edit during an open) outlives its save (adversary R1). Disconnect and erase remove the marker file directly. The set and restore pair (`myDataAndWrite`, `PhoneFiles.restore(_:ifStill:)`) is atomic only because every call runs on the engine's actor; Disconnect's remove (`CloudSync`, `files.remove(files.pending)`) takes no lock and is a known narrow exception, healed by the next open's get and clear-if.
- **The captured Screen.** A value sheet opened from My health or a metric page carries the row and the `Screen` taken at its tap, and its save is checked against that (`apply(_:as:)`), so its unit label and the units its value is read in agree; nothing is pinned at the tap. Every sheet that edits the record, these included, still pins on appear and unpins on disappear (`pinsRecord`); for these the carried Screen wins over the pin. A screening's sheet stays open between saves, so its add and edit form holds the pin instead (US-77 AC10c). A sheet's edit takes `pinned ?? screen` before it waits, and the erase check runs when its turn comes, so a sheet that closes mid-save still saves against the record it showed. An import (`applyNow`) reads the screen at its turn: the record as it is now, never a sheet's pin. On the phone, as in the cloud session (guarded-edit.ts `dependsOnUnits`, through the `phoneEdit` door), a value or height typed before the record's units changed is refused.
- **Unit switches hold entry.** While a per-test or master switch, or an Lp(a) unit choice, is still landing (`unitSwitches`), the units menu, Add Data, corrections, height and My health's value rows wait.
- **A lab report's summary and its import are one step.** The shared upload's Save (`saveUpload`, one engine door) writes and counts in the same step, on the phone against the record of that turn and in the cloud against the session's working copy, so a value another device brought in is never counted as saved. Swift keeps no copy of the session's record. (Builds 12 and 13 did this through `cloudLabImport`; build 14's Swift no longer calls it, 2026-11-21. The door, with `labReviewJson` and `labSaveSummaryJson`, left the engine and the contract 2026-12-04, US-52 AC20, which moved the bridge id.)
- **The cloud stamp.** The engine queue stamps every cloud record it hands to Swift (open, edit, erase and document save as their Promise resolves, each notify as it is sent). An edit's answer can arrive after news of a re-read made before it, so the screen keeps the record with the higher stamp.
- Sheets claim their save in the button action (`SheetSave`), hold Save and Cancel, refuse swipe-down while saving and dismiss only on a save; pickers that save at once wait while their edit lands, so a quick change back is never lost. **One named save state (2026-11-11, US-25 AC21e, iPhone survey S5).** `SheetSave.State` is editing (with the engine's words), saving, finding the day's rows, asking to replace, declined (the question dismissed), or done, changed only by the pure `SheetSave.transition`; `SheetSaveTests` holds the table of every state and event. `tapped` is the synchronous claim (US-25 AC21d): it moves editing to saving in the tap's own turn, so no flag sits beside it. `busy` (saving or finding rows) holds Save, Cancel and swipe-down. Blood pressure reads the day's rows after a refusal names one, still held, and asks only when it finds them: rows it cannot read show the engine's words, so a replace never names no rows. A value sheet holds the named row at once; its Lp(a) unit choice is a saving step too, so a Save then does nothing. `done` is terminal; a save whose screen stays open (`landed` with `closes: false`, "Taking again") goes back to editing. A replace dialog is bound with `presenting:` the held rows, so "Replace it" sends `confirmed(held)` carrying them; it is taken only from asking, or from `declined(held)` when the dismissal landed first, and only for those same rows; a `declined` after it meets saving and is ignored, so no order drops the tap. `declined(held)` looks like editing to the person (Save live, no words, no dialog: the dialog presents only for asking); an edit or a Day change (`wordsStale`), a unit choice or a Save leaves it as from editing, so a late "Replace it" after the person changed the value, unit or day is ignored (owner's ruling N1, 2026-11-12). Each view's landing choice (`closes`, `asks`) is a static the table test reads. Every sheet holds the state: BloodPressureSheet, ValueEntrySheet, SupplementsSection's "Taking again", and (second S5 PR, 2026-11-12) the month wheel (`MonthPickerSheet`), FeetInchesSheet, SupplementSheet and AddSupplementSheet, which never ask (`NoHeld`) and save through `SheetSave.submit`. `SheetSave.run`, the `Bool` binding they used, and its `close` are gone. PlanView asks the engine nothing: it draws the plan the store keeps (below).
- **My health (2026-12-29, US-73 AC30, US-17 AC20, US-06 AC1b).** The shared screen sends the oldest overdue screening and matching test reminders. Settings uses the same reminder text. The dose sheet sends its selected and stored units to the engine so unchanged unitless entries can stay as recorded.
- **One engine call draws both screens (2026-10-25, US-25 AC2; Brad: "one engine call that answers both My data and the plan").** Measured in the simulator with a temporary counter (removed): one edit on My data ran `applyEditJson` (a medication or screening answer plans inside it, in `applyFormEdit`; a value plans nothing), then `myDataJson`, whose medication and screening questions plan the record (`basisOf`, 1 computePlan), then `remindersJson` (none); opening My plan then ran `planViewJson`, a second computePlan of the same record and units, and every return to the tab ran it again, with no edit between. The door `screenJson` reads the record once and calls health-core’s `buildRecordScreen`, which plans it once and answers `{myData, plan}`: the plan half is `{sections, tiles, ms}`, or `{error, planError}` when the record cannot be planned, so a plan that throws never blanks My data and a tile that cannot be drawn never blanks the plan. My data that cannot be drawn still throws the whole call, on purpose: the store then shows the record's problem on both tabs (adversary R3), never a plan of a record My data cannot show. `ms` is the engine's own time from input derivation through the tiles, `planSections` and US product selection, before My health rows and `topicSections`, in whole milliseconds (JavaScriptCore has no finer clock), so the plan screen's "Worked out on this iPhone in N ms" is D2's plan budget, not My data's. `RecordStore` keeps one `drawn` from that call, set together with the record (`display`); `myData` and `plan` read it, so the two always show the same record revision. PlanView draws `store.plan` and never calls the engine. **Every return redraws (Codex R1):** the plan reads the time (ages, screening due dates, minor status), so `redraw` draws the same record again, in line (`chain`), each time the app becomes active, and at `.NSCalendarDayChanged` while active; between returns the tabs share the plan drawn. Not on a new calendar day only: health-core's minor-to-adult switch falls at midday UTC on the 1st of the birth month (`isKnownMinor` judges the date at UTC-12), so a calendar-day check missed it (RecordStoreTests `testAReturnWithinOneLocalDayCrossesTheMiddayUTCSwitchToAdult`). A draw takes about a millisecond. The trial confirms in `display`, from the same stored plan, so it needs no engine call either. After: one edit is `applyEditJson` then `screenJson` (one computePlan; a form answer's `applyFormEdit` plans once more inside `applyEditJson`), and the Plan tab adds none (RecordStoreTests `testOneEditDrawsMyDataAndThePlanInOneEngineCall`, engine `screen.test.ts`). `myDataJson`, `planViewJson`, `HealthEngine.planSections` and `EngineTrial.planned` went with it; the bridge id moved (D3), so a downloaded engine built before it is refused at its manifest check and the bundled engine runs. What still plans on its own: `historyJson` (a metric page and a value sheet, for the plan's `excluded` rows) and the self-test's `planJson`.
- **The engine checks a phone edit's units (2026-12-13, lead I-1, US-25 AC11g, AC17e).** `RecordStore.applyInTurn` keeps the app's own checks first: the pin (`shows(seen)`: the cloud erase, the eraseEpoch, the phone's erase count, the sync switch), the hold and the record's problem; only the store knows those. `applyOnPhone` then calls the `phoneEdit` door with the units, Lp(a) unit and eraseEpoch the sheet showed, so the phone file and the cloud session run one set of units checks (guarded-edit.ts). An over-the-air engine never runs older than the bundled one (the anti-rollback rule below), and the engine built from this tree has the door. The only way to an engine without it is an archive whose bundled engine was not rebuilt (no build phase runs `build-engine.mjs`; see the stale-bundle note under reminders and `launch-checklist.md`). On such a build every edit to the phone's file is refused with the generic engine failure (`callFailed`) and nothing is written. The app's own units checks (`RecordFile.swift` `checkUnits`, `RecordStore.dependsOnUnits`) went on 2026-12-13. `PhoneEditTests` holds the door to one table and shows an engine with the door deleted saves nothing.
- `blocking` is a test-target extension (`EngineTestDoors.swift`), so app code cannot call it at all: the compiler is the rule. It runs its body on the engine's queue through a cast of the isolated closure (not `assumeIsolated`, whose dispatch-queue check needs iOS 18's `checkIsolated`; the app supports iOS 17) with `queue.async`, the waiting thread held on a semaphore, so the body never runs on the main thread. `enqueue` is the app's one copy of the cast.
- **Stages 3 and 4 (2026-10-23): nothing in the app waits on the engine.** `blocking` lives in the test target, so the app cannot call it; and wherever JavaScript runs (`callValue`, `settle`, `evaluate`), a DEBUG precondition checks it is on the engine's queue and not on the main queue, the real rule: no JavaScript on main. App code awaits an engine door or `perform` (a body run on the engine's actor). What moved:
  - **Launch.** `Launch` (HealthRoadmapApp.swift) starts `AppParts.build` from the app's init, not a view, so a background launch builds too, and shows `LaunchView` until it is done: My health's plain background, no mark, read as "Loading". The system launch screen has the same colour (`UILaunchScreen` > `UIColorName` = `LaunchBackground`, an asset equal to `systemGroupedBackground` in light and dark, normal and high contrast, set in `HealthRoadmap-Info.plist`, which the generated plist merges), and so does the welcome screen and the questions (`OnboardingView`); the first-run cover is presented without animation (`RootView.decideFirstRun`). So the opening never flashes: one background from the tap to My health, or to the welcome screen (Brad 2026-10-26; the logo showed for about 100 ms). The file reads run `@concurrent`; `EngineBoot` is no longer main-actor: its checks, both engine loads and the quarantined self-test run off main, and only the trial mark (`EngineTrial`) is set on main, before the parts are handed out; `RecordStore.open` awaits the first `loadPhone`, once, before the first screen. The notification delegate is set synchronously in `Launch.init`. `CloudSync.init` queues the attach with `engine.enqueue`: the engine's queue runs in order, so the attach lands before any engine call asked for after it, and the store's link (`RecordStore.link`: the account and the pending marker) is set before any edit can be asked for. Health's observer may be set after the app became active, so the build ends with one refresh when it is. Measured (simulator, iPhone 18 Pro Max, two-year record): first frame 150 ms after init, all blocked, before; launch screen at 50 ms and the app at 165 ms after, main free between. A build that throws shows "The app could not start" with the error and `EraseText.deleteTheApp`, and no button: erase and Disconnect need the parts that failed. The launch is one state (`LaunchState`, US-25 AC69): a failure builds again at the next return to the foreground, once per return; built parts are never rebuilt.
  - **Typed numbers** are read in Swift, `TypedNumber.read`, the engine's `readNumber` rule (Arabic-Indic digits, JavaScript's trim, either mark, plain decimals only, -0 as 0; "1,234" read as thousands only inside the input range My health's `inputRanges` gives with the decimal reading below it, never as the decimal, else nil, with the screen's message line asking `TypedNumber.question`; grouped thousands only against a range, US-02 AC7, 2026-10-27); NumberReadingTests holds it to the engine's `numberJson` on 59 texts, and on them and four more under six ranges against the rule written once in the test over the engine's readings. The engine's door stays (tests only; no bridge change). It is in the binary: a change to health-core's number rule needs an app release (D3).
  - **Range words while typing (2026-12-04, US-02 AC19).** The value sheet shows the engine's range words as a number is typed: each `inputRanges` entry carries `above` and `below`, the words `add` and `correct` refuse with (none for height or PSA), and `InputRange.refusal` picks one. A number more digits could still fix waits while the box is focused (`TypedNumber.mayStillFit`, health-core's rule, pinned by `typed-number-cases.json`). Why words in the view, not a door: typing never waits on the engine (US-25 AC21), and a field an older app ignores moves no bridge id, as `guides` and `markers` did. Why the wait rule is copied: it runs per keystroke; the shared table keeps the copy honest.
    Save is off exactly while that line shows (2026-12-26, US-02 AC26).
  - **A blood pressure correction opens on the saved pair (2026-12-04, US-03 AC14).** `BloodPressureSheet.start` fills both boxes from the row's printed halves; Save sends the one pair edit. A box still showing its printed text sends the half as stored (the row's `systolicValue`/`diastolicValue`, new optional fields on the history view, no bridge change), so the engine's equal-value skip leaves that row alone even when 128.4 prints as "128": the web's `sameAsSaved`. The day is fixed while correcting, so a typed half never pairs with another day's.
  - **A value's history** is `RecordStore.chart(for:) async`, read once per metric and record `revision` (a counter that moves with the record and the per-test units; the eGFR and waist-to-height series once per draw too, review round 3); a second ask for the same revision joins the read under way, so a page and the page above it make one engine call. The store keeps each answer with its chart inputs (`ChartData`: points, days, the first and last day and the range a page opens on, built once per history) and drops older revisions' as a newer one lands. A page draws `shownChart(for:)`, which may trail the record by one read, and asks again on `.task(id: store.revision)`; only `shownHistory(for:)`, the history read for the record and units as they are now, opens a correction, so Show All Data holds its taps while it trails (adversary R2); "Change this test's date" waits for it too (US-04 AC11). An erase drops every kept history in the step that lands it, made here or taken in (`erasures`, lead S70), so no page draws a pre-erase chart while it reads again. A correction's "Now" hint comes from that current history, and for Lp(a) only one read in the sheet's unit (`correctionHint`): never "100 mg/dL" from a 100 nmol/L row.
  - **Onboarding's conversions** (`TypedAnswer`) await the engine; a unit switch's conversion lands only if the box did not move meanwhile, so a box never shows text in units it no longer holds. A trial's confirm needs no engine call: the store confirms as it draws.
  - **Chat history** (`ChatHistoryStore`) awaits the engine for its list, messages, saves and deletes; each save or delete reads, changes and writes in one engine step. The app has one store, made at launch (`AppParts`) and shared by Chat and the eraser: `DataEraser` reads its list again after an erase, and opening History reads it again, so Chat shows what is on disk without a refresh of its own. Both erases now write the chat tombstones on the engine's queue (the phone erase's `keepChat` runs through `perform`), so neither lands between a save's read and write. Opening a saved conversation is one state, `ChatThreadRead` (ready, loading, failed; root fix R29, US-52 AC17), changed only by its pure `transition`; each read names its attempt, so a late one changes nothing. A file that is there but cannot be read is a failed read, drawn in the web's words with Try again and New chat, and Send waits.
  - **Cloud news** is decoded on the engine's queue (`CloudNews`) before it goes to main. The generated `failed` reader drops each bad field alone. Swift treats an unknown kind as unreachable. Only the bare word `read` makes `synced` a fresh read. An empty or unfamiliar word means synced without a fresh read.
  - **Photos and scans** are made `@concurrent` (`LabFileReader.picked(photo:)` takes the photo's bytes; `picked(scan:)` takes the scan's images, which are Sendable in the iOS 27 SDK); a test's `working` hook checks neither runs on the main thread (LabSourceTests, US-25 AC21).
  - **The upload runner (2026-11-15, US-52 AC7e, shared upload PR 14; the live path for a file from Files since PR 15).** `UploadRunner` (an actor) holds the engine's upload state as text and steps it with `uploadStepJson`, one event at a time: events queue in arrival order and the first caller steps them all, so no two steps start from one state. The state is split from its effects inside JavaScript (`UploadDoors.splitScript`), so Swift never re-writes a number in it. Each effect runs in its own task (`list`, `hash`, `convert` on `LabFileReader.Held`; `send` through `LabReadSender`; `abort` cancels the send's task; `forget`; `save` runs the save door, PR 15); the engine limits them, the runner adds no limit or retry. The view (`uploadViewJson`) is computed on the engine's queue, at most one a frame, latest state wins, and published to `UploadModel`, one `@MainActor` state: unavailable (an engine without the doors: the sheet says the pick was not read), starting, drawn, or refused. `AppAttestClient.open` answers a refusal instead of throwing it; the lock still spans signing to headers, which lab-read sends once the counter is spent, so five reads stream at once. A waiter cancelled before its turn leaves the queue and never signs (chat too: a chat cancelled while waiting now throws at once, where it used to sign, then fail). A send has two clocks: 600 s to its headers, 120 s from them. A refused step stops the run and stays on the screen until the next pick. A failed file's `line` in the view can carry a server's or a proxy's own words (the gate's `error`, trimmed and at most 200 characters): the review page draws it as plain text, never as markup or a link.
  - **The one review page (2026-11-20, US-52 AC8c, shared upload PR 15).** Every source (a file or ZIP from Files, a folder, a photo, a scan; see One upload flow) goes to the shared upload (`UploadSession`: the runner wired to `RecordStore`); `UploadReviewView` draws only the decoded `uploadViewJson` (`UploadView`, generated from the door's declared answer, US-25 AC59), every engine string as plain text, and sends each tap as one engine event (`UploadAction`); its own state is plain view state. The view's `phase` decides consent, saving (Close waits) and a whole run's refusal, and its `editable` disables every choice while a Save runs; the sheet's one `.shared(UploadSession)` step carries the session, which pins the record the page opened on (`pinScreen`) until it ends, so `saveUpload` refuses a Save after an erase or a Disconnect. The new path runs only on an engine whose view carries `phase` and whose save door answers (`runsSharedUpload`); on an older engine the sheet shows the app's existing line "Something went wrong, so this report was not read. Please try again." (owner ruling). A letter opens to the plan's `contentMd` (`uploadSavePlanJson`) through `DocumentText`. The runner's `save` effect calls `RecordStore.saveUpload`: `uploadSaveJson` with the originals `Held` holds and a reader of their bytes, then the record is written as a document save's (cloud: drawn from the session; phone: `commitPhoneDocument`) before `saved` is stepped.
  - **One upload flow (2026-11-20, US-52 AC8c, AC10, AC13c).** Every source takes that page (`LabUploadPicks`): a file or ZIP as its bytes; a folder's reports (at most 200, in name order) as bytes, read off the main thread and held in memory together, at most 200 MB in all (`maxFolderBytes`, checked on the listed sizes before any read and on the bytes as they are read); a photo as one JPEG named "Photo.jpg"; a scan as one PDF named "Scanned report.pdf", a page each (one page past the 20-page limit is kept, so the convert says the rest was cut). A photo or a scan is picked `original: false` (`Picked.keepsOriginal`): the engine plans, counts and stores no original for it and writes no hidden lab archive row; a letter read from it is still filed, with no original. The consent screen says only a report picked from Files is kept in the cloud (owner ruling D1). The original Save stores is the held bytes that were read (the read's hash is the row's `contentHash`); nothing reads the source again or re-hashes them at Save, so a source file changed or deleted after the read changes nothing saved (owner ruling, Codex R1). A scan the engine's file rule calls too large is built again with smaller pages, in steps (quality 0.8, 0.65, 0.5, then long side 1,600 at 0.5), and the first that fits goes; if none fits, the smallest goes and the engine refuses it in its words. A scan's pages are sent as the app made them (`Picked.pages`, `Held.convert`), never drawn again, so the request is the size the check saw; past 20 pages the PDF ends with a blank placeholder page that weighs nothing. A photo the library cannot hand over says "The photo could not be opened.", and any other error from loading a pick shows the app's "Something went wrong, so this report was not read. Please try again.": no system text reaches the screen. Only the app's own photo, which it redrew when picked (`Picked.redrawn`, so no metadata), is sent as its own bytes; every other picture, a Files JPEG included, is redrawn and re-encoded, which strips its metadata (a GPS location, a device) before it leaves the phone (owner ruling, privacy). A folder's names reach the engine raw (`<folder>/<path inside>`) and are filed by its `uploadFileName`. A file the rules call too large by its listed size is never read: it goes by its size alone and the engine refuses it in its own words. The per-report flow (`LabReviewView`, save all, `LabReportSave`, `LabUploadClient`) is gone; the server's `/lab-import` route stays for builds 12 and 13. `LabUploadFlow` is choose, shared, failed, finished.
  - **A ZIP is listed, then read one member at a time (2026-11-15, US-52 AC7f, shared upload PR 13).** `ZipReader.entries` reads only the central directory; `ZipReader.check` holds the refusals and caps; `ZipReader.data(of:in:maxBytes:)` checks and inflates one member when asked. `Held.list` applies no rule: health-core's `listed` judges each member, as on the web. `LabFileReader.Held` is the reading side of health-core's upload effects (`list`, `hash`, `convert`, `forget`), keyed by the upload state's file id: one object the runner's (PR 14) reads share, its records under an `OSAllocatedUnfairLock` (never an inflate or a convert). It keeps the caps itself: the kept members checked at `list`, each member against its cap, and a per-ZIP total of bytes inflated, each member counted once. A member is inflated again for its hash and its convert rather than kept between them. The runner's effects call them; the test-only `documents(from:)` (UploadReaderKit) reads a whole file through them.
- **The watchdog (DEBUG only, opt-in, US-25 AC21c).** `MainThreadWatchdog` runs only when the launch argument `-mainWatchdogLog <path>` names a log. It pings main every 50 ms from its own thread and appends "<timestamp> main stalled N ms" to that file when main took 100 ms or more to answer. It takes no stacks: a tool for timing by hand, not a test. `LaunchClock` logs the launch's milestones in ms since the process started.
- **Apple Health observers at launch (adversary R1).** `Launch.init`, which runs as the process starts, registers HealthKit's observer queries and background delivery at once (`AppleHealthSync.observeAtLaunch`), as Apple requires, while the parts are still being built. A delivery awaits the parts, then refreshes; HealthKit's completion is called after that refresh, or at once if the parts never come. `HealthKitClient.observe` registers once per process, so the sync's own `start` keeps the launch's queries. Coming on screen refreshes Health from `follow` (`AppleHealthSync.foreground`, which first asks for lab results where HealthKit says a request is needed, US-72), beside sync and the updater; the sync itself listens only for the phone unlocking.

The runtime needs a bridge for what a bare JSContext lacks: `fetch`, `Response`, `Headers`,
`URL`, `AbortController` with `AbortSignal.timeout`/`any`, `Blob`, `TextEncoder`/`Decoder`,
`crypto.getRandomValues`/`randomUUID`, `setTimeout` (adapter.ts, drive-rest.ts,
dropbox-rest.ts use them). The spike picks one of two shapes: a polyfill over URLSession,
or a Swift `StorageAdapter` that keeps `SyncManager` and merge in JavaScript. The second is
preferred: less bridge, and the merge stays single. JavaScriptCore is single-threaded, so
every callback returns on one serial queue.

Bridged so far: `console` (silenced, so no health value reaches a log) and
`crypto.randomUUID` (the phone's `UUID`; health-core gives every new row one, and without
it the first saved value failed with "Can't find variable: crypto"). The bundle is 432 KB
since the My data writes joined it (`updateProfile` brings the connector's tool module).

**Shape chosen for sync (2026-10-21, cloud sync build): the polyfill.** The second shape (a
Swift `StorageAdapter`) would have kept merge in JavaScript but rewritten the Dropbox and
Drive request shapes, the conditional write and Drive's version check in Swift: the code
whose drift loses rows (dropbox-rest.ts's own header says so). The polyfill keeps all of
it shared, so a fix to `dropbox-rest.ts`, `drive-rest.ts`, `SyncManager` or
`RecordSession` reaches the phone with the next engine build. The bridge is small:
- Swift (`Engine/EngineNatives.swift`) supplies five primitives, installed as the global
  `__native` before the bundle runs: `http` (one URLSession request, body and answer as
  ArrayBuffers, headers as JSON) with `cancelHttp`, `setTimer`/`clearTimer` on the
  engine's queue, and `utf8Encode`/`utf8Decode`. Plus the cloud calls (`CloudPort`): an access
  token, the phone's copy of the health record, the pending marker, and `notify`.
- Typed failure reasons (2026-12-02, US-25 AC16i, lead H134): when `http` answers with no
  response, the native layer may pass a typed reason as an optional sixth argument, JSON
  (`NativeFailure`, `ios/engine/shim.ts`): `{"kind":"refused"}` (its allow-list),
  `{"kind":"no-token","cause":...}` or `{"kind":"network","code":...}` (the platform's
  NSURLErrorDomain code, as a number). A reason sent that the engine cannot read counts as
  unknown, never as no reason. `accessToken`'s answer may carry the token's cause as an optional
  fourth argument (`TokenCause`: `sign-in`, `no-answer`, `other`). Both are trailing and
  optional, so `bridge-contract.json` and the bridge id are unchanged. Builds 11 to 13 send
  neither, and only then does the engine read the words, as before. The engine decides what each reason
  means (`nativeOutcome`, `cloud-adapters.ts`). An Android native layer must send the same two
  arguments, mapping its exceptions to the same numeric codes in one table: no network -1009, a timeout
  -1001, a host not found -1003, a host not reached -1004, a TLS handshake failure -1200, an
  untrusted certificate -1202.
- `ios/engine/shim.ts` builds on them exactly what the adapters touch: `fetch`,
  `Response`, `Headers`, `Blob`, `AbortController`, `AbortSignal` (`timeout`, `any`),
  `DOMException`, `setTimeout`/`clearTimeout`, `TextEncoder`/`TextDecoder`. A global the
  runtime already has is never replaced. Not shimmed, because nothing on the sync path
  uses them: `URL`, `URLSearchParams`, `atob`/`btoa`, `crypto.getRandomValues` (the token
  exchange is Swift's). Tested in Node (`shim.test.ts`, an empty vm context) and in
  JavaScriptCore (`ShimTests.swift`).
- URLSession's default 60-second idle timeout (`EngineHTTP.configuration()` leaves it) sits
  beside the JavaScript deadline from health-core's `transfer-deadline.ts`, which aborts
  through `cancelHttp`; it is left because it ends only a request that has moved no bytes
  for a minute, never a transfer still moving (A1-6, owner's call 2026-11-13).
- Every JavaScript call, timer and answer runs on the engine's queue, never on main; URLSession
  answers hop there before they touch a JSValue. The invariant, from stages 2 to 4: the
  engine's queue never waits on the main thread (above: "The engine off the main thread",
  its invariant, and "Stages 3 and 4"). Async engine doors return Promises; `HealthEngine.callAsync` awaits
  them with a continuation, and JavaScriptCore runs the promise jobs when each call from
  Swift returns. The bundle is 510 KB with sync.

**Lp(a)'s unit (2026-10-23, US-25 AC20).** Lp(a) is shown and typed in nmol/L, mg/dL or mg/L,
as on the web (US-05 AC2). Unlike the per-test Metric/US choices (a device preference), the
unit is the record's `profile.lpaUnit`, so it syncs: the engine's `lpaUnit` edit writes it with
health-core's `stampProfile`, the web store's own write. The display and reading functions are
health-core's `cell-unit.ts` (`recordLpaUnit`, `cellText`, `cellFromSI`, `cellRange`), moved there
from the web's `blood-test-cell.ts` and `lpa-unit.ts` so both clients run one copy. The Screen a
sheet carries holds the Lp(a) unit it showed; a unit chosen in the sheet moves that Screen with it
(`ValueEntrySheet.lpaUnits`), and one changed elsewhere refuses an Lp(a) value or correction, on the phone's file in Swift and in the
cloud session in `cloudEdit`, whose new last argument (`shownLpaUnit`) changed the bridge id (D3).

**Sharing a state machine with the native clients (2026-12-02, US-52 AC18).** Logic lives once in
health-core, but a mode that claims a tap must change in the same main-thread turn as the tap, and
every engine door is async. So a tap-claiming union cannot round-trip through the engine. There is
never a synchronous door and never JavaScript on the main thread. Each shared rule takes one of
three forms; a later Android app follows the same three:
- **Stepped through an optional door.** A flow that waits on the engine anyway (the upload) keeps
  its state in health-core and steps it through an optional `*Json` door off the main thread (D3).
- **Native port held to a generated table.** A tap-claiming union keeps a hand port in Swift (or
  Kotlin). Its reference is the health-core `transition` the web runs in production. A health-core
  test runs that reference over the port's whole state-by-event grid and requires equality with a
  committed `packages/health-core/src/__fixtures__/<flow>-cases.json`; `build-engine.mjs` copies it
  to `HealthRoadmapTests/Fixtures/`, and the port's `<Flow>TableTests` replays every case. The
  table is never written by hand; the health-core test also asserts that placing each port state
  into the reference's state and reading it back gives the same state. The port's test pins the
  table by count and by content: it fails on an unknown state or event name, on a case count other
  than the one it was checked against, and on a SHA-256 of the table file other than its pinned
  `tableSHA256`. The health-core test reads that pin from the Swift file and requires it to equal
  the committed table's hash, so CI, which runs no Swift, fails when the table is regenerated and
  the port is not checked. To change a table: regenerate (`vitest -u`), check the port against each
  changed case, then update the pin. A disagreement is reported, never settled by marking cases
  expected to differ. First use:
  `ChatThreadRead` against chat-turn.ts (`chat-thread-read-cases.json`). No new engine door.
  The phone turn adds Stop and a save phase. Both phones replay `chat-phone-turn-cases.json` and
  `chat-follow-cases.json` from `chat-phone.ts`. The web turn keeps its own table.
  `CloudConnection` differs in one way (US-25 AC11m, 2026-12-31): its reference, health-core's `cloud-connection.ts`,
  is not run by the web, whose connection is rebuilt from storage on each load. `cloud-connection.test.ts` holds the
  reference to the rows of `CloudConnectionTests.swift`. Change a hand-written row in both.

  The pure decisions of the phone's health sync also live in health-core (`health-sync.ts`, US-72 AC23, which lists
  the rules that are only in Swift). The web does not run them.
  `HealthSyncTableTests` replays `health-sync-cases.json` against Swift's run, erase gate and owed deletes.
  Private decisions about reads, writes, settling deletes, access and adopted erases have separate fake-store tests.
- **Native constants pinned by fixture.** Limits and words both clients hold are read from one
  committed fixture (`upload-decisions.json`, UploadDecisionPinsTests; the number boxes' typing
  widths in `typed-number-cases.json`, TypedNumberTableTests). The supplement dose rule and its
  sentence ride in the same table (US-06 AC27, 2026-12-03): each case's `dose` is health-core's
  `isTypedSupplementDoseAllowed`, and `doseRefused` its `SUPPLEMENT_DOSE_REFUSED`. Since 2026-12-19
  (US-06 AC35) the sheet keeps no copy: Save, already async, asks health-core's `supplementDoseSave`
  through the optional door `supplementDoseSaveJson` (`HealthEngine.supplementDose`), which answers the
  dose to send or refuses in that sentence; an engine without the door saves nothing and shows the
  generic engine failure (US-25 AC74). The medicine sheet's Save asks `medicineSheetSaveJson` (health-core
  `medicineSheetSave`, US-79 AC29a) the same way: with the row it opened with, it writes, closes or fails.
  Its Save button still uses Swift's own `answer`, which must not wait for the engine. The typing guard's widths stay native constants: they run per
  keystroke.
  **Three more moves to the engine (2026-12-20).** The add-a-supplement search's rows come from the optional
  door `supplementSearchJson` (health-core `supplementSearchOptions`, US-06 AC36), asked in `.task(id:)` as the
  blood test search asks `labSearchJson`: matches first, the typed name last, on both clients; Swift's name
  filter and compare rules are deleted, and without the door the list is empty. Both add sheets keep one `SearchAnswer`: it stays drawn while the next
  is found, and an "Add" offer counts only while it is for the words typed (US-06 AC40, US-73 AC29). My health's heading and shortcut
  words come from the screen answer's optional `myData.topicLabels` (health-core `TOPICS`, US-73 AC23; the screening
  heading is "Screening" on both); Swift keeps
  each topic's symbol and tint (`HealthTopic.style`). Blood tests lists a saved PSA where the optional
  `myData.planRows.listsPsa` says so (US-77 AC48: unless a screening question shown holds the PSA field), and the add
  sheet offers PSA where `offersPsa` says so (a PSA saved, or the prostate group on screen); without them, no PSA in either. Both fields read leniently and keep the
  bridge id; the supplement sheets' answer types moved to `EngineSupplements.swift` so the optional answers stay
  under the size cap.

### D3 · Clinical fixes ship over the air, signed (Brad, 2026-10-21; built 2026-10-22, US-25 AC18)

The engine bundle can be updated without an App Store release. Apple's developer agreement
allows an app to download interpreted code if it does not change the app's advertised
purpose; Expo Updates and CodePush rely on the same rule. Brad, 2026-10-22: "should
automatically come through if I update github". How to release: [engine-updates.md](engine-updates.md).

**What was built.** The release is three files in `ios/engine-release/bridge-<id>/` on
`main`: the bundle as `<sha256>.js`, `manifest.json` and `manifest.sig`. Two steps
write them, so no repo code runs next to a key (review R1, N3, N4): `npm run
engine:build` runs `env -u ENGINE_SIGNING_KEY node ios/scripts/release-engine.mjs`, a
first module that refuses if a key is still in its environment and only then imports
the build code (`release-build.mjs`: esbuild and the parity check; a test shows no build
module is loaded with a key present). Then `node ios/scripts/sign-engine.mjs`, run
directly, not through npm (Node's own modules and `engine-signing.mjs` only, the Keychain
read through `/usr/bin/security` by absolute path), checks the manifest and bundle on
disk and signs. The app reads them from
`raw.githubusercontent.com`. GitHub is a dumb host: trust comes only from the signature,
so a push to `main` by a loop or anyone else reaches no phone unless Brad's key signed it.
A signature means "the key holder approved this bundle", nothing more.

- **Signed, by pinned keys.** Ed25519 over `"health-roadmap-engine-manifest/v1\n"` plus
  the manifest's exact bytes (the prefix stops a signature made for anything else passing
  as a manifest's). Three keys, pinned by id in `EngineRelease.swift` and
  `ios/engine/signing-keys.json`: `daily` in Brad's login Keychain, trusted by no app, so
  every read asks him (adversary R9: not a 0600 file, which any process of his could
  read), and never anywhere else; `cold` in the Passwords app only, for a lost Mac; and `ci`,
  only in the GitHub `engine-signing` environment's secret, for the workflow (pinned
  2026-10-22 before any app shipped, so it cost no app update; orchestrator's call). Any pinned key verifies; the
  manifest's `keyId` must name the one that did. The manifest must be the one canonical
  spelling (keys sorted, no whitespace), so a duplicate or unknown key is refused (R5).
- **The manifest** (`format` 1): `appId`, `channel` "production", `bridge`,
  `schemaVersion`, `version` (UTC yyyymmddHHMM, at most one a minute), `issuedAt`,
  `notAfter` (30 days on), `minVersion`, `minAppBuild`, `sha256`, `size` (R2, R12). Checked
  in this order: signature before any parse, then the fields. `notAfter` and "no more than
  two days ahead of the phone's clock" apply only to installing, never to running a
  bundle already installed, so a phone with a wrong clock keeps working (R2). The version
  must beat both the bundled engine and the highest version this phone ever accepted
  (anti-rollback), and `minVersion` raises a floor the phone keeps, which kills a bad
  release.
- **An engine can be retired (2027-01-01, US-25 AC89).** `PartsGate` holds one life, open, frozen or retired, changed
  only by `PartsLife.transition`. Work takes a ticket as it is asked for (a task-local, so what it calls passes too)
  and ends it when done. Frozen refuses work without a running ticket and can be lifted; retired is final and needs every
  ticket ended. The engine asks the gate at each way in (`callValue`, `evaluate`, `perform`, `optionalCall`), and
  `EngineNatives.answering` is the one way back in from a timer, a request or the main thread. So a part needs no flag of
  its own. `.serving` work is let in while frozen, because closing a cloud session needs a token and hands the record over.
  The parts that write with no door (chat history, Apple Health, its cards and days, reminders, the Inbox) ask the same
  gate (AC90); `atRetirement` stops what listens to iOS. Health deliveries go through `HealthDeliveries`, which `Launch`
  owns, because an erase drops the launch observers and the reconnect registers them again from one instance.
- **A relaunch swaps the engine with the app open (2027-01-01, US-25 AC92).** Brad: most people never restart an app, so a
  release must not wait for one. `Launch` owns it, `App/Relaunch.swift` does it. We build every part again rather than swap
  the `JSContext` under live objects, because each part keeps state from its engine. The new engine reads and draws the record
  *before* the old one retires, so any failure can put the old parts back; the cost is two engines in memory for that moment.
  The readiness check (`RelaunchFacts`), the freeze and the task Health deliveries wait for are one main-actor turn. The
  screens report what only they know through `OpenWork`. The old session is closed, not disconnected (`closeForRelaunch`), and
  the engine's own merge says whether the phone's file holds the record on screen (`phoneHoldsJson`, an optional door the
  website's rules and an over-the-air engine keep right), so an edit crosses in the file, never in memory.
  `RootView` stays under the cover and is replaced by identity, so a relaunch given up leaves the screen as it was.
  `EngineUpdater.alone` lets one check or choice of an engine run at a time. `RootView` clears the closures it gave
  `OpenWork` and the tour as it goes, or they would keep the old engine in memory. Measured once on the simulator, without the
  screens, with a made-up record of 6,000 rows: 20 relaunches took 0.4 to 0.5 s each and memory did not climb.
  Who asks is one state (`EngineRequest`). A pull runs at the first quiet moment; the app's own request also waits for a still
  reader at the top of My health. Those facts are read when asked, from the list and the window, never kept as flags.
- **Ordinary labels come from the running engine (2027-01-01, US-25 AC94).** `EngineBoot` reads `phoneWordsJson` once per engine,
  off the main thread, into one value that never changes (`ResolvedWords`, on `AppParts`); views read it as `\.phoneWords`. There is
  no second copy to refresh: new words arrive only with new parts. The packaged `phone-words.json` fills any label that is missing.
- **The bridge is a hash (R7).** `bridge` is the first 16 hex digits of the SHA-256 of
  `ios/engine/bridge-contract.json`: the natives, the doors with their arguments, the
  events. `bridge.test.ts` (Node) and `EngineBridgeContractTests` (XCTest) fail if either
  side drifts from the file, so an engine that needs a new native cannot reach an app
  without it: it lands in a new `bridge-<id>` folder that old apps never read.
  **Both-way additions keep the id (2026-10-31, US-61, D14):** `ios/engine/bridge-optional.json`,
  never hashed, holds only an optional trailing argument (an older app sends one fewer and
  the engine answers as before) or an optional return field (an older engine leaves it out
  and the app reads none). Both tests count a door's arity as its contract args plus its
  optional ones; `bridge.test.ts` also checks each optional argument trails the contract ones
  by name in `entry.ts`, and that every optional door, called with only its contract args,
  answers as it does with them undefined. A missing return field is tested per feature. Anything
  an older app cannot do without stays in the contract and moves the id.
  Second use (2026-11-02, US-62 AC8): My health rows' `target` and `previous`, read as none from
  an older engine (`MyDataLayoutTests.testARowReadsItsTargetAndPreviousValueFromTheEngine_US62`).
  Third (2026-11-02, D11): rows' `status` and `gradeWords`, and `labTests`
  (`MyDataLayoutTests.testARowReadsItsGradeFromTheEngine_US62`).
  Fourth use (2026-11-02, US-66 AC14): `screenJson`'s `movedRecord`, the record to write once
  when reading the phone's file moved its blood tests into one table. `loadPhone` writes it with
  the edit path's atomic write and no pending marker (the move changes no value; an open cloud
  writes its own copy, in `cloudOpen`, through `commit` as an edit does). A field, not a new
  door, so the bridge id stays: an older app ignores it, an older engine sends none.
  Fifth use (2026-11-05, US-73, PR B of the My health plan): `screenJson`'s `plan.topics`
  (health-core `topicSections`) and two new `historyJson` series, `egfr` and `whtr`. The add by
  name is a new edit kind, `labAddName` `{name, value, unit, day?}`, inside `editJson`, so no
  contract field moves; an older engine knows no such kind, and the edit fails as an error.
  Sixth use (2026-12-24, US-07 AC1l): the `screening` edit's optional `seen` {method, date, result}, the test drawn
  beside the question. The engine refuses the agreed answer (`record-changed`) when the record holds another test
  or its form no longer offers that answer. An older app sends none and an older engine drops it, and both save as before.
  Seventh use (2026-12-29, US-25 AC16g): `screenJson`'s `erase`, the record's full erase identity (health-core
  `eraseIdentityOf`), the text a cloud view's `erase` carries. When `land` counts an erase as the phone's file loads after a
  session closes, the store keeps that identity with the session (`LandedErase.OnPhone`), and `showErased` skips its own
  count for that one result. An older engine sends none: the result counts and holds, as before.
  US-83 AC7. `screenJson` can request the My health cards from `packages/health-core/src/health-layout.ts` after screen assembly.
  **Move a blood test (2026-12-18, US-04 AC10).** The optional `moveTestJson` lists eligible rows, previews the whole test and moves it with the web's rules and words. The iPhone screen calls it since US-04 AC11 (below). A source day needing the older Lp(a) check is unavailable on iPhone. The shared edit guard uses value-entry wording when it refuses a move ("Close this and enter the value again."), so the iPhone move screen must show the web’s existing message for a changed test instead ("This test changed on another device, so nothing moved.").
  **The iPhone's move screen (2026-12-18, US-04 AC11).** Show All Data (`MetricDetailView.swift` `AllDataView`) asks `eligible` once per record revision (`RecordStore.moveEligible`) and makes the date of each active history row whose id it names a control (`HistoryRow.Move`, named by the door's title, "Change this test's date"), the value staying the correction; no answer, nil or an unknown kind leaves every date plain. The sheet's day is a compact `DatePicker`, so the preview and a clash fit a small phone without scrolling. `MoveTestSheet` holds `MoveTestModel`, whose one mode is `MoveTestFlow` (a hand port of move-test-flow.ts held to `move-test-flow-cases.json` by `MoveTestFlowTableTests`). The preview is read data, not a mode: kept with the ask it answers (panel count, days, record revision, the screen's units), so a late answer is never shown and Move waits for the current one. When a refreshed preview's moving rows or clashes differ from the one the clash answers were given against, the model clears them through the shared transition's own events (close, then the same day picked again: a fresh panel), so no answer outlives the values it was given for. `RecordStore.moveTest` runs in `chain`, asks the write rule (`admission`) with `shows(seen)` against the screen the sheet opened on as its pin, hands the door the record held at that turn, and lands a phone move through `commitPhoneDocument` and a cloud move through `showSavedRecord` with the stamp taken as the door answered. Only the door's own refusal keeps its words; an envelope failure or a thrown save is the web's "Could not save. Check your connection and try again.". A lab move gives Apple Health nothing new to write (device-export.ts).
  **Remove a value and the wrong-unit question (2026-12-26, US-04 AC12, US-03 AC8).** Two optional doors in `value-doors.ts`. `removeValueJson` answers which history rows can go, with the confirmation's words, then marks them through health-core `removeValues` on the same phone or cloud target as the move. Show All Data asks once per revision and holds the question in `SheetSave.State`, which gained the event `asked`. `otherUnitJson` is health-core `otherUnitOffer`; the sheet's button changes the unit on the phone and carries the sheet's own erase mark forward (`RecordStore.changeUnit`), so it never refreshes a stale sheet. Bridge id unchanged. Their types are generated into `EngineMoveTest.swift`, under the size cap.
  **Optional doors (rule extension, 2026-11-05, orchestrator decision):** a third kind in
  `bridge-optional.json`, `optionalDoors`: a whole door `entry.ts` exports that the hashed contract
  leaves out, so adding it keeps the bridge id. An old app never calls a door it does not know.
  A new app normally runs an engine at least as new as its bundled one (an over-the-air version
  must beat the bundled engine's, the anti-rollback rule above), so the door is normally there.
  Safety does not rest on that: Swift reaches an optional door only through
  `HealthEngine.optionalCall`, which answers nil for a door the engine lacks (the feature
  unavailable, never a crash). That nil is the insurance, not the expected path, so behind it
  Swift draws nothing or takes the neutral path, never its own copy of the rule or a second
  engine answer read raw (US-25 AC74); the same holds for an optional answer field. The frozen
  shapes are append-only (`bridge.test.ts` snapshots each door's arguments and answer), and
  `EngineSelfTest`'s door list never names one. An optional door is removed only together with a
  bridge move, which no earlier build crosses: `labReviewGroupsJson` left that way (2026-12-04, US-52 AC20). Enforced:
  `bridge.test.ts` (every export is in the contract or an optional door, never both, with its
  arity and argument names) and `EngineBridgeContractTests` (outside the contract and the
  self-test list, in the bundled engine with its arity, and no Swift call to it but through
  `optionalCall`). First: `labSearchJson(text)`, the add sheet's name search (health-core
  `labSearch`, US-73 AC8), read in Swift as `HealthEngine.labSearch`. Second (2026-11-09, US-73
  AC12): `documentOriginal(id)`, the first that answers a Promise, of an ArrayBuffer; Swift reaches it
  through `optionalCall`'s async form (`read:`), and `bridge.test.ts` freezes its arguments and checks it
  refuses with no cloud open (its bytes answer is pinned in `cloud.test.ts`). Beside it, a sixth
  optional field: `screenJson`'s `myData.documents`. Third (2026-11-11, shared upload PR 3, US-52 AC7):
  `uploadVerdictsJson(request)`, health-core `upload-rules.ts` (`UPLOAD_LIMITS`, `fileVerdict`,
  `zipMemberVerdict`) for the files and ZIP members one read step names; `LabFileReader` asks it through
  `HealthEngine.uploadRules`. The Swift copy of the rules went with the old per-report flow (2026-11-20,
  lead U14): the shared upload runs only on an engine with the door, and an answer it cannot read keeps
  nothing (`Rules.none`). No floor bump: builds 12 and 13 keep their own copy.
  Since 2026-12-03 (US-52 AC19) it also answers `fileTypes` (health-core `PHONE_FILE_TYPES`), which a folder's walk keeps, held to the kinds the reader reads; the reader takes `pdfPages`, `textPageChars`, `photoPx` and `filesPerPick` from `limits`, each kept within 1 and `LabFileReader.Limits.today`, the values an engine before them reads as.
  Since 2026-12-11 (US-52 AC24) `limits` also carries `textPageThreshold` (health-core `UPLOAD_LIMITS`, the web's too): a PDF page with more characters is read as text; an engine before it reads as 50.
  Since 2026-12-13 (US-52 AC26), for scanned PDF pages, `pdfRenderScale` and `pdfMaxRenderSide` bound the PDFKit thumbnail request. `pdfJpegQuality` sets its JPEG quality. Missing fields use 1.5, 2,000 and 0.8 respectively.
  Fourth (2026-11-15, import review series PRs 5-6, US-13 AC13): `labReviewGroupsJson(recordJson,
  extractionJson, refsJson, reportDay, nowIso, deviceId)`, one report's groups (sure, unsure, saved,
  not saved), every word the review shows and the refs Save sends, from health-core `import-review.ts`
  (`ios/engine/lab-review-groups.ts` holds the one call into it). Swift asks it again whenever a tick or
  the test day changes, and once more at Save, so it holds no rule and no copy of the words. Builds 12
  and 13 still call it; since the one upload flow (2026-11-20) the app does not. Bridge id unchanged. Deleted 2026-12-04 with the first lab import (US-52 AC20): an app that asks for it gets nil.
  Fifth (2026-11-15, shared upload PR 12, US-52 AC8c): five doors that let Swift drive health-core's
  one upload machine (`upload-flow.ts`) with the state as opaque JSON (`ios/engine/upload-doors.ts`):
  `uploadStartJson`, `uploadStepJson`, `uploadViewJson`, `uploadSavePlanJson`, `uploadUsageJson`. Every
  input is checked by health-core's strict schemas (`upload-schema.ts`, pinned to the types), the parsed
  value runs, and malformed input answers `{ok: false, reason, message}`, never a throw. Swift sends only
  what it saw: the step door adds `known` to a hash, `legacy` to a read and the failure code to a
  refusal, and reads the streaming lab route's last line itself (`streamEnded {run, id, line, now}`), so
  the app never decides read or failed. Steps are strictly serial: one at a time, each given the state
  the last returned. The view costs about 100-200 ms for 200 reports on a phone: at most one call per
  frame, coalesced, off the main thread. An Inbox save checks the account and erase identity from review before writing originals and at commit (US-82). Save is `uploadSaveJson` (shared upload, 2026-11-15): one
  Promise door, health-core `uploadSave`, writes the values and the document and lab archive rows in one
  step, the archive row listing the rows its values wrote. Swift never touches the cloud: the engine
  writes each original the plan stores, once, asking Swift for its bytes by file id through a callback
  as it writes it (at most three in memory; anything over the per-file cap is no original), then writes
  every row on the session's record as it stands at that moment, as the web's `session.edit(commit)`
  does: an edit that landed during the upload is kept, a slot it took is skipped, and nothing new commits
  nothing. Originals that did not land are counted (`unstored`); their rows keep the hash. Known, as with
  `documentSave`: an original written before a Save that then refuses or never commits stays in the
  cloud as an orphan blob; the retry plans the same ref and overwrites it. Build 14's runner is the first
  caller; builds 12 and 13 never call them and keep `cloudLabImport`, `labSaveSummaryJson` and
  `documentSave`. Bridge id unchanged.
  **Schema 3 (Brad 2026-11-02, US-66 AC15):** a record holding a core blood row is
  `schemaVersion` 3, so the engine's `schemaVersion` fact becomes 3. Build 3 bundles a
  schema-2 engine: it refuses a moved record with its "update the app" path (US-65 AC5) and
  writes nothing, and it refuses an over-the-air engine of schema 3 by the rule below (R7).
  The iPhone update ships the schema-3 engine in the binary.
- **The schema is the app's (R7).** A bundle whose record `schemaVersion` differs from the
  bundled engine's is refused. A schema change always needs an app update, so an over-the-
  air engine can never write a record the web or an older phone cannot read.
- **Typed numbers are read in the binary (US-25 AC21).** `TypedNumber.read` is Swift, a copy
  of health-core's `parseLocalisedNumber` rule, so typing never waits on the engine. An
  over-the-air engine does not change how the app reads a typed number: a change to that rule
  in health-core needs an app release too. TypedNumberTableTests replays a table generated from
  health-core (`typed-number-cases.json`, US-25 AC33) and pins the typing widths to
  `typed-number.ts`; NumberReadingTests checks the engine's Arabic-digit step through `numberJson`.
- **The bundled engine has a version** (`health-engine.json`, beside the bundle): the
  source commit's UTC minute, not the build time, so a release built later from the same
  source is newer, and an App Store update whose engine is newer deletes older downloads.
- **The check** (`EngineUpdater`): five minutes after the last one, on coming on screen and while in front (`Launch.stayCurrent`,
  the view's one task); a pull on My health checks at once (US-25 AC93). A check with no answer counts. The engine in use may set
  the minutes (`updateCheckMinutes`, held between 5 and 360). A manifest the server still serves answers 304 (the tag is in memory only). Two GETs (manifest, signature) on an ephemeral session: no cookies, no cache, a
  plain User-Agent, no redirects, 15 s timeouts, no health data, no device id. Only a
  verified manifest leads to the third GET, the bundle, read up to its declared size (8 MiB
  cap) and refused unless its SHA-256 matches. It is staged in `Application
  Support/Engine` (left out of backups, as the record is) with its manifest and signature.
  Failures are silent and keep the current engine. The GETs, the signature and hash checks
  and the staging run off the main actor (US-25 AC21); both of the check's read-modify-writes
  of the state (recording the release, then stamping `lastCheck`) run on the main actor with
  no suspension inside, as `EngineTrial.confirm()` does, so the two are serialized and neither
  overwrites the other (review R1). The last write re-reads the state and changes only
  `highWater`, `floor` and `lastCheck`, so a trial confirmed during a download is kept (review R4).
- **The state file** (`state.json`) decodes a missing field as its default. `highWater`
  and `floor` are mirrored into the Keychain (`EngineWatermark`, this device only, after
  first unlock, only ever raised), and every read of the state is raised to them, so
  losing or damaging the file never lowers either (review N5). A file that reads but does
  not decode is corrupt, not locked: it is moved aside, every staged version is deleted
  (the record of which were bad went with it), and the state starts again with
  `highWater` at the higher of the Keychain's and the bundled engine's version and
  `floor` at the Keychain's (review R8, N5). One that cannot be read (before first
  unlock) is "not now".
- **Activation** (`EngineBoot`), only at a fresh launch or a relaunch (below), never under parts that run. The staged file
  is read once; the signature and fields are checked again against today's pins (a key
  removed in an app update stops its bundles), and the hash against the bytes in memory,
  which are the bytes run (R6). Then a **quarantine** (R6, R11): the bundle loads in a
  JSContext whose natives refuse every request, hold no token and keep the phone file in
  memory, and `EngineSelfTest` runs: version, schema, every contract door, a new record,
  edits, My health, a plan and its layout, and merge goldens (no row lost or invented,
  entered-in-error sticky, the higher `eraseEpoch` wins). Only then is the real context
  built, from the same bytes. **The self-test catches accidents, not malice**: a hostile
  engine could pass it. The signature is what keeps hostile engines out.
- **Fallback.** A "trying" mark is written before a version's first foreground load and
  cleared once the engine has drawn the user's own record and planned it: the store
  confirms in one place, `RecordStore.display`, whenever a draw of the user's record
  (launch, an edit, a unit switch, a cloud record, a return to the app) planned it; orchestrator's
  call, 2026-10-22, moved into the store 2026-10-25. It confirms only when the plan worked
  or met health-core's own PlanError (no height; US-07 AC8), never when the engine threw
  (review R5, N1), and a later draw that plans re-checks a trial the first draw left open.
  So a crash or hang on the real record counts, not only one on the self-test's fixture,
  while quitting does not: the store draws the record before the first screen. What that
  no longer catches, since the mark clears before the first frame: a crash while SwiftUI
  first draws the screens, or a hang in a launch call made after that first draw. A
  release that breaks only those stays proven. Still there at the next foreground launch means
  that launch crashed or hung before the record was shown, and the version is marked
  bad. The cost that remains: a launch killed in that first moment, or a record the engine
  cannot draw, marks a good release bad on that phone,
  which then runs the bundled engine until the next release gets its own trial. A failed check or self-test marks it bad too. Bad
  versions are deleted and never tried again; the next staged version, or the bundled
  engine, runs. **Background launches (R8)** (a Health delivery) never try a new engine:
  they run only a version that passed a foreground launch, and an unreadable file there
  (before first unlock) means "not now", never "bad".
  **What is kept (2026-12-24, US-25 AC18d).** Once a trial is confirmed, `EngineTrial.confirm` keeps that version and one
  proven fallback, the newest proven version below it still on disk and not bad, and removes the downloads older than the
  fallback. Untried versions above it stay. The bundled engine is never removed.
- **Swift holds the tokens; the network is fenced (R3, R4).** The engine's `accessToken`
  native answers the sentinel `native-token:<provider>`, never the token. Native `http`
  (`EngineHTTP`) sends only the allow-listed calls, method, host and path, of the provider
  the sentinel names: Dropbox `files/download` and `files/upload` (and, for the
  Inbox folder alone, its listing, next pages and creation, US-82 AC13); Drive `files` list, create, get (metadata and media) and the upload
  create and update. Each route also lists its query parameters (Dropbox none; Drive
  only what drive-rest.ts sends on it: `q`, `spaces`, `fields`, `pageSize`, `pageToken`,
  `alt`, `uploadType`), and every call may carry only the adapters' headers
  (`Content-Type`, `Dropbox-API-Arg`, `Accept`, `Content-Length`) besides the sentinel;
  `access_token`, `authorization`, `oauth_token` and `key` in a query are refused in any
  case (review R2). It swaps the real token in there and nowhere else. Any other header,
  path (Dropbox `sharing/*`, `delete_v2`, Drive `permissions`), host (the app's own
  server included) or plain http is refused. The engine has its own ephemeral session,
  and every redirect is refused. So no engine, however changed, can
  send the record or a token anywhere new by itself. **One path remains, by design: the
  chat context** (review R7). The engine builds it from the record, and Swift sends it
  to our server when the user asks a question (US-52); the server rebuilds its prompt
  from it rather than passing it on as it is. Swift checks it is a JSON object with a
  unit system and under 512 KB, and sends only the top-level keys `chatContextOf` can
  produce (`ChatClient.contextKeys`; `chat-context-keys.test.ts` fails if health-core's
  set drifts), dropping any other (`ChatClient.body`, Codex R3). Derived from
  dropbox-rest.ts and drive-rest.ts on the app's path; `get_metadata` and longpoll are
  left off because the app never calls them (push is web-only). **Before Drive sync goes
  live, check that Drive's `alt=media` download answers directly, without a redirect**:
  a redirect (to googleusercontent.com, say) is refused, which would break Drive reads.
- **Disclosed (R13, R14).** The privacy policy says GitHub sees the phone's IP address
  when it checks and the check carries no health data; the App Review notes say updates
  change computation and text only (ios/app-store.md). The plan line ("Worked out on this
  iPhone", D9) stays true.
- **Automatic on GitHub.** Workflows are Brad's; with his permission (2026-10-25) an
  agent added `.github/workflows/engine-release.yml` (engine-updates.md, R1, R3, N2): a
  build job with no secret (`npm ci --ignore-scripts`) decides only whether to upload
  the artifact; a `verify` job, with no repo code and no npm, takes the commit from the
  Deploy event, computes the bridge itself, checks the artifact, and fails if `main`'s
  engine inputs moved since, then writes the manifest, sha256s and every file changed
  since the commit the last release was built from into its run summary, for Brad to
  read before he approves; then a signing job in a separate `engine-signing`
  environment (Brad the required reviewer, `main` only, the `ci` key) checks the same
  artifact again, repeats the main-moved check, refuses a floor below `main`'s, signs it
  with openssl, and commits only the new files (plus an unsigned `built-from` record), refusing to lower or replace a newer release on `main`. Neither of the
  last two runs repo code. It was pushed from Brad's account
  (the workflow-integrity tripwire disables workflow files pushed by anyone else) on
  2026-10-25, and the secret was set on 2026-10-26, so the CI path is live; each release
  still needs his approval. **Open check:** the first Engine release after a Deploy on
  `main` proves the secret is the pinned `ci` key (its sign job derives the public key
  and compares it with `signing-keys.json`). If that check fails, Brad sets the secret
  again; if no run starts on its own, he runs Actions › Engine release on `main`.
- **Where the keys live (2026-10-26).** Three Ed25519 keys, public halves pinned in
  `ios/engine/signing-keys.json` and `EngineRelease.swift`. **daily** `519a8365b02da897`:
  the iMac's login Keychain (service `health-roadmap-engine-signing`, account `daily`),
  the new Mac's Keychain if Brad added it, and Brad's Passwords app. **cold**
  `9a415581b0a54dbd`: Passwords only. **ci** `d6a343128471bae8`: Passwords and the
  GitHub secret `ENGINE_SIGNING_KEY` in the `engine-signing` environment (`main` only,
  Brad the required reviewer). The key files in `~/.config/health-roadmap/` were deleted
  with `rm -P` on 2026-10-22; `engine-keygen.mjs` and `signing-key-guard.test.ts` still
  name those paths on purpose (keygen writes them; the guard checks only while they
  exist). No agent has seen a private key.
- **Revocation needs the repo public** (review R10). Phones read releases without a
  sign-in; if the repo goes private, no phone can fetch a release that raises the floor
  to kill a bad one. The fallback is an App Store update, whose newer bundled engine
  makes phones delete older downloads.
- **Prewarm is unverified** (review R9). iOS may prewarm the app before the user opens
  it; whether that launch counts as foreground for the trial is unchecked on a real
  iPhone (ios/launch-checklist.md).
- **Usage signal:** engine-load failures in crash reports (App Store Connect); the app
  sends nothing (D9). A version refused at launch is in the device log (no health value).
- **DEBUG only, compiled out of Release:** launch arguments `-EngineUpdateBaseURL` (a
  local server) and `-EngineUpdateTestKey` (a throwaway key), for the end-to-end check.

**Checked end to end, 2026-10-22,** in the simulator against a local server (DEBUG base
URL and a throwaway key): the first launch fetched the manifest, signature and bundle and
staged release 202610212108; the next launch ran it after its self-test ("running
downloaded engine 202610212108", marked proven); with one byte of the staged file flipped,
the next launch refused it (hashMismatch), marked it bad and ran the bundled engine. With the
trial held until the record is shown (confirmed by the plan only), release 202610212136's
mark stayed through the welcome screen and My data and cleared when My plan opened. With
My data confirming too, release 202610212154 was proven within six seconds of launch,
before Get started was tapped: the welcome screen is a full-screen cover, and My data
draws the record beneath it.

**Known gaps.** Only names and arities of doors are drift-checked; their JSON shapes
are described in the contract and pinned by the self-test and the app's own tests.

### D4 · Shared store logic moves into health-core (Brad, 2026-10-21)

Part of the sync logic is not in health-core. It lives in the web widget's
`widget-src/src/storage/roadmap-store.ts`: the erase-epoch arithmetic, the erased-rows
list (US-09 AC23), adopting another device's erase, saves that never overlap, and merging a
guest's data on cloud connect. Some clinical hint text sits in `InputPanel.tsx`. The app
needs all of it.

Proposal: move the parts with no browser in them into health-core, so both clients run the
same code and both get the over-the-air fixes. The web's speed does not change: it is the
same TypeScript in another folder. The alternative, a Swift copy, brings back the two-engine
problem D2 exists to avoid.

**Confirmed by Brad on 2026-10-21:** "the sync and erase logic should go into the shared
engine." His earlier speed objection is answered by measurement: it is the same TypeScript,
and moving it grew the web bundle (`health-plan-v2.js`) by about 2.1 KB, 1.1 KB gzipped,
on 871 KB (steps 1 to 5 of branch `claude/d4-engine-move` and their review fix); steps 6 to 8
added 1.8 KB more, 0.5 KB gzipped. The engine now holds the erase (`erase.ts`), the record
session with its save loop, re-read, erase order and erase guard (`record-session.ts`), the
re-read timing (`live-refresh.ts`, driven by `visible()`, `hidden()` and `pushed()`), the lift
on connect and the copy-down (`record-transfer.ts`), chat history (`chat-session.ts`), the
host interface the app implements (`record-host.ts`) and the storage self-test
(`storage-self-test.ts`). `engine-portability.test.ts` runs them in an empty JavaScript
context, as JavaScriptCore will. Still to move: the row-write rules (D4b). The My health
tab (`ios/engine/my-data.ts`) writes through health-core's `record-edits` directly when the
record is the phone's file, one pure edit per call. **When a cloud is connected (built
2026-10-21):** each edit runs `applyEdit` on the session's working copy and then
`RecordSession.edit` with the erase stamp the screen showed (`ios/engine/cloud.ts`
`cloudEdit`; Swift keeps the stamp in `RecordStore.source`, read as `cloudErase`), so it gets the save loop,
the merge on conflict and the erase guard. The phone-file path stays outside a session:
the device tier has one writer, and a session there would add a second copy of the file in
memory for no gain. Revisit when Apple Health import becomes a second writer (D6).

**The form's questions moved too (2026-10-21, US-25 AC8).** The medication, screening and
supplement questions (labels, hints, option lists, show-when rules and what each answer
writes) lived as JSX in `InputPanel.tsx`. Health-core builds the screening questions
and writes with `screeningForm` and `screeningWrites`. Since 2026-12-21 the guided medicine
form is retired. Both clients use record medicine rows and sheets. The engine saves
medicine edits through `saveRecordMedication`.

### D5 · Storage: on the phone by default, Dropbox or Google Drive optional (Brad, 2026-10-21)

- **Default: a file in the app's container**, with iOS Data Protection. Built 2026-10-21
  (`MyData/RecordFile.swift`): `Application Support/Record/health-roadmap.json`, the web's schema,
  written atomically, and only after the engine accepted the edit. Data protection is
  "until first unlock", Apple's default (the strictest class, which HealthKit uses, would
  fail when iOS pre-launches the app before the user unlocks; a read that fails still
  stays failed until the next launch). Brad kept this class, 2026-10-21.
  **Not in backups (Brad, 2026-10-21):** the `Record` folder is marked
  `isExcludedFromBackup`, which asks iOS to leave the record out of an iCloud backup
  (standard iCloud Backup is not end-to-end encrypted) or a computer backup. The mark is on
  the folder because every save replaces the file. The cost: a user who moves to a new
  phone without Dropbox or Drive sync starts empty, and the app's Settings says so. To check on a real
  iPhone: whether Quick Start (direct phone-to-phone transfer) also leaves it out. The
  install's `deviceId` lives beside the record, in the same left-out folder (`device-id`),
  so a phone restored from a backup gets a new id and never writes a shared cloud record as
  the old phone (it was in UserDefaults, which is backed up; moved 2026-10-21). If the mark cannot be set, the app does not start (it
  fails closed); Brad may prefer a read-only record instead. The first record is staged beside the file and moved into
  place, which fails if a file is already there; the next launch clears a staged file left behind (US-25 AC69a). A record the app cannot open or read,
  including JSON that fails health-core's record shape check, is kept as it is and never written over.
  Dates are always Gregorian and numbers are read by health-core's
  `parseLocalisedNumber`, whatever the phone's calendar and number format. Gotcha (2026-10-21): `URL.path()`
  percent-encodes, so the existence check on "Application Support" looked for
  "Application%20Support", missed the file, and a relaunch started an empty record over
  the user's data; the check uses `path(percentEncoded: false)`, and the store's tests run
  in a folder with a space in its name.
- **Dropbox:** OAuth with PKCE through `ASWebAuthenticationSession`, the same Dropbox app as
  the web (the `/Apps/Health Plan by Dr Brad` app folder), so the phone sees the web's file.
  The Dropbox app need not be installed. Tokens live in the Keychain, this-device-only
  (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`). Built 2026-10-21: app key
  `xf96vqvjotm5xhx` (the web's), redirect `db-xf96vqvjotm5xhx://2/token` (the Dropbox iOS
  SDK's convention), `token_access_type=offline`, no `scope` parameter (the web sends none
  either, so the token carries the app's registered scopes). The callback scheme is not
  registered in Info.plist: `ASWebAuthenticationSession` catches it itself, and a
  registered scheme would only let other apps and links open this app with a code.
- **Google Drive:** PKCE with an iOS client in the **same** Google Cloud project as the web,
  because `drive.file` only shows files the project created. No server token exchange.
  Built 2026-10-21; the iOS client exists (`CloudProvider.googleIOSClientId`, project
  687809032623), so a person can connect Google Drive on the iPhone. The redirect is the client's reversed id,
  `com.googleusercontent.apps.<id>:/oauth2redirect`. Scope `drive.file` only (the web also
  asks `openid email`, for server reminders the app does not use, D7). A grant without
  `drive.file` is refused at sign-in.
- **How sync runs (built 2026-10-21, US-25 AC11).** One cloud session at a time, health-core's
  own `RecordSession` over a `RecordHost` that `ios/engine/cloud.ts` builds: the store is the
  cloud through health-core's `DropboxAdapter`/`DriveAdapter`, re-made per access token
  (Swift refreshes the token; a 401 refreshes once and retries); the device mirror is the phone's
  own copy of the health record (`Record/health-roadmap.json`) through the natives, with the
  pending marker as a file beside it (`sync-pending`); the connected provider is a file
  there too (`sync-provider`), so a phone restored from a backup comes back unconnected,
  matching the Keychain's this-device-only tokens. First connect lifts the phone's record
  into the cloud (`liftDeviceCopy`, a merge). Launch and every return to the foreground
  re-read (`LiveRefresh.visible`), and a minute poll runs while on screen; going to the
  background flushes inside a background task. Disconnect flushes, merges the cloud down
  onto the phone (`copyCloudDown`), drops the tokens and goes back to the phone file; it
  does not revoke the token at Dropbox (the web does not either). A cloud that cannot be
  read at Disconnect does not stop it (the web stops a switch then): the phone already
  holds every edit made here, and the Sync screen says the newest changes from other
  devices may be missing. Before Disconnect closes anything it asks the engine about an erase
  made here (`cloudEraseHeld`, US-25 AC16i, AC35). The pending marker keeps the erase epoch,
  first failure time and delivery status for the connected provider and account. The optional
  argument to `pending` lets the engine read that state even without an open session; then the
  ask first tries to send the phone's copy as a first connect's lift does (`sendOwed`, under the
  device id of the last open), so a cloud that answers takes the erase at the tap. Each
  verified cloud save releases the erase it covers. Later edits keep their own pending generation.
  The marker file stays a plain number unless an erase is owed; then it is JSON, which an older
  app reads as generation 1 (pending). A clear with no save behind it (a stale marker with no
  phone copy, or a phone copy that cannot be read) drops the erase with the marker: the phone holds
  no copy that could carry it, so Disconnect goes ahead as before (owner, 2026-12-13).
  An engine on an older app gets no answer from the argument and holds the erase in its session only.
  The Sync screen asks it at the tap, then the
  Disconnect row itself becomes the ordinary confirm or, when the engine says the erase never
  reached the cloud, a question in its place, whose yes asks the engine again before going on.
  No pop-up: the row shows its state (`DisconnectAsk`), so nothing waits on a presentation.
  A switch asks the same way (AC36): its row rides the same union, each case naming what it is
  for (Disconnect, or a switch to a named cloud), so on Sync one row asks at a time; the welcome
  sheet's switch row keeps its own copy of the union. Erase from another device arrives through the merge (the higher
  `eraseEpoch` wins), and `RecordSession`'s erase guard refuses an edit typed against the
  pre-erase screen.
- **The phone keeps a copy while connected (decision, 2026-10-21, cloud sync build).** The
  web keeps nothing locally on a cloud except a failed save. The app does more, for two
  reasons: it must open with the user's data when there is no network, and an edit must
  survive the app being killed in the 800 ms before its save. So every edit is merged into
  the phone file and marks it pending before the save goes up (write-ahead); a successful
  save clears the marker (the session's own rule); every re-read or open that brings
  something in is merged into the phone file without the marker. A launch that cannot reach
  the cloud shows the phone copy, takes edits there (marking them pending), and the next
  open merges them up. All of it is health-core's merge, so rows are never lost and an
  erase still wins. Cost: the phone file holds the record while connected, under the same
  protection and backup exclusion as before. Brad may prefer the web's leaner rule.
- **Review fixes (2026-10-21, Codex R1-R6 and Opus adversary A3-A10).** Edit sheets pin the
  erase and the units they opened on (`MyData/RecordPin.swift`, `RecordStore.Screen`); the
  engine's `cloudEdit` refuses a value typed in units another device has since changed, and
  `RecordSession.refuses` refuses one typed before a remote erase. `cloudEdit` merges the edit
  into the phone's file synchronously and refuses it if the phone cannot write it, so
  "saved" is true on the phone before the save goes up. CloudSync tracks its session
  explicitly (`recordOpen`); a failed reopen falls back to the phone's file; a generation
  number makes a Disconnect beat an open still in flight; edits that land while the cloud
  opens make the open run again so the session merges them. Every re-read reports to Swift
  (`synced` or `failed` with its kind). A 403 whose reason is a rate limit is a retry, not a
  sign-in. The account a sign-in belongs to is kept (`sync-account`); signing in again as
  another account is refused, because merging would put one person's record into
  another's: the user disconnects first, then connects the other account (a fresh connect
  then lifts the phone's record, as any first connect does; once a connection has finished here,
  only into the same record, US-25 AC87, below). Connecting a different cloud
  while an open is in flight is refused once the sign-in returns, before any token or file
  is kept (US-25 AC11j, review of PR 1281, 2026-11-11): the open is single-flight, so the
  connect would join the other cloud's open and leave the cloud on file naming one cloud
  while the open session is the other's, with the new cloud's first-connect merge never run.
  The cloud on file must match the open session. Signing in again to the same cloud joins its
  open. The survey's S3 `CloudConnection` union will make the mismatch unrepresentable.
  Since 2026-11-12 (US-25 AC11l, review of PR 1328) the rule is wider and that check is gone:
  a different cloud is refused whenever one is connected, in any state ("Disconnect from Google
  Drive first, then connect Dropbox."); S3's union will make it true by construction and delete it.
  It runs before the sign-in shows (the post-sign-in check is a backstop for races), and the welcome sheet at failed offers only "Sign in to <cloud> again" and, since S3 PR 3, a "Switch to <cloud>" row for each other cloud (US-54 AC2d; it was "Use a different cloud", a Disconnect).
  A sign-in carries the connection generation it began under: one returning after a Disconnect moved it is dropped before anything is kept (US-25 AC11l).
  Connect errors show in the screen's alert, not the row's, since the welcome sheet hides its
  rows while a record opens. After a Disconnect,
  `sync-history` remembers the cloud, and the words say a copy stays there. The background
  save has an expiration handler. Drive runs through the shim in Node against a fake
  Drive (`cloud.test.ts`), so its path is tested before the iOS client id exists.
  Re-check fixes, same day (F1-F7): each engine session has a number, carried on every
  event; Swift acts only on the session it shows. An open that finishes after a newer open
  or a close began closes itself and rejects ("superseded"), so two racing opens never
  orphan a session. "Synced" is said only when the pending marker is clear. A unit change
  refuses only edits whose number is in units (a value, a correction, a height). ~~A
  refusal re-pins the sheet so a corrected retry saves~~ (reversed by the second re-check:
  the sheet still showed the old unit and kept the typed number, so a second Save stored
  it in the new units). A refused sheet now keeps refusing until it closes, and says
  "Close this and enter the value again". After three opens interrupted by
  edits, the last session is closed and the app says why. Disconnect's copy-down reports
  only a real copy. Drive's storageQuotaExceeded says the Drive is full; dailyLimitExceeded
  retries.
  Second re-check (Codex, same day): an open takes its number before any await, so the
  order of the calls decides which open wins, never the order their awaits finish in.
  "Synced" has one rule (`CloudConnection.status`; `CloudSync.settled` before S3): the pending marker is clear. The marker is
  set before every edit is taken and cleared by the session only when a save has landed
  and verified, and the engine says 'synced' at that moment; until then the app says
  "Saving…", on open, after a write and after Sync now. A re-read says 'synced' only when
  the cloud answered a read of the record; a skipped one says nothing (US-34 AC12a).
- **The connection is one state (survey S3 PR 1, 2026-11-12, US-25 AC11m).** CloudSync kept its
  mode in side-by-side pieces: a stored status, the shown session, a generation, `openingFor`,
  `editsWhileOpening` and held news. They are now one union, `CloudConnection`
  (`Sync/CloudConnection.swift`): phone, closed, opening, open, closing. Each case but phone names
  its cloud, and each carries the attempt it is under. A pure `transition(state, event)`, a switch
  on the event then the state with no default arm, is the only change, and returns the effects
  CloudSync runs (keep, open, close the session, show the phone). The provider, the status
  (`CloudConnection.status`, the one place it is worked out), the open session, and the store's
  pending marker and account are read from the state. Why: every race the reviews found was a
  pair of these pieces disagreeing; each now maps to a cell that drops or refuses it. Every async
  result names its attempt and is dropped once it ended; a sign-in names its connection
  (`connectedAt`), so a reopen keeps it and a Disconnect voids it. The AC11l guard, the
  generation checks and the held-news dictionaries are gone: the cells refuse a different cloud
  in closed, opening and open, and closing refuses any connect while it keeps the cloud named
  ("Disconnecting…"), which closes S22. A same-cloud sign-in during its open restarts the open
  under the new tokens, since the old one may already have asked with the revoked grant. The
  state equals what a relaunch reads: a connect keeps the tokens first and writes the provider
  file last, and a failed keep removes what it kept; `sync-first-connect`, written just before
  the provider file and removed once the first open lands, keeps a first connect first across a
  relaunch (US-25 AC85), rather than a pending marker, which would merge without the lift; Disconnect copies
  down, then removes the provider file first, the decision, then the rest as cleanup, which a launch with no provider
  file finishes. A provider file that will not go leaves the connection exactly as it was and
  says "Couldn't disconnect from <cloud>. Try again." A late `opened` is only dropped, not
  closed: the engine has already closed its session, since any newer open or close supersedes
  it (cloud.ts); the one case with no newer engine call, a failed keep, closes the session
  itself. An effect runs after the step that decided it (after the store's handover, say), so
  each open or close names its attempt and is skipped once the connection moved on (review R1).
  A second Disconnect while one closes is a table cell that closes nothing; each Disconnect
  step after an await checks its attempt (Codex C1). The account file stays until the Keychain
  has deleted every cloud's tokens, so launch cleanup retries from it (C2). Disconnect and a
  failed first connect delete every cloud's tokens, and a connect deletes every other cloud's,
  never its own: one cloud at a time, so a token a refused delete left never outlives the next
  cloud (round 2). A sign-in voided by a
  Disconnect is dropped before any refusal is worded (C3). A failed copy-down never stops
  Disconnect (owner): nothing is lost and the existing words show.
  The same record (2026-12-31, US-25 AC87): with `sync-history` on file, a first connect passes
  `sameRecordOnly`, and `liftDeviceCopy` checks inside the merge, so a retry after a conflict checks
  the copy it read. With the flag a lift that fails stops the open, since the session's own open
  would merge a pending phone copy unchecked. A refusal is a cloud reason (`different-record`), not a
  new state: `CloudSync.open` removes the provider file, then sends `keepFailed`, whose row ends at
  phone. `run` hands the refusal back so `connect` throws it into the alerts already there. Its words
  come from the engine: `message`, and `switchMessage` for a refused switch (2027-01-01).
  PR 2 (2026-11-12, US-25 AC16e): "an erase is running" has one source, `DataEraser.phase`.
  CloudSync's own `erasing` flag is gone; it was set only during the cloud erase's engine call,
  so a phone-only erase left Connect live (a first connect could lift a half-erased record) and a
  cloud erase left Connect and Disconnect live through its last steps. CloudSync now reads
  `eraseRunning()`, a closure set only by `CloudSync.waitsFor(eraser)`, which DataEraser's init
  calls (it takes `sync`, so no app or test can build an eraser and forget the wiring; owner's
  ruling, option d); it is read at each decision, never kept, and an
  @Observable read through it redraws Sync's rows. An erase begun with no shown session (opening,
  closed, closing) is refused and erases nothing (pinned).
  PR 3 (2026-11-12, US-25 AC11n, lead S24): switching clouds is one step, as on the web. Sync's
  connected branch and the welcome sheet at failed show a "Switch to <cloud>" row per other
  configured cloud (`SwitchCloudRow`), with a confirmation that names the cloud the record is in,
  read when the confirm shows (in the list since AC36, no longer a dialog); with no session open it promises no copy, read from `recordOpen`, the
  fact that makes the engine answer 'none' (review R2). The sign-in session is read by the screen,
  which stays while the Disconnect drops the row (R1). `CloudSync.switchTo` is Disconnect, then connect, with no await
  between the Disconnect's end and connect's `signInStarted`, so no erase or connect slips in; it
  adds no state and the table is unchanged (the design page's `switchRequested`/`closing(then:)`
  was dropped as unnecessary). Why the composition: every existing cell (the erase gate, a second
  Disconnect while closing, a sign-in voided by the Disconnect) already covers each half. Owner
  D1 (a): a switch stops when the copy-down could not reach the cloud with a session open, or the
  engine threw; the old cloud stays connected (the existing `closeFailed` and reopen) and no
  sign-in starts. A plain Disconnect still never stops. For this `HealthEngine.cloudClose` returns
  the engine's answer (`CloudClose`), not a Bool. A sign-in cancelled or failed after the
  Disconnect ends on the phone with the record whole and no tokens (web parity); the row says
  "<old> is disconnected and <new> did not connect. Your record is on this iPhone only." Owner D2:
  "Disconnect from <cloud> first, then connect <other>." stays as the race backstop's cell.
  Web twin: the picker already switches in one step (connect.ts prepareSwitch); its wording that
  the old copy stays is lead A12.
- **Not yet:** a push change signal. The web's Dropbox long-poll and Drive changes feed
  live in `widget-src/`, not health-core; moving them in would give the app push for free
  (US-34). Until then the app polls each minute while on screen.
- **Documents (US-52 AC13d, 2026-10-22):** the app files letters and lab originals
  through health-core's `saveDocuments`, the web's one path, with the shared adapters
  built `{ documents: 'write' }`. The rows commit like any cloud edit (phone copy and
  pending marker, then `RecordSession.edit` with the erase), one save at a time. Swift
  hashes each original with CryptoKit as it reads it (JavaScriptCore has no
  `crypto.subtle`); the engine takes that hash as the row's `contentHash`. The original
  stored at Save is the held bytes that were read and reviewed; nothing hashes them again. On Drive the originals go to the folder that holds the record, so
  web and phone share one archive. The app never reads an original back yet.
- **Not the iOS Files picker.** File Provider writes have no version check, which breaks
  US-10 AC4 (two overlapping saves must keep both rows).
- **iCloud: open.** A website cannot read iCloud Drive, so an iCloud user could not use
  the website (CloudKit JS would need its own sign-in and work). App Review has also restricted
  health data in iCloud (guideline 5.1.3). Brad is checking. Same question for iOS device
  backups: decided, the record is excluded (above).
- **Erase (US-11)** runs as on the web, and also deletes the samples this app wrote to
  Apple Health and cancels its notifications. A phone that takes in an erase made on another
  device does the same.
  **Built 2026-10-21 (US-25 AC16)**, with "Export my record" beside it. Decisions taken
  while Brad slept, for him to revisit:
  - **One engine erase per mode.** No cloud: the phone's file through health-core's
    `buildErasedFile` (`ios/engine/erase.ts`; the stored record and the working copy are the
    same file, and there is no device mirror). A cloud open: `RecordSession.deleteAllData`
    (`cloudErase`), so the cloud file keeps the erase and the web's guard applies. A cloud
    connected but not open: refused, as the web refuses in its on-device fallback.
  - **An unreadable phone record refuses the erase, unless the person confirms removing it
    (2026-12-13, US-25 AC68, lead H122, owner-approved).** The web's guest erase replaces a record
    it cannot read with the erased record, at the revision it found unreadable (US-11 AC9); the
    app has no working copy then, so an ordinary erase never writes over it (US-25 AC4). A
    phone-only file the engine calls `invalid-record` (or bytes that are not text) gets its own
    question instead: `DataEraser.Phase.confirmingLocal` holds the file's SHA-256 digest, and the
    confirmed step (`HealthEngine.readForErase`, in the store's line) checks the bytes, the
    classification and that no cloud is linked again before a fresh record replaces the file. Why
    a fresh record (epoch 0) and not the engine's erased one: an erase with no readable record has
    no rows to list, and a raised epoch with an empty list would carry a claim into a cloud merge
    that no one designed; the question says cloud copies may return instead. A newer app's record
    keeps its refusal: `ios/engine/erase.ts` reads the raw `schemaVersion` before calling a row
    failure uninterpretable. A storage failure, an engine fault or a cloud connection refuses.
  - **After a cloud erase the phone copy is the erased record**, not absent: the session wipes
    the pre-erase copy and the pending marker, then the erased record goes in its place, so an
    offline launch opens on it, as every other cloud change reaches the phone copy.
  - **Chat history** (a phone-only file) is tombstoned by the engine's `ChatSession.eraseAll`
    and written only when that step ran. A file the erase cannot read (not text, or not a chat
    file) is removed, in either erase, so History works again (2026-12-13, US-52 AC27); before, it
    was left and the words said so. Only an erase removes it. With a cloud open, the `chat-history.json` the
    website saved there is tombstoned first, by `ChatSession` on the cloud host, as the web's
    erase does (2026-10-22). The cloud chat erase also writes an erase mark (US-11 AC2h); the
    phone's own chat file gets none. It is best effort and reported on its own (`cloudChatErased`):
    a corrupt file or a newer website's schema never blocks the phone's chat erase
    (adversary R1). The confirmation names the website's chat in the cloud, and the result
    says whether it is gone or still there (R2): a provider that did not answer gets "Try
    again"; a file the app cannot read gets the way out, delete it on the website or in the
    cloud (M1). A refusal after the chat step names what was deleted (L1). Its writes send
    no sync status (R3).
  - **Another device's erase reaches the phone's chat history (2026-12-18, US-25 AC79).** The
    chat file keeps the record it was last counted at, source and eraseEpoch, in
    `chat-erase-count.json` beside it; the source is the store's account-scoped `recordSource`
    (the key Apple Health's erase gate uses). RootView hands `ChatHistoryStore.followErase` the
    record shown (`ShownRecord`) and the provider a Disconnect copied down from at launch and at
    each record change, never while `holdsRemoteErases`; the pure `ChatErase.due` decides: the
    same source at a higher epoch erases; the phone's copy of the counted cloud (`copiedFrom`, as
    the questions read it, S71) is compared as that record, so an erase the Disconnect brought
    down erases; a source not yet counted (first launch, connect, switch, another account) only
    takes the count; nothing open does nothing. A switch copies down too and starts the new sign-in at once,
    so its erase is followed only if the copy is drawn before the new cloud opens. The erase is the engine's phone-erase door run for its chat step alone
    (handed a new record, whose erased copy is dropped; no bridge change), then `writeErased`;
    the count moves only once the write held. All of it is one engine step, in line with a
    reply's save. After this phone's own erase the first look erases the tombstoned file again,
    which changes nothing a person can see. An erase the engine cannot draw is followed once drawn.
  - **A reply asked before any erase began is never saved (2026-12-18, US-11 AC2h).**
    `DataEraser.erase` calls `ChatHistoryStore.eraseBegan()` before its first step, as the web's
    `deleteUserData` does, so an erase refused before its chat step still drops the reply.
  - **Units are kept** (a setting; the web keeps its unit preference through an erase), the
    welcome flag and the AI consent are kept, the sync connection is kept.
  - **Reminders** on the phone need no step of their own: the opt-in ends when the epoch moves (D7).
    The web's **email reminders** the record had opted into get one step on a cloud erase
    (2026-12-18, US-25 AC16c): `cloudErase`'s answer names their tokens (`cancel`, from health-core's
    `toCancel`, only when the erase stands, a held one included, as the web's), and
    `DataEraser.cancelEmailReminders` sends them once to `POST /api/app/v1/reminders-cancel`
    (`ReminderCancelClient`) inside a background task. No retry, no new state, and no words change:
    a failure is not shown. A phone-only erase sends nothing: its rows came from a cloud record
    copied down on disconnect, which may still stand with the person's consent on the web. The
    server empties each schedule; the row stays until the cron's `purgeTombstones` deletes rows
    emptied over 90 days ago (deleting it at once needs the Google proof the app lacks). The call
    spends a chat unit, so a phone at its daily chat limit is refused and the emails go on.
  - **Apple Health** (merged in the same evening; disconnect 2026-11-11, D6): after the record
    erase, `AppleHealthSync.erased` disconnects Health and resets every import anchor, then
    deletes every sample this app wrote (HealthKit's source predicate, kinds it may write) and
    clears `HealthSyncMemory`'s written versions. Another device's erase disconnects the same
    way and deletes only the sync ids that memory lists (`deleteSamples(syncIds:)`). A refused
    delete never undoes the record erase; the words say so. Not checked on a real iPhone.
  - **Export** is the record as shown (`store.recordJSON`) through the share sheet, written by
    the share sheet itself (`RecordExport`, a `DataRepresentation`), so the app keeps no
    stray copy. The website has no "load a file" flow; that would be a web feature.
  - **The erase machine is the phone's own, held to the web's table where they share a step
    (2026-12-17, untangle move 3, US-16 AC2f, US-25 AC16d).** `DataEraser.transition` owns the
    erase and the life of its words (the Delete page, RootView, the local-removal question);
    health-core's `erase-machine.ts` owns the erase and which erase the web's screen shows. Only the
    lifecycle is common: `EraseMachineTableTests` replays the table's 75 `own-start`, `own-end` and
    `own-failed` rows (of 315) against the production transition, by phase and said outcome only,
    plus `.notSent` and sheet-closed variants, and fails on a changed table (hash, also checked in
    CI by erase-machine-cases.test.ts) or a changed row count. The other 240 rows (first read,
    arrivals, reads, commits, refused saves, failed reads) are work RecordStore, CloudSync and
    RootView do, not this machine; the test's comment says where. No engine door: the phone's
    phases (confirmation, held words) have no web twin, so one machine would still need them.

**On a real iPhone, 2026-10-22** (Brad's iPhone 15 Pro Max, iOS 27.0.1, driven through iPhone
Mirroring): Dropbox connected, synced and merged the website's lab values into the phone's record
(`health-roadmap.json` updated in Dropbox at the first sync); disconnecting and connecting Google
Drive carried the same 57 KB record into Drive › Health Plan by Dr Brad. Google refused the
Workspace password (brad@microvitamin.com) while "Try another way" signed in: the Workspace allows
any third-party app (Admin console › API controls), so the likely cause is a stale autofilled
password, not the app. The connect screens now show how sync works (`Sync/SyncDiagram.swift`,
US-25 AC11i): the person's cloud above this iPhone and the website, silver data flowing both ways,
no line to Dr Brad's server; still under Reduce Motion, capped at 30 frames a second.

**US-82, always on since 2026-12-24: the Dropbox Inbox.** Two optional doors, so the bridge id stays. `inboxStart` hands the
engine one port (the list file, hashing, sending a file, the account, the review's files); `inboxRunJson` runs a step and
answers what to draw, every word included (`ios/engine/inbox.ts`, `inbox-device.ts`).
- *One permission, `profile.inbox`.* The engine writes it as a normal edit: the pending phone copy, then the cloud. The app
  keeps no copy; the engine sends `changed` after its own edit so the store holds it too. It answers `agreed` from the Upload labs consent, which the engine asks for only on a record never erased.
- *When it runs.* `auto` runs when a cloud record opens and on each return to the foreground. The Settings switch sends `open`
  and `off`, and shows `view.message` under it.
- *The question.* When `view.ask` comes with the switch on, My health opens `consent` as a sheet, once per app open. It waits
  while another tab or page shows, or a sheet, an alert, a cover, the tour, typing or a check is under way. After the switch in Settings it opens there, and
  the switch stays off until the answer. Agree sends `enable`. Not now and a swipe send `off`. It is one case of
  `MyDataView.Presented`, so nothing opens over it.
- *Stop sharing* withdraws the Upload labs consent and turns the Inbox off. The app keeps `inbox.owesOff` in its settings (a
  flag, no health data) until the view shows the switch off. While it is owed, `off` goes before any other command, and
  nothing is listed or read. Agreeing to the question or to Upload labs again, and Delete all my data, clear it. Disconnect keeps it, so a no still
  owed goes first when a cloud connects again.
- The rules, the order of steps and the end of a read are health-core's, shared with the website. Swift decides nothing.
- `clearOffFileData` deletes a list kept under an earlier erase, local or remote, and throws until it is gone, so the
  session tries again. An app without the port keeps no list and runs as before.
- Closing the cloud closes an open review and keeps the list for the next open.
- *The app's side* (`HealthRoadmap/Inbox/`). `InboxPort` answers the engine on its queue: a file's raw outcome goes back, never
  a verdict. `Inbox` holds what the screens draw. Answers carry the engine's stamp, so a late one never replaces a newer one.
- *Folder listing, Inbox only* (`Engine/InboxFence.swift`; this reverses the 2026-10-25 decision below for one folder). The fence
  allows `list_folder`, `list_folder/continue` and `create_folder_v2`, and Swift sends a body it built itself: `/Inbox`, or a
  cursor from a listing it allowed, for the same account and cloud session, held in memory.
  Since 2026-12-26 the app answers `folders` and allows a recursive listing rooted at `/Inbox`, or a shallow one.
  Without that flag the engine requests a shallow listing so installed apps keep working after an engine update.
- *The list* is `Record/inbox.json`, protected and kept out of backups as the record is. Disconnect and a switch delete it, checked,
  before the provider file, and stop if they cannot. Connect, a launch with no cloud and Delete all my data delete it too.
- *A review ends once*: the sheet's state is read before teardown, sent, and sent again before the next command if that failed. A
  swipe down is Close, which keeps the results.
- *The line above the plan* changes only when no sheet, alert, tour or typing is up, so nothing moves under a finger.

### D6 · Apple Health (Brad, 2026-10-21, import deletions ignored)

**Reading.** Vitals HealthKit models (weight, height, waist, blood pressure, glucose; the
exact list matched to `types.ts` in the spike).

- Each sample becomes an appended row with `source: apple_health` and its HealthKit UUID as
  `externalId` (the field exists, roadmap-file.ts). Dedup checks ALL rows, entered-in-error
  included, so a sample is never imported twice.
- The importer only fills an empty (metric, day) slot or corrects a slot whose active row
  came from Apple Health. It never supersedes a value a person typed or corrected,
  except a blood pressure in the crisis range (US-25 AC13j).
  Otherwise a scale re-sync would undo a user's correction every time.
- **A sample deleted in the Health app is ignored.** The row stays. The record is
  append-only. The app never removes a value by itself. A person can mark one as entered in error (US-04 AC12).
- *Superseded 2026-11-11 (Brad's yes):* after taking in an erase, the importer skips
  samples older than the erase. The import anchor is kept outside the record.
- **An erase disconnects Apple Health (Brad 2026-11-11; US-72 AC10).** A local
  erase, or a newer erase taken in from another device on the same record source, disconnects
  Health and resets every import anchor, vitals and lab results alike. The first open of a
  record (a new cloud included) adopts its erase as seen and never disconnects. One stored
  value holds the erase seen and its source; a pure gate decides keep, disconnect or adopt.
  Order on a local erase: the record mark, the erase, then the disconnect. Connect reads
  everything from the start; the importers keep no erase rule. Anchors stay outside the record.
- Merge orders rows by when they were written, not when they were measured. Rules such as
  "the latest reading of the day wins across devices" would need the sample time in the
  record and a merge change: merge-class work, adversary plus Codex.

**Built 2026-10-21 (engine).** The rules above are health-core code, so Swift only reads
HealthKit and hands readings over: `device-import.ts` (`importDeviceSamples`, the My health
edit `appleHealth`) and `device-export.ts` (`deviceWrites`, the door `healthWritesJson`).
Decisions made building it (agent, 2026-10-21; Brad to confirm):
- **The row's `recordedAt` is the reading's real instant with the UTC offset of where it
  was taken** (`2026-10-21T08:30:00.000+13:00`), in the zone HealthKit recorded
  (`HKMetadataKeyTimeZone`), else the phone's. `dayOf` gives the day the person lived
  there; the web shows it as a moment (`formatShortDate` treats only `T00:00:00Z` as a day),
  so a viewer in another zone may see the neighbouring date. Within a day the latest
  reading wins, compared as instants: a later reading replaces an earlier Apple Health row
  (a correction with its own `recordedAt`, same day), an earlier one is skipped. Without
  the time, the winner would depend on arrival order and a full re-import could swap it.
  First built as wall-clock time labelled Z; the adversary review found the web showed it
  on the wrong day, so it fell before any real data (2026-10-21).
- **A blood pressure lands whole or not at all.** Its halves carry the correlation's id
  (`pairId`); a pair with a half refused (out of range, a typed half unless US-25 AC13j lets the
  pair stand, a later reading) or
  missing (Health shows only the half the person allowed) lands neither.
- **Across devices** the merge follows the same order as the import (US-25 AC13j, 2026-12-30),
  whatever was written first: an imported blood pressure in the crisis range that nobody corrected,
  then a typed value, then any other reading. Between two readings it keeps the newest-written, so a
  later-written earlier reading can stay active. The write
  version (below) has the same limit: when a merge picks another device's correction with a
  shorter chain, its version does not rise, so Health keeps the old value. Fixing these is
  merge-class work for the cloud-sync slice (adversary plus Codex); a version of (chain
  length, write time) or a lamport clock would rise across both.
- **"Not yet happened" compares instants**, with five minutes for a device clock running
  ahead: a reading's day is the day where it was taken, which in a zone ahead of the phone's
  is already the phone's tomorrow (fix-scoped re-check, 2026-10-21).
- **Blood pressure is observed as its two halves** (2026-11-02): Apple refuses `HKCorrelationType` for background
  delivery, so `observe` registers the systolic and diastolic quantity types; the import still reads the correlation.
  One reading fires both observers, and `refresh` folds the second into the running import.
- **Height** is the profile's: Apple Health fills an empty height and never replaces one.
  It is not written back: the profile has no source, so an imported height would echo.
- **Blood glucose is not read.** It is a catalogue lab value, and lab rows have no
  `externalId` to dedup on; it waits for the Health Records work. HbA1c has no HealthKit
  quantity type.
- **Blood pressure** is written as one correlation per day, both halves present, keyed by
  the systolic chain's root; a day with an imported half is not written.
- **The write version is the correction chain's length** (the sum of both chains for a
  blood pressure), not a clock: a phone clock set back would otherwise give a correction a
  lower version, and Health would keep the old value (Codex review 2026-10-21).
- **Nothing the save path would refuse is written** (US-25 AC14b, break-it pass 2026-10-31):
  `deviceWrites` skips a row that fails `measurementValueFault`, the check typed values and
  imports already pass, so the ranges stay in health-core and Swift holds no copy. Skipped,
  never clamped: a clamped number would be a value the person never entered. A blood
  pressure the wrong way up (`pressureInverted`, US-02 AC8) is skipped too, both halves.
  When the newest version of a value turns bad, nothing is written for it, so Health keeps
  the earlier sample: skipped, never clamped or deleted. A record with
  thousands of typed days still writes each once on first connect; the per-version memory
  keeps later launches from writing them again.

**Built 2026-10-21 (app).** `HealthRoadmap/Health/`: `HealthKitClient` is the only file that
touches HealthKit (types, SI units, anchored queries, observer queries, saves), behind the
`HealthStoreClient` protocol so the tests run on a fake. `AppleHealthSync` keeps its state
on the main actor and awaits HealthKit and the engine. An import and a typed save never
overlap because an import goes through `RecordStore.applyNow`, in the store's one ordered
line (`chain`), not because of the main actor; a refresh asked for during one loops once more. Its decisions:
- **An import takes the typed values' path** (`RecordStore.applyNow`, 2026-10-21, after the
  merge with cloud sync): in the cloud it goes through `cloudEdit`, so the session's save
  loop, merge and erase guard apply. It is checked against the erase and units shown at
  that moment, not a sheet's pin (D5's sheet rule; an import is not a sheet). A refusal
  asks cloud sync to re-read and tries once more; a second keeps the anchor. A batch that
  changes nothing is not saved, on the phone or in the cloud (`cloudEdit` returns early).
- **Anchors and the written versions live in UserDefaults** (`HealthSyncMemory`), not the
  record: they are this phone's bookkeeping. An anchor moves only after the record holding
  that batch is on disk; a refused or failed save reads the batch again.
- **No anchor is kept until a kind has given a whole reading** (for blood pressure, both
  halves). iOS answers a refused read with an empty result, not an error; keeping that
  anchor would skip every older reading once the person allows it in Settings (found on the
  simulator 2026-10-21). Limits: a read turned off and on again later misses what arrived
  while it was off; a kind holding only our own samples re-reads its history each time
  (cost only); a reading the engine skips (out of range, or timed ahead of the phone) is not
  offered again; and once blood pressure has an anchor, readings that arrive while the
  person has turned one half off are refused as half pairs and not offered again.
  Simulator gotcha: versions written before the chain-length rule were milliseconds, so a
  simulator that ran an earlier build needs the app deleted before testing corrections.
- **Our own samples are never read back:** our bundle id, or our `healthroadmap:` sync
  identifier prefix (a sample our app wrote on the person's other iPhone, synced by Health).
- **Locked phone:** HealthKit's `errorDatabaseInaccessible` becomes "waiting for unlock";
  the anchor stays, and the next unlock (`protectedDataDidBecomeAvailable`) or return to
  the foreground retries. Observer queries with background delivery wake the app for new
  data; iOS is told the work is done only after the import saved (a refresh asked for
  during one waits for it).
- **Writes**: once per (sync id, version); a kind the person did not allow is skipped; one
  that Health refuses is retried next time and does not hold back the others. A typed
  value has a day, not a time, so Health gets noon of that day, or now if noon has not
  come. Height is read, never written, and the sheet does not ask to write it.
- **Blood pressure on the simulator (iOS 26.5): not checkable.** The app asks for both
  halves (HealthKit's log: "Requesting prompting authorization to share (…BloodPressure
  Diastolic…Systolic)"), but the simulator's permission sheet leaves them out ("Ordered
  read" lists only height, waist and weight), so blood pressure is neither read nor
  written there. Weight in and waist out were checked; blood pressure needs a real iPhone.
- **Erase (D5, US-25 AC16) deletes our samples from Health** (built 2026-10-21): every
  sample whose source is this app, which is every `healthroadmap:` sync id, and clears
  `HealthSyncMemory`'s written versions. Checked against a fake store only.

**Entitlement.** `ios/HealthRoadmap.entitlements` (HealthKit, with background delivery, and
`com.apple.developer.healthkit.access` = `health-records` since US-72) is set as
`CODE_SIGN_ENTITLEMENTS`; the purpose strings are `INFOPLIST_KEY_NSHealthShareUsageDescription`,
`...UpdateUsageDescription` and `...NSHealthClinicalHealthRecordsShareUsageDescription`. The simulator
build signs it locally with no team. **For Brad, once the Apple Developer team exists:** set
the team in Xcode (Signing & Capabilities), confirm the App ID `com.drstanfield.healthroadmap`
has the HealthKit capability (Xcode adds it when signing automatically), and test the
background delivery and blood pressure both ways on a real iPhone: the simulator shows
neither. App Store Connect's privacy answers must list Health data (read and written, not
linked to tracking, kept on the device), the review notes should say why the app reads
Health, and a HealthKit app needs a privacy policy URL. The read purpose string says the
values go only into the person's record, on the iPhone or in the Dropbox or Google Drive
they connect (changed at the cloud-sync merge, 2026-10-21). Health values reaching chat, as
part of the record's summary, are a guideline 5.1.3 disclosure question for the chat consent. Whether a device backup counts as "iCloud"
under 5.1.3 is the D5 backup question, still open.

**For Brad: Health Records (US-72).** In Xcode, target HealthRoadmap, Signing & Capabilities,
HealthKit: tick **Clinical Health Records** (it writes the `health-records` value already in
the entitlements file; Xcode then updates the App ID on the developer portal when signing
automatically). Then archive and upload as usual. App Store Connect: the privacy answers add
health records (read, not linked to tracking, kept on the device or the person's cloud), the
privacy policy says so, and the review notes say why the app reads lab results (the plan's
suggestions) and that the import sends nothing to Brad's server: the results stay in the
person's record, and go with a chat question only when the person uses the chat (US-72 AC11;
the purpose string says so). **Not confirmed (no developer
account access from here):** whether the App ID shows a separate Clinical Health Records
switch on developer.apple.com, whether Apple asks for any request or approval before a
health-records build is accepted, and whether an existing provisioning profile must be
regenerated by hand. Ship it in its own build, so a rejection holds back nothing else.

**Medicines from Health Records (US-78, held through step 7 of the
[design](../docs/drafts/health-records-medicines.md)).** Health-core separates provider
versions from plan answers. Only eligible orders start taking offers. Confirmed answers
use the same `saveRecordMedication` as typing. Both clients draw kind, status and
labelled dates from health-core. The provider fields stay unchanged.

- Where Health Records works, Connect adds read-only `.medicationRecord` beside lab results.
  The clinical types share one permission queue. A request joins Connect or a pending clinical
  request covering its types. Other requests wait so sheets cannot overlap. Foreground
  checks each unasked type separately. Remember a due sheet even if closed, since Health
  can keep reporting it due. Observers, background delivery and unlock use refresh and
  never ask. Actual resource shapes and background delivery need a device check.
- `readRecords` takes the same `labTurn` for both anchored queries. Swift passes the
  source bundle id, resource type, FHIR version and JSON through unchanged. A manual medicine
  import reads from the start, even disconnected. `MedicationImport.transition` owns the
  summary. The shared Apple Health page includes medicines only with all five doors.
  It joins any running import immediately. Each history with a new non-withdrawn version counts once. Withdrawals alone show "Updated your medicines from Health Records."
  Otherwise an unread item or error fails, repeats mean up to date, and an empty query means nothing found. Health hides read refusal.
  A tap leaves both anchors alone and its revision alone starts no sync. Automatic
  reads never post to the summary. No provider text or counts go to telemetry or errors.
- `MedicationMemory` keeps the ask date and cursor on this phone, separate from labs.
  A medicine cursor alone proves access. Advance it with its parser version after
  an automatic batch saves, even with unread items. An empty query advances an existing cursor only. A locked phone, failed save or missing door retains the cursor and version.
  An engine refusal skips medicines without advancing memory or blocking typed writes. A phone write failure fails the pass.
  A different `medicationRecordsRulesJson` version (initially 1) forces a full read.
  Bump for parser coverage only. Recognition runs on stored evidence.
  Count missing FHIR resources as unread and continue through typed writes. A full
  read replaces the incomplete flag, clearing it even on an empty result. Incremental
  reads can set the flag but cannot clear it. While set, withhold only stop questions.
  Readable orders can still prompt taking offers. Following an erase clears the flag
  even when disconnected. An erase disconnect resets the cursor and keeps the ask date.
  Only Connect or a fresh tap can read again after disconnect.
- A tap checks `LabIdentity` (generation and erase count) across Apple's sheet, then
  takes the record mark and session number for `ClinicalTarget`. An automatic pass
  takes the target before reading and retries on a session change even at the same epoch.
  A refusal for an erased or unopened record ends a tap through `.erased`, but an
  automatic pass ends as `.moved` if the target changed or skips only medicines
  if the target still matches after one reread. Recheck after waiting, in the ordered save and
  before publishing. The medicine result belongs to the record chosen at permission time, and a change of lab identity clears both summaries immediately. Two sessions can share an
  erase, so the engine also checks the session number and the open object it captured.
  `medicationImportJson` and `medicationReviewSaveJson` queue like `uploadSaveJson`.
  Each edits the live session file in its turn. `commit` marks pending and writes the
  mirror before `session.edit`, preserving conflict retry. With no session, edit the
  phone text and use the upload's atomic phone write. The store needs the saved record
  to draw it. Only counts leave the store as the outcome. A stale draft refuses the
  whole save. `medicationListJson` returns `medicationList`, and `medicationReviewJson`
  returns `reviewSnapshot` with the record identity and epoch for Save.
- All five doors and their types are optional. Older builds ignore them. A missing
  door means unavailable and cannot clear the record or certify a read. The full
  schema fingerprint changes, while the required bridge stays `7f19eeb6cad4bb11`.
  The schema-5 release hold below still applies.

**Blood tests from Health Records (US-72, built 2026-11-02; plan:
[docs/drafts/apple-health-blood-tests.md](../docs/drafts/apple-health-blood-tests.md)).**
Apple offers Health Records in the US, UK and Canada; records are FHIR, read-only.
- **Asked only where it works:** `HKHealthStore.supportsHealthRecords()` true adds
  `labResultRecord` to the read set of the one request (D12's one step; Health shows it on
  its own sheet). Elsewhere nothing asks and no read runs.
- **Asked once on coming forward (review 2026-11-02; once only since 2026-11-09):** a person
  who connected before this build is never shown the sheet by the one request.
  `AppleHealthSync.foreground` (the app's `follow`, never a background wake, where no sheet
  can show) asks for lab results alone when Apple Health is connected, `supportsHealthRecords`
  and `statusForAuthorizationRequest` says `.shouldRequest`, then refreshes. It asks at most
  once per phone: a TestFlight tester with no Health Records account was asked on every open,
  because HealthKit stays at `.shouldRequest` when there is no account or the sheet is closed
  without a choice. `HealthSyncMemory.labResultsAsked` holds the date the lab results sheet was
  last shown (by connect, by coming forward or by Settings' row); once set, coming forward
  never asks. Someone upgrading from an earlier build has no date yet, so they may see the
  sheet once more on their first open after the update. "Ask Before Sharing" people get no
  automatic ask for later results. They can use the import button (AC14, AC20).
  A deliberate connect can still show the sheet too, but once connected the live cards'
  Turn On shows only while the live types are due. The import page and onboarding name
  lab results. No other explainer comes before Apple's sheet.
- **Rules version:** the engine's, health-core `HEALTH_RECORDS_RULES_VERSION` through the optional door `labResultsRulesJson` (lead M1, US-72 AC19; until 2026-12-13 a hand-kept Swift constant, `HealthSyncMemory.labResultsRulesVersion`, deleted; an engine without the door moves nothing) (4 since 2026-11-13: a result
  HealthKit took out of a panel, id `DiagnosticReport/<report>#<result>`, US-72 AC17; 3 since
  2026-11-10: results contained in a DiagnosticReport, US-72 AC15; 2 since 2026-11-02: results
  dated by `issued`, the MDRD eGFR and the import winning a conflict), stored beside the anchor.
  Bump it when the engine starts reading results it used to refuse (a new code or unit): a
  phone whose anchor was kept under another version drops it once and reads every result
  again. AC5's dedup by `externalId`, and its stale-version rule, make the re-read safe.
  The version lives in the app, not the engine. An over-the-air engine release alone does
  not re-read results an older app build skipped; only an app build with the higher rules
  version does.
- **One blood-test table (US-66, merged 2026-11-03):** every result lands in `labValues`, a
  core test as a core row (`createCoreRow`: `core: true`, its key, its SI unit), so the
  record's own write stamp makes it `schemaVersion` 3; `measurements` gets nothing from the
  import. Its slots, identities, corrections and markers all live in `labValues`, where a
  typed core value now lives too.
- **Swift parses nothing (D2):** `HealthKitClient.labResults` is an anchored query; each
  record goes to the engine as `{ sourceId, resourceType, fhirVersion, json }` (the
  `healthRecords` edit). `sourceId` is the sample's source bundle id (`com.apple.public.health.clinical.<UUID>`,
  one per institution account; seen on the simulator 2026-11-02): Apple says a FHIR id is
  unique only per type and source. The institution's name stays out of the record. The engine (health-core) reads the JSON and decides what lands, with its counts
  (`added`, `corrected`, `withdrawn`, `alreadyInRecord`, `notRead`, and the optional `undated`).
- **What the import page lists comes with the save (US-72 AC22, 2026-12-20):** the same answer carries two
  optional fields from health-core `healthRecordsSummary`, computed from the save's own record before and after
  the batch: `lines`, each new active Health Records row as drawn ("HbA1c · 1 Oct 2026"), and `held`, whether
  any active Health Records row is in the record. Until then Swift decoded the record before and after the save,
  filtered by source and status, picked a catalogue and formatted dates; all of that is gone, and
  `RecordStore.applyNow` captures only the revision. No named type, so the bridge id stays; both decode as
  `Lenient<>`, so a field Swift cannot read is nil and the save still stands. An engine without them gives the
  count (`added` + `corrected`) and no list.
- **A bad date skips the result and says so (US-72 AC18, H35, Brad's rulings 2026-11-27):** a
  malformed date is kept as '' (present, unreadable), so the first present of `effectiveDateTime`,
  `effectivePeriod.start` and `issued` is the one date judged; a bad one (malformed, unreal, future,
  missing) skips the result, counted in `notRead` and `undated` once its test reads; fields not
  chosen are ignored; JSON null is absent. A new version of a result already held keeps its day
  when its own date is unusable (AC3's `issued` rule, extended). Before, a malformed period read as
  absent and fell back to `issued` or the report's day. `meta` stays lenient. Why: a wrong day
  in the record is worse than a missing result, and the person should learn one was skipped. Settings' footer says "Some
  results could not be read." until seen (Brad, 27 Nov 2026): one stored Bool,
  `HealthSyncMemory.labResultsUndated`, set by any batch whose counts report `undated`, cached for
  the view as `undatedFooter` (as `owedFooter` is), cleared when the drawn line leaves the screen
  and in `disconnect` before the connection guard, even after a tap-only import. A clean batch keeps it. A batch that changes
  nothing still returns its counts (`PhoneApply.unchanged`, `RecordStore.shown`). No rules-version
  bump and no schema change.
- **The import is the source of truth (Brad 2026-11-02, US-72 AC3, AC6, AC8, AC9):** the
  day is `effectiveDateTime`, else `effectivePeriod.start`, else `issued`. A result whose
  day holds a typed, uploaded, hand-corrected or Apple Health row with another value, unit
  or comparator corrects that row (FHIR correction, its day kept); the same value appends
  nothing. A version dated by `issued` alone keeps the day its result already holds: `issued`
  is that version's release, so an amendment's later one is not a move (AC3). A newer version
  with the same value, unit and comparator, and a lab's withdrawal, append a **version
  marker** (AC5): a `health_records` row born `entered-in-error` on the result's test and
  day, carrying the content of the version it records (the new version's value, unit,
  comparator and range; a withdrawal's marker keeps the withdrawn row's), the new version in
  its `externalId` and `correctsId: null` (merge reads no
  `correctsId`, so it flips nothing on any device). A marker's `externalId` ends `|m` after
  the version (`identity#version|m`), so it is known by its id, never guessed from its content
  (Codex R2, adversary R3). The record remembers the version, so an
  older one seen later is stale, and the person's rejection or hand edit stands; only another
  value, unit or comparator lifts a rejection or overrides. After the lab's own withdrawal,
  its newer version lands whatever its value (AC8). A withdrawal already in the record flips
  an active copy a merge brought back only when that copy is not newer (AC7). A version that
  moves the result to another test or day is not read, active row or not (AC6). The history
  (`metricHistory`) leaves markers out with health-core's `isVersionMarker(row)`; readers
  skip them as any `entered-in-error` row. Known limit (adversary R4): a result dated by its release day can
  sit on another day than the same draw typed on the draw day, so both stay active.
- **Same line, same anchor rules as vitals:** `RecordStore.applyNow(.healthRecords(_))`, its counts in `ApplyResult.saved`; the store's
  one ordered line; the anchor (`HealthSyncMemory.labResultsAnchor`) moves only after the
  record holding the batch is saved, and none is kept until a batch brought results (the
  empty-refusal rule above). Locked phone: as vitals. Deletions in Health are ignored.
- **Observer and background delivery** are registered for the clinical type beside the
  vitals. Whether iOS delivers in the background for clinical types is not documented, and
  the simulator does not run background delivery at all (Apple), so it is unchecked; the
  unlock and foreground refreshes cover it either way.
- **Usage signal (D9):** "Health Records asked" when HealthKit said the lab results request
  was needed (`statusForAuthorizationRequest` before asking), "Health Records imported" when
  a batch's `added + corrected > 0`.
- **Checked on the simulator 2026-11-02 (iOS 27, region US, Sample Institution A added in
  Health › Browse › Health Records › Add Account).** The one request shows Health Records'
  own sheet FIRST (how sharing works, the accounts, "You Should Know", Lab Results with our
  purpose string and Privacy Policy link, then "Automatically Share" or "Ask Before Sharing"
  for new records), then the vitals sheet. The app read 3 results, source
  `com.apple.public.health.clinical.<UUID>` (the record keeps the bundle id only; the
  institution's name, "Sample Location A", is left out), all DSTU2 Observations. None
  landed then: all three carry `issued` and no `effectiveDateTime`, which AC3 refused (one is a
  panel with no value). AC3 now reads `issued` (Brad 2026-11-02); "rows appear in My health" is
  not yet re-checked on the simulator.
- **Import before the cloud record: intended (adversary R3, 2026-11-02; Brad 2026-11-03:
  "remember that the Apple Health import is the source of truth. So if that brings back
  deleted values, that's fine.").** A phone that imports Health Records before it connects
  its cloud record writes those results with new row ids, and at first connect the cloud
  copy holds the same results under other ids. The merge then decides, not the import's
  rules: the newest-written row (`createdAt`) wins a slot. So the merge can bring back a
  result the person deleted or withdrew (a second active row of the same version), and an
  imported result can outrank a value typed on the same day. Both are meant: the import is
  the source of truth (AC9). A lab's re-sent result after its own withdrawal also beats the
  person's earlier deletion (AC8; Brad 2026-11-03: agreed). A result whose day a typed or
  uploaded row won in a merge (that row does not correct the result's newest landed version,
  through any chain of corrections) lost a merge, not a person's call: the lab's next version
  corrects that row when the value differs, and lands a marker when it matches (AC9,
  adversary R2). A correction of an older version that a merge put over the lab's amendment
  is such a lost merge too (adversary R1). Two explicit choices of the person look the same,
  so a lab version with another value overrides them: deleting the imported row then typing
  a value on that day, and moving another day's value onto the result's day (Brad: the
  import is the source of truth). **Still a known limit, beside
  Brad's rule:** an erase admits the lower-epoch side's rows written after it, so the merge
  can return results drawn before an erase (AC10); the fix is merge-class work, Brad's call.
  US-72 AC5, AC8, AC9 and AC10 claim their own rules only on a phone that already holds the record.
- **Named in the app (US-72 AC20–21).** Every iPhone opens `HealthRecordsPage` from Upload labs ("Apple Health") or Settings ("Health Records").
  Upload labs lists Apple Health first where Health Records works and last with the detail "Not available on this iPhone" where it does not. Done closes the sheet or returns to Settings.
  Where Health Records is unavailable, Settings says "Not available on this iPhone" and the page shows the heading, explanation, availability message and Done without requesting permission.
  Where available, Settings says "Lab results and medicines" and onboarding adds Lab results and Medicines. "Lab results and medicines your healthcare provider sent to Health Records come in too, so your blood tests fill in and your medicines are ready for you to check."
  VoiceOver reads "Apple Health fills in eight things: sex, birth date, height, weight, waist, blood pressure, lab results, medicines." None of these entry points depends on connection or permission.
  Below the `LabUploadExplainer` heart card, lab and medicine outcomes precede the buttons. `HealthRecordsButtons` derives actions from both imports.
  “Import from Health Records” starts every unfinished import. Without medicine doors it reads “Import lab results”.
  The first completion adds filled Done. The import button becomes bordered until both finish, then disappears. Both buttons are disabled while either asks or imports.
  Each transition accepts an end only while asking or importing. Before suspension the main actor claims a task
  for each unfinished kind, capturing the connection generation and record erase count.
  A second tap does nothing. Pages opened mid-run share each running task’s observable summary.
  Dismissal leaves it running. A later visit starts idle. An erase resets the page,
  prevents a stale save or Connect and lets a new run take ownership immediately.
  `tapRecords` gives both runs the same permission task. HealthKit checks each type and asks once for the requested set if needed.
  Both runs take the same clinical target after permission, read in turn through `labTurn` and save through the record chain.
  Each reports its own outcome. A retry asks only for unfinished kinds. Connected or disconnected, the tap reads from the start. It never refreshes, reads
  vitals, writes to Health, connects, observes or touches the sync anchor or notice.
  Automatic sync still reads incrementally. The record watcher skips a revision caused solely by the tap's save.
  Compare active Health Records IDs inside that ordered save and intersect new IDs
  with the final active rows. Swift lacks a matching external lab identity, so a merge
  in the same turn can contribute rows. New rows win even on error. List up to six
  names and dates, omitting the list when a redraw failed and names are unavailable.
  Otherwise report failure on error, then nothing found for an empty read (the only
  provider steps). For a nonempty read with no additions, any active Health Records
  row means up to date. With none, say there is nothing new to add (already held by another row, or not readable). VoiceOver
  announces the outcome. DEBUG demos use `--demo-health-records`,
  `--demo-health-records-empty` and `--demo-health-records-unreadable`.
- **Gotcha:** an onboarding UI test that waits for the vitals sheet
  (`UIA.Health.AuthSheet.AllCategoryButton`) meets the Health Records sheet first on a
  simulator where `supportsHealthRecords()` is true (a US region, or an account added).

**Writing.** Values typed in the app go to Apple Health. The sync identifier is the root id
of the correction chain, with a rising version, so a correction replaces our sample instead
of adding a second. Only the active row of a slot is written, and rows that came from Apple
Health are never written back.

**Background.** Observer queries recompute the plan and reschedule reminders when data
lands. HealthKit is unreadable while the phone is locked, and a background import must not
race a foreground save: both are handled, not assumed.

**Checked 2026-10-22.** On the iPhone, iOS 27's Health sheet adds a second page ("how much data
would you like to share": past 30 days, or all recorded data); the app needs all. Onboarding then
preselected sex, birth month and year, height and weight, each labelled "From Apple Health". Since 2026-12-26 a birth nobody
supplied starts on blank "Month" and "Year" rows (`Answers.birthMonth` and `birthYear` are nil), never on a date (US-54 AC15).
Write-back checked on the simulator's own Health store: a typed 123/79 and 70 kg appeared in Health,
dated noon of the day (the record holds days, not times); height is never written back. **Next
(US-56, Brad 2026-10-23; replaces US-55):** heart rate, resting heart rate, sleep with Apple's
stages, VO2 max and steps, read live from HealthKit each time they show and never stored (since
2026-10-27 the cards' last readings are kept on the phone, below), so the
record, merge, website, chat and engine never see them. Display only; no heart rate variability.
Access is asked in onboarding's one Apple Health request, with D6's types (Brad 2026-10-26: "just
do it in one step"; it replaced asking later from a card on My data). Heart rate, resting heart rate
and sleep sit in Vitals under blood pressure; VO2 max and steps under a new Fitness heading. Since US-73 (2026-11-05) sleep sits under Sleep and VO2 max, resting heart rate and steps under Fitness; heart rate is gone (Brad dropped its card, round 4), so it is no longer read or kept, and a launch deletes its kept history once (`LiveHistory.forgetDropped`).
VO2 max shows FRIEND fitness bands for the person's age and sex (the bands note under D2).
On My health, Swift places the rounded reading on a stack of bands in the trend’s place. Without a matching band the trend stays (US-56 AC8a).

**US-56, built 2026-10-25 (phases 1 and 2), on My data.** `HealthRoadmap/AppleHealthMetrics/`:
- `LiveHealthStore` is the protocol; `LiveHealthKitStore` the only code reading HealthKit for these
  four types, on its own `HKHealthStore` (heart rate dropped, US-73, 2026-11-05). It names exactly resting heart rate, sleep
  analysis, VO2 max and step count (`readTypes`), shares none, and never asks for them itself:
  **one request (Brad 2026-10-26):** `HealthKitClient.requested` is the union of D6's types, sex and
  date of birth, and `readTypes`, and `HealthKitClient.requestAuthorization` is the app's only Health
  request (`LiveHealthStore` has no request at all; an advisory source scan allows only it and
  the DEBUG seed). Both sets are `static let`, and all three share one `HKHealthStore.app`, as
  Apple recommends. So onboarding's Apple Health page (its Continue), the Apple Health row in the app's Settings and the
  Turn On row all show one sheet; iOS lists only the types not yet asked, so a person connected
  before 2026-10-26 sees just the four. `AppleHealthSync.connect()` is the one connect: it holds the
  app's `LiveHealth` (given once, in `AppParts`), so the cards read as soon as the sheet is answered, beside the import. It uses
  `statusForAuthorizationRequest` on the four for the Turn On row; a status check that throws keeps
  the answer `LiveHealth` had, so the row never flashes (adversary R4). Every call is
  `@concurrent`: HealthKit and the maths run off the main thread. HealthKit's statistics collection
  queries do the daily and hourly maths, chosen by each metric's `aggregation` (`.sum` steps,
  `.mean` the others); sleep is a category sample query. The same field picks the headline, the
  mark, the y-scale and the audio graph's series. (`.range`, heart rate's min, max and average,
  and its newest-sample card went with heart rate, US-73 round 4.)
- **One calendar (adversary R2, 2026-10-25):** `Calendar.autoupdatingCurrent`, made once in
  `AppParts` and given to both `LiveHealthKitStore` (the statistics' day and hour anchor) and
  `LiveHealth` (days, nights, labels), so a trip to another zone never labels a day with the
  zone the app launched in.
- Health-core supplies the card names, units, number formats and trend limits through the generated `AppleHealthDisplay.swift` (US-56 AC1, US-81 AC8). Swift formats HealthKit readings locally.
- `LiveMaths` (pure, tested) buckets days into weeks and months, works out the headline in view,
  the cards' latest and trend, and sleep's nights. A night recorded only as "In Bed" shows its time
  in bed, on the card and the page (Codex R3). A night runs 6 pm to 6 pm in the phone's zone
  and is dated the morning it ends; the cut is the local hour (`component(.hour) >= 18`), not six
  hours of seconds, which a clock change at midnight shifts (America/Santiago, adversary R5). A
  night dated after today (a nap after 6 pm) stays off the card and off the night D opens on
  (`newestNight`, adversary R3). Several writers can record one night and Apple's source order
  is not readable, so the writer with the most staged time draws the stages; with none, every
  writer's "asleep" is joined; "In Bed" comes from all. Overlaps count once.
- `LiveHealth` (`@Observable`, main actor; one per app in `AppParts`, in the environment) holds only
  the access state and the cards, as one named state: `access: LiveAccess` (`LiveAccess.swift`:
  unknown, needsAccess, granted, read(cards)), changed only through its pure `transition` on four
  events (the sheet check, a read landed, a read failed, the erase). `cards` is a read-only view of
  `read(cards)`. Why (iPhone survey S4, US-56 AC5d, 2026-11-11): three properties side by side
  (`needsAccess`, `cards`, `hasRead`) drifted; an access reset cleared the cards but kept "read", so
  a locked first read after a re-allow drew the Open Settings row. `granted` means access answered
  and nothing read since; it promises no read in flight. A read that lands in unknown or needsAccess
  is dropped. Defensive: unreachable while readOnce is the only sender of `checked`; the ticket
  guard is what keeps a read from before an erase or a disconnect from landing. Kept so a later
  sender cannot draw cards whose access was withdrawn. **The cards' last readings are kept on the phone (US-56 AC2, AC15;
  Brad 2026-10-27, option A).** Why: on a cold start My data drew the record, then 0.1 to 0.2 s later
  the cards arrived under blood pressure and pushed the blood tests down; Brad: "I don't want us to
  wait for anything." The cards (`[LiveMetric: LiveCard]` and a version) live in
  `Application Support/Apple Health/last-readings.json` (`LiveHealth.keptFile`), a folder made by
  `RecordStore.appFolder(named:)`, so it is left out of backups as the record's is, but apart from
  it: sync, export and the chat summary read only the record, so they never see it. Written
  atomically, `.completeFileProtectionUntilFirstUserAuthentication` (a launch after the first unlock
  reads it). Read synchronously in `init` (a few hundred bytes), so the first frame has the cards;
  a missing, damaged or other-version file is none. Kept cards start as `read` (`LiveAccess.launch`), so
  `LiveCardsSection.shown` draws them, never the Turn On or Open Settings row, until the first read. A read that
  changes the cards replaces the file (`keep`), one with none always deletes it (even a file the
  launch could not read, adversary R3), a locked or cancelled read changes nothing, a sheet due
  again deletes it, and `DataEraser` calls `forget()` (file gone, cards empty, nothing shown until
  the next read). `forget()` bumps a generation: a refresh begun before it, and one queued during
  it, keeps nothing (Codex R1, adversary R4). The file holds each card's trend values too (up to
  30 daily values, or the last seven readings), so the trend line draws in the first frame. Since 2026-11-03 each page's days, its last week of hours (D) and sleep's samples are kept too (`LiveHistory`, below). "Today",
  times and the VO2 max band are worked out at draw time from the card's date and `now`. The app
  has no Apple Health disconnect of its own (access is changed in Settings), so the erase and an
  empty read are the only other reset paths. Rejected: UserDefaults (it is backed up and is the
  app's settings), and drawing a placeholder per metric (it would show cards a person never had). Each card starts from the metric's newest sample
  however old (`LiveHealthStore.latest`), then reads the 30 days ending on it (sleep too, since
  2026-10-26); a fixed window back from today dropped a VO2 max from six weeks ago (Codex R2).
  The trend is the last 30 days' readings, or the last seven however old (US-56 AC14); only a
  card with fewer than two readings in its 30 days and fewer than seven read reads further back
  (400 days before its window; sleep, the 200 nights before today, or back to its first
  read's start when that is older), and a read-back that
  fails or finds nothing more keeps the first card.
  No record row, UserDefaults value, log or telemetry, and no file but the kept cards (a source-scan
  test enforces it). A
  locked phone's read keeps the cards. A return to the app (My health's `scenePhase`) or an unlock
  calls `wake()`, which bumps `wakes` and refreshes; an open page reads again on each wake (Codex
  R1). A second wake within about 2 s is the same one, and a refresh asked for under 2 s after a
  running read began is that read (E1); unchanged results are not written (E5).
- Views: `LiveCardsSection` (one view for Vitals' and Fitness's cards, reading `LiveHealth` from the
  environment), `LiveCardView` (on `CardShell`, the card a vital's `ValueRow`
  draws too; both write the day as Apple Health's cards do: Today, Yesterday, then the short date,
  `DayText.when`), `LiveMetricPage` (D, W, M, 6M, Y; bars, low-to-high bars or points; read-only) and
  `SleepPage` (D's stages over the night, W/M/6M stacked nights with stage averages, its chart its
  own view, E3). Both pages share `LivePageFrame` (picker, empty line, footnote, read, range
  reset), `ScrollingChart` (axes, scroll, scrub, haptic, calendar) with `SelectionRule`, and
  `PageHeadline`, which `MetricDetailView` uses too. Every metric page, MetricDetailView's included, takes `metricPageList` (inset grouped, inline title, an 8 pt top margin so the picker sits under the title; Brad 2026-10-25). While Sleep's or Fitness's readings cannot show, that place draws `HealthConnectCard` (it replaced the Turn On and Open Settings rows of US-56 AC5 and AC5b; `LiveReconnectRow` now holds only the button's words and action): before Apple's sheet, **Continue** runs `connect()`; after "Don't Allow" (or an empty Health), **Open Settings** (AC5b; "Reconnect" until 2026-11-01, AC5c), which checks the status afresh and runs the connect while the sheet is due, else opens Settings (`LiveReconnectRow.action`); Settings opens at its top and iOS 27's app page there has no Health row, so the card names the path, chosen by OS (`LiveFooter.healthPath`: Settings › Apps › Health › Data Access & Devices › Health Roadmap from iOS 18, Settings › Health › … on iOS 17). **A page always shows its card's reading
  (Codex R2, adversary R7):** it holds the metric's whole history, from its oldest sample
  (`LiveHealthStore.earliest`, never before 2014), by day as HealthKit sums or averages it, so a
  decade is about 3,650 points; sleep keeps every night's samples. **Decision, 2026-11-03 (US-56
  AC7a): the histories are kept on the phone.** Why: Brad found VO2 max stopped a year back while
  Weight scrolled to its first reading, and reading a decade of resting heart rate or sleep each time a
  page opens is slow ("store it so that we can quickly load it and we don't have to keep fetching
  it. And that load needs to not be in the user interface main thread"). This reverses AC2's
  2026-10-27 line that pages are read fresh. How: the `LiveHistory` actor keeps one file per
  metric (`history-<metric>.json`, sleep's holding its samples) and its last week of hours
  (`hours-<metric>.json`, for D) beside the cards' file, under the
  same rules (out of backups, complete-until-first-unlock, apart from the record, deleted by Delete
  all my data, access reset or an empty Health). A page draws the kept history first; with none
  (a first visit) it draws 400 days (sleep 200 nights) while the whole history is read and kept;
  later reads ask HealthKit only what changed since the kept anchor (an anchored query): added
  samples re-read just their days; sleep's samples are added or removed by id; a deleted day
  sample (HealthKit gives only its id), a change list past 5,000 or a new time zone reads the
  days in full again. Each file records its zone. Decoding, merging,
  grouping nights and writing run on the actor, never the main thread. Rejected: two reads per
  visit (fast first draw, then the full read) still re-read years each time; SwiftData or a
  database was more machinery than five small JSON files. It opens with the reading in
  view (`LiveChartGeometry.opening`, the window's own length so a 31-day month still holds it),
  reads D's hours a day at a time as the scroll reaches a day (D scrolls a week back, or to the reading's day: a 400-day hourly domain took Swift Charts several seconds to lay out on the simulator), and reads the days only once the
  range leaves D (E4). Its bars live in `@State`, rebuilt after a read or a range change (E2). The
  audio graphs describe what is in view (adversary R8) and say "Time in bed" for In Bed-only nights. Colours: five entries in `MetricChart.palette`
  (checked by `MyDataLayoutTests` with the rest); Apple's stage colours by eye, to match on a real iPhone.
- My data: `LiveCardsSection(metrics: .vitals)` right after the vitals (so under blood pressure),
  then `LiveCardsSection(metrics: .fitness)`, both before Blood tests; tour tip 3 still anchors to the Blood tests header
  (the tour UI tests pass). A tap pushes `LiveHealthPage` through My data's own
  `navigationDestination`; My data reads Health on `.task` and on return to the app.
- Usage signal: `Analytics.Screen.appleHealthMetric` ("Apple Health metric"); `LiveHealth.pagesOpen`
  counts open pages, and RootView names the My health tab by it.
- Guides (US-58 AC7, Brad 2026-10-31): each page once ended with its health-core guide (`GuideSections`). A rebuild
  stopped `MyDataView` handing one in; the unused plumbing (`guide`, `LiveMetric.guideKey`) went 2026-12-11.
- Simulator seeding: `App/LiveHealthSeed.swift`, DEBUG only (`#if DEBUG`, never in a release build):
  `--seed-live-health` asks to write the four types and saves three years of every metric in
  batches of 5,000 (a page keeps and scrolls a long history, AC7a). A sheet asked for during launch is dismissed by iOS, so it waits 4 s. Apple's
  sheet in iOS 27 answers by "Select All", "Continue", "All Recorded Data", "Allow"; a UI test can
  tap them only by screen point (the sheet reports its frames at a third of screen points).
- Purpose string: the six "go only into your record"; the four are kept only on this iPhone, never in the record (AC10, AC2 since 2026-10-27).
- **AC8 built 2026-10-26 (Brad: "do it. we want the bands").** Apple publishes only the Low rule
  (white paper, May 2021: lowest FRIEND quintile for sex and decade at 20 to 59, Kaminsky 2015;
  below 18 mL/kg/min for men and 15 for women at 60 and over), so the page shows FRIEND 2022
  percentile bands instead (Kaminsky 2022, Table 3, treadmill), which can differ from Apple's alert: Low
  below P20, Below Average to P50, Above Average to P80, High from P80, ages 20 to 89. Shaded
  behind the chart with a legend; the card names the newest reading's band. The copy never calls
  them Apple's. Table and route: the bands note under D2.

**US-81, built 2026-12-23: the days in the person's own cloud.** Off until one yes. `AppleHealthDays/`:
- `AppleHealthDays` holds the switch as one `Phase` with a pure `transition`, and saves. The yes (`HealthDaysMemory`)
  names the cloud account and the erase identity, so a change of either reads as off.
- `HealthDays.read` reads the four measures off the main thread through `live.reader` (US-72 AC10), with an anchor of its
  own per measure: a page's read has already used up `LiveHistory`'s anchors, and only a change list says a sample was
  deleted. `HealthDaysChange` compares the days with `saved-days.json` (written by `LiveHistory`, removed with the
  histories). Anchors and saved days move only after the save landed, so a failed save is made again.
- **Travel:** the pages re-cut their history in the phone's zone of today; saved days must not, or each trip writes
  shifted copies. `HealthZones` logs the zones the phone was in from the first yes on, noted when the app next runs; each
  sample is dated in the zone then in force (time before the first entry takes the first zone). Each zone's stretch of
  HealthKit statistics is its own query, by the samples' start, so a full recompute gives the same days.
  HealthKit does not say whose days its interval steps by, so a stretch in another zone than the phone's is also cut
  wherever either zone's clocks change (`HealthZones.cut`), each piece counted from its own zone's midnight.
- One optional door, `appleHealthDaysJson` (`ios/engine/apple-health-days.ts`), takes a tagged request and answers whose
  file it is. Requests run one at a time, so an erase waits for a save already on its way and a later save meets the erase.
  The bridge id and the engine floor stay. No new route: the file uses the record's Dropbox and Drive calls.
- Saves run when the record opens, when the app comes forward, and after a Health delivery (`AppleHealthSync.delivered`).
  A background launch opens no cloud session, so it saves nothing: the current erase cannot be known.
- **The erase is its own step (US-11 AC4c).** The phone's host does not supply `eraseAppleHealth`, because `cloudErase` names the
  reminders to stop only once it answers. `CloudSync.emptyHealthDays` sends the cancel first (waiting at most 5 s), then
  asks the door to empty the file, and joins its warning to the erase's (no answer is a warning too). On any phone
  a held erase or a failed emptying leaves `HealthDaysMemory.owes`, an account and an epoch. `payHealthDaysErase`
  settles it when that account's record syncs at that erase or a later one.

### D7 · Reminders: on-device notifications only (Brad, 2026-10-21)

App users get local notifications computed from `reminder-schedule.ts`, with no server and
no email. iOS holds at most 64 pending notifications, so the app schedules the next batch
and refills on launch and on new data. What a lock-screen notification says ("Colonoscopy
due") is visible to anyone holding the phone: the wording is a decision for the build.

**Built 2026-10-21 (US-25 AC12).** Decisions taken while Brad slept, for him to revisit:
- **What is due is the engine's.** `ios/engine/reminders.ts` calls health-core's
  `computeReminderSchedule`, the schedule the web pushes for its emails (per-category
  preferences, annual floor, nothing for a minor), and adds only the notification days.
  Swift compares no dates.
- **When it notifies.** On the due day at 9:00 on the phone's clock, then again every
  cooldown of its group (the email cron's `GROUP_COOLDOWNS`: screenings 90 days, blood
  tests 180, reviews and the annual check-in 365) while it stays due, up to two years
  ahead. The phone keeps no "last sent", so repeats count from the due day: the same
  record gives the same days on every refill, and an item already overdue waits for its
  next step instead of firing on every launch. Today is kept (review fix): opening the
  app that morning must not drop the 9:00 reminder, and iOS never fires a one-off trigger
  whose hour has passed. The in-app list shows due items as "Due now", the rest as "Mar
  2027" (health-core's `formatReminderDate`, the web's email format).
- **The annual check-in slides**, as on the web: it is a year from the last time the app
  computed it, so a user who opens the app once a year never gets it. A user enrolled in
  the web's emails who also turns on phone reminders is reminded twice; no dedupe.
- **Lock-screen words: generic.** Title "Dr Brad", body "A check-up is due. Open
  the app to see which." The procedure's name is shown only inside the app. Revisit if
  Brad prefers the name ("Colonoscopy due") on the lock screen. The in-app list names a
  follow-up after an abnormal result as its plan card does ("Follow-up to organize:
  repeat colonoscopy", "Follow-up check-in: colposcopy"; US-17 AC15 and US-25 AC27, approved by Brad 2026-11-05), from
  `followupKinds` on the phone's own record; the lock screen stays generic (Brad
  2026-11-05) and the pushed web schedule keeps the plain label. Since version 0.5 (build 18, US-77 AC17) the record
  build keeps no follow-up or raised-PSA reminder, so the app names none.
- **Follow-ups fire the first morning they are seen** (US-17 AC15, Brad 2026-11-05). A
  follow-up's due day is already past, so counting from it would wait up to 90 days. The
  app keeps the day each follow-up was first seen in `reminders-first-seen`, beside the
  opt-in in the folder backups leave out (D5), and sends it back through `remindersJson`'s
  optional `firstSeenJson`; the engine fires that morning (or the next if 09:00 has
  passed, `NOTIFY_HOUR`, the hour each notification carries), or on its due
  day if later, and every 90 days from it. Cleared whenever reminders are off, refused or
  erased, even if the engine failed; an item no longer a follow-up drops its entry; a lost
  entry fires once more, never in a loop; a kept day in the future heals. Never sent anywhere.
  Since version 0.5 (build 18, US-77 AC17) the record build has no follow-up reminder: the engine answers
  `firstSeen: {}` when the app sends its days, so every kept entry clears; the door keeps its shape.
- **A failed read removes nothing (2027-01-01, US-25 AC91).** Only a schedule from a readable record replaces the pending
  reminders; turning them off, an erase or a pause removes them. A reminder that may be out of date beats none.
  `SavedReminders` wraps the mode Android shares (`ReminderMode`): an opt-in file that cannot be read is `unread`, not off.
- **Rebuilt from scratch** on launch, on return to the foreground and on every record
  change: remove our pending ones (ids start `reminder.`), add the soonest 64. One
  notification a day, however many things fall due on it (the words are generic, so two
  would be the same banner twice); ids are `reminder.<day>`, stable across refills.
- **The engine owns the cut and the hour** (US-25 AC32, leads M2 and M3). `remindersJson`'s
  answer is already the soonest 64 days (`PHONE_REMINDER_LIMIT`), and each notification
  carries `hour` (`NOTIFY_HOUR`, 9 on the phone's clock), an optional return field, so the
  bridge id did not move. Swift adds every notification it is handed, in order, with no cut
  of its own, and builds each trigger from that `hour`. When `hour` is missing it uses
  `ReminderScheduler.fallbackHour` (9), pinned equal to `NOTIFY_HOUR` by
  `ios/engine/reminders-cut.test.ts`. This is insurance, not the normal path: anti-rollback
  keeps an older delivered engine off the phone, but the project has no build phase that runs
  `build-engine.mjs`, so an archive made without it bundles a stale engine. Dropping a
  notification with no hour would turn that slip into check-ups nobody is reminded of, so it
  shows at 9:00 instead. An app before the field ignores it and keeps its own 9:00.
- **The opt-in is this phone's, not the record's.** It is a small file
  (`reminders-opt-in`) beside the record, in the folder backups leave out (D5), holding
  the record's erase epoch when it was given. A phone restored from a backup starts a new
  record and so starts with reminders off (UserDefaults would have carried a stale
  opt-in across; review finding). Not keyed on `meta.createdAt`: a merge takes the
  earliest across devices, so cloud sync would silently turn reminders off. The task asked for health-core's `setReminderOptIn`, but that
  singleton is the web's email enrolment: it carries a server token, an address and a
  cloud provider, and the web reads `status: 'active'` as "this address gets emails". A
  phone writing it would put a fake enrolment in a synced record. Notification permission
  is per device anyway. If Brad wants one switch for both, it needs its own field in the
  schema (a merge and schema call, so the orchestrator's).
- **The switch is one mode (2026-11-13, US-25 AC12b, iPhone survey S7).** `ReminderMode` is
  off, `asking(attempt:)`, `on(epoch:)` or `paused(epoch:)`, changed only by the pure `ReminderMode.transition`
  (`ReminderModeTests`), which also names the effect:
  ask iOS, or refresh. `erased` (S52) ends the opt-in from any mode: the scheduler sends it when
  the store's erase count moved since it last looked (at a refresh or a tap made while off), so an erase held
  with no record to read still ends reminders. A kill before that refresh resets the count; the
  next good read's moved epoch ends them then. Since lead S63 an erase taken in from another device moves the count too: `land` counts one it lands on evidence (`Mark.erased(by:)`), drawn or held undrawn. A relaunch's or connect's first record (`handOver`, from the phone's copy) at another eraseEpoch than the one landed is held undrawn too, and `land` counts it (lead H200; the engine's view carries `eraseEpoch`, nil from an older engine: no hold). The store keeps the landed record's eraseEpoch apart from its drawing (`landedEpoch`, set only by `land` and `redraw` through the pure `LandedErase.landed`; leads H113, H130): the drawing's epoch, else the epoch a cloud view names, else the epoch already held when the record landed on the same cloud erase identity (never the phone file's nil). So `mark`, `screen` and `readable` answer the epoch of a record held undrawn, a page's pin still holds across a save whose draw failed, and Apple Health's erase step stores the higher of the erase answer's epoch and the store's, never one read from the record's JSON. A schema refusal affects reminders alone (H200). Each tap mints an attempt (a counter, a token, not a mode). A tap while
  asking is swallowed, and an answer that lands off, or for another attempt, is dropped:
  before, a double tap asked iOS twice, and the second grant could turn reminders back on
  after the user turned them off. The ask reads the erase epoch as it begins and again after a grant; if
  an erase moved it in between, the grant is refused and reminders stay off (US-11). If the
  first read fails, the last good read's epoch stands in; with none ever, the grant is refused
  (fail safe; the next tap, with the record read, turns them on). A switch to another record
  (RootView: any change to ShownRecord, the source, the cloud's open or the erase epoch shown,
  where "open" is the shown session's record drawn, not the session opening (S72), since a
  connected cloud shows the phone's copy until its record is drawn) clears the last good read and bumps a `generation` token. A read begun
  before the switch never becomes the fallback, and an ask that spans one drops both reads
  taken before it, so the old record's epoch does not stand in for the new one's (S41; no path to
  a lower epoch after a switch is known, so this is defence in depth). Between the open and the
  draw the key is unchanged and the scheduler reads the phone's copy, which is what shows; the
  draw flips the open, at any epoch. Keying on the epoch shown also covers the store swapping the text later (a
  re-sign-in while open, a failed close or keep): a swap that moves the drawn epoch bumps the token,
  and one that keeps it leaves a fallback of the same value. Not covered: a swap between two records
  neither of which drew (the key's epoch stays nil while the text the scheduler reads changes); it
  also needs the new record's epoch to be lower, with no known path. The key is built by
  `ShownRecord(source:shownSession:store:)` (Reminders/ReminderScheduler.swift); tests pin that it
  carries the drawn record's epoch (nil when none is drawn), the source, and an open that is the
  source's own record drawn (`ShownRecord.open(source:shown:drawn:phoneDrawn:)`): connected, true
  only at the shown session's draw (nil-guarded, S72); local, true once the phone's own record is
  drawn (`store.source.erase == nil`), not while a Disconnect still draws the cloud's (S73). It is
  ShownRecord's only init, so no caller can leave the epoch out; only RootView's onChange, the
  source and session it passes, and its countable reading `shownRecord.open` (S43/S72/S73: the
  erase count is taken only from the source's own drawn record) are checked by reading. Known lead (S39):
  a refresh that read the record before an erase can land `read(old)` after a grant set
  `on(new)` and end the opt-in; ignoring older reads is unsafe, since a record switch can lower
  the epoch. iOS's permission stays a value read from iOS, never a case:
  the user changes it in Settings with no event to us. The opt-in file holds the consent epoch while on or paused. The switch still reads off until the grant lands. Known gap,
  left for words: when permission is already decided the ask shows no alert, and the switch
  stays off and tappable for that moment.
- **Newer schema (US-25 AC12b, AC16j, H200).** The engine sends a bounded erase epoch
  with `too-new` news. On a local `record-too-new` refusal, `remindersJson` sends the checked schema version and epoch in `reminderHeader` (AC76).
  Only a higher epoch ends consent. A local refusal cancels this round. In the cloud, an equal or lower epoch lifts a pause.
  An unknown cloud epoch pauses delivery. An empty
  `reminders-paused` file (`SyncFiles.remindersPaused`) keeps the pause across launches until a
  compatible read or disconnect, and only while `SyncFiles.linkedProvider` names a cloud; a
  leftover goes at launch. A skipped poll or a network error supplies no evidence.
- **No per-category switches.** The web has none since its v1 settings went; the schedule
  still honours any `reminderPreferences` already in the record.
- **Erase (US-11).** When the record's erase epoch moves (an erase here or one synced in),
  the opt-in ends and every pending reminder is cancelled; the user turns reminders on
  again. This assumes an erase bumps the epoch and never deletes the file for a fresh
  one at epoch 0: the in-app erase (built, D5, US-25 AC16) uses health-core's `erase.ts`. An
  unreadable record cancels them all for that round but keeps the opt-in; the next good
  read schedules again.
- **Permission.** A refusal points to Settings; "not asked yet" (Settings has no switch
  for the app until it asks) offers "Allow notifications" instead.
- **A tap opens My health**, cold start included (`ReminderTaps` is the notification
  delegate from launch, with the completion-handler callbacks). Not yet checked on a
  device: the agent's simulator could not tap Allow.

### D8 · Chat and lab upload: no user sign-in; the app proves itself with App Attest (Brad, 2026-10-21; designed 2026-10-21, US-52)

Chat and lab extraction run on Brad's server, because they call Anthropic with a key the
phone must never hold. The user does not sign in. The web stops strangers spending the
Anthropic budget with Shopify's app-proxy signature, which the app cannot produce. The
app's endpoints are on the public internet, so "it runs on iOS" secures nothing. The design
below is the gate: Apple's **App Attest** plus limits.

**Endpoints** (on the education app, `health-tool-edu`, so chat gets the doctor posture).
Under `/api/app/v1/`, not `/app/...`: `app.tsx` is the Shopify admin layout, and a route
nested under it would sit behind admin auth.
- `POST attest/challenge` → `{ challenge }`.
- `POST attest/register` `{ keyId, attestation, challenge }` → `{ ok }`.
- `POST chat` (NDJSON stream, the widget's events) and `POST lab-import` (JSON).
- `POST reminders-cancel` `{ tokens }` → `{ count }` (2026-12-18, US-25 AC16c): the erase's
  email-reminder tokens, at most 8 a request. It runs the chat gate and spends one chat unit
  (`app_attest_use` knows only chat and lab), then `cancelByToken(token, null)` each.
- The same source deploys to the commerce app too. The app routes answer 503 there:
  they refuse to run when `CHAT_SURFACE` is `brand` (adversary R13).

**Threat model.**
- *Asset:* the Anthropic budget and the server's capacity. Secondary: the health context
  in transit (TLS; never stored), and the key table (public keys only).
- *A1, a script that copied the URL:* has no attested key, so every request is a 401 and
  no model is called. This is the case the gate exists for.
- *A2, a replayed or altered request:* TLS hides it; the assertion signs the method, path
  and body hash, so an altered body fails; the counter must rise, so a replay fails.
- *A3, a genuine device driven by a script* (a jailbroken phone hooking the app, or a
  person with a device farm): App Attest cannot tell. Each device can mint many keys.
  Bounded by limits: registrations per IP, turns and files per key and per IP, and a daily
  ceiling per machine. The ceiling is the worst case Brad pays, by design.
- *A4, the dev bypass left on in production:* the bypass needs two things, an explicit flag
  AND `NODE_ENV !== 'production'`; Fly's Dockerfile sets `NODE_ENV=production`, and a test
  proves production refuses the header with the flag on.
- *A5, abuse of the model itself* (prompt injection, crisis text): the same pipeline and
  guardrails as the web's widget turn, unchanged.
- *Not defended:* an attacker with many real devices on many IPs can spend up to the daily
  ceiling. Apple's attestation receipt carries a fraud-risk metric (how many keys a device
  minted); using it is a later step.

**Registration flow.**
1. The app asks for a challenge. It is stateless: 16 random bytes, an expiry 5 minutes
   on, and an HMAC over both with a key derived (HKDF, label `app-attest-challenge/v1`)
   from `SHOPIFY_API_SECRET`, as the guest IP hash derives its key. No table.
2. The app makes a key (`DCAppAttestService.generateKey`), keeps its id in the Keychain
   (this-device-only), and attests it over `clientDataHash = SHA256(challenge)`, where
   `challenge` is the base64url string exactly as the server sent it, hashed as UTF-8
   bytes (pinned, adversary R3). Registration attempts are counted per IP before they
   are verified.
3. The server checks, in order: the challenge's HMAC and expiry; the CBOR shape
   (`fmt: apple-appattest`); the x5c chain (leaf, intermediate) up to the **pinned** Apple
   App Attestation Root CA (SHA-256 fingerprint
   `1C:B9:82:3B:A2:8B:A6:AD:2D:33:A0:06:94:1D:E2:AE:4F:51:3E:F1:D4:E8:31:B9:F7:E0:FA:7B:62:42:C9:32`),
   each certificate in its validity window; the leaf's extension
   `1.2.840.113635.100.8.2`, a DER `SEQUENCE { [1] { OCTET STRING } }`, holds
   `SHA256(authData || clientDataHash)` in that inner octet string (never the raw
   extension bytes); the key id
   equals `SHA256` of the leaf's uncompressed public key; `authData.rpIdHash` equals
   `SHA256(teamId + "." + bundleId)`; the counter is 0; the AAGUID is the environment's
   (`appattest` + 7 zero bytes for production; `appattestdevelop` only when
   `APP_ATTEST_ALLOW_DEVELOPMENT=1`); the credential id equals the key id.
4. It stores the key. A key id already stored is refused (409): a replayed attestation
   cannot reset a counter. Challenges are not single-use; the 5-minute expiry plus the
   key-id uniqueness is the replay bound, and a stolen challenge is useless without a
   genuine device to attest with it.

**Request flow.** Every chat or lab request carries `X-App-Attest-Key` (the key id) and
`X-App-Attest-Assertion` (base64 CBOR `{ signature, authenticatorData }`). The app signs
`clientDataHash = SHA256("<METHOD>\n<path>\n<hex SHA256 of the raw body bytes>")`
(UTF-8). The server, in this order (adversary R2): checks the header shapes, parses the
assertion's CBOR and its `rpIdHash`, and loads the key (one primary-key read), all before
it reads a byte of the body. A lab request then waits for its place (US-12 AC17d). Only then
does it read the raw body against the route's cap
(chat 2 MB; lab 25 MB, one file's pages, as on the website), hash the bytes as
received, and verify the ECDSA P-256 signature. The signature is over
`nonce = SHA256(authenticatorData || clientDataHash)` by a key that hashes its input
again, so the check is `verify('sha256', nonce, ...)` (pinned, R3). Then one SQL function,
`app_attest_use`, advances the stored counter only if the new one is higher AND counts the
use against the key's daily cap, in one row-locked statement, and says which: `ok`,
`stale`, `limit` or `unknown`. Only then do the per-IP and per-machine limits run, and only
then the model. A key whose environment the server no longer accepts (development, once
the flag is off) is refused too (R10).

*A deliberate deviation from Apple (R10):* Apple's assertion step 6 puts a server
challenge in each assertion's client data. We do not, to save a round trip per request.
The rising counter stops replay; what we lose is expiry: an assertion signed but never
sent stays valid until a higher counter passes it. Making one needs the device's key, so
the gain would be small.

The app holds a per-key lock only from signing until the response headers arrive (the
server's counter step runs before any model call), so a long chat stream never blocks the
next request (R14).

**Storage** (Supabase, operational only; migration
the App Attest section of `supabase/rls-policies.sql`, not run by agents): `app_attest_keys` with `key_id`
(primary key), `public_key` (PEM), `sign_count` (bigint: the counter is a uint32),
`environment`, `created_at`, and the day's use counts (`use_day`, `chat_uses`,
`lab_uses`). No last-used time (R12: a per-device activity log sits badly with D9); the
use day is the coarsest thing the per-key cap needs. No IP, no device name, no health
value, no request content. RLS on with no policies, and the function executable by the
service role only. Rows are never deleted by the app; pruning old keys is an ops job for
later.

**Limits.**
- Per key, exact and shared across machines (in `app_attest_use`, R4): 60 chat turns and
  30 lab files per UTC day.
- Per IP, in memory: 10 failed registration attempts and 50 successful registrations
  (US-52 AC1b; a success hands its attempt back, and a store outage or a 409 hands the
  success unit back, an outage the attempt too), 200 turns, 200 files a day. IPv6 is keyed
  on its /64, which one subscriber holds whole, so rotating addresses inside it buys
  nothing. IPv4 is keyed on the address, so phones behind one carrier NAT share a bucket:
  the price of having one; 200 is set high for that reason.
- Per machine, in memory: `APP_CHAT_DAILY_CAP` turns (default 500) and `APP_LAB_DAILY_CAP`
  files (default 300). Lab files also spend the web's per-machine file cap
  (`machineFiles`, `AI_DAILY_FILE_CAP`, 2000), but the app's own cap is smaller, so the
  app can never use up the web's and the connector's uploads (R5); the code also holds it
  at or under 15% of `AI_DAILY_FILE_CAP` whatever the env says. The gate reserves the
  per-IP, per-machine and file-cap units together, all or nothing, before the key's use,
  so the file cap refusing spends no other count (US-52 AC4d, 2026-11-01).
- Per IP, signed requests refused before their signature verifies (a bad or garbage
  assertion, an unknown key, a development key refused, an oversized body, a bad
  signature): 200 a day. Past that, the gate reads neither the key nor the body (code
  review R3).
- Per key, in memory, refusals after the signature verifies (a stale counter, or a key
  gone at the counter step): 20 a day, each handing the IP's unit back, so a broken phone
  whose requests verify stops only itself (US-52 AC4c, 2026-11-01). A key past its 20 is
  refused before the key read, by the header's key id, read-only: no key or body read,
  and the IP's unit goes back. A parallel burst of one key's replays still does its key
  reads, body reads and signature checks before 20 win the reserve. Residual: unverified
  refusals from any client share the IP's 200, so a hostile client behind one IP can still
  lock its neighbours out, after 200 instead of 50. Brad to decide: let a key id that
  verified successfully on this machine in this window skip the IP backstop.
- In memory means cap x machines, reset whenever a machine restarts: on deploy and on
  Fly's idle stop and start (`auto_stop_machines`). The per-key cap holds exactly; the
  machine caps bound the worst case.
- *The dollar worst case is not known yet.* A chat turn is up to three model calls with
  long cached prompts, and an abusive turn can carry the longest history and message the
  web allows. Brad sets the two machine caps from his billing (cost per turn from the
  `chat_timing` log's token counts). The defaults are deliberately low for launch.

**What the server keeps.** Nothing of a turn or a file: no conversation, message, guest
session, match-event or audit row (D9), and no health value in a log. The chat timing log
line (numbers and flags only) and Sentry's fallback report stay as on the web. Refusals
log a closed reason word, never the key id or IP.

**Failure modes.**
- App Attest unsupported (`isSupported` false: simulator, some old devices): release builds
  say chat and upload are not available on this device. DEBUG builds on the simulator use
  the dev header instead (AC3).
- Apple's service unavailable at attest time: "try again later"; no fallback.
- Key lost (app reinstalled: the Keychain id survives, the key does not) or unknown to the
  server (401 `unknown_key`): the app drops the id, attests a new key, and retries once.
  A lost key may fail its assertion with more than one error code, not only `invalidKey`,
  so any failure of the stored key counts as lost, once a launch: a key the launch
  registered is used first, Keychain or not, and never replaced on the phone; it keeps
  failing until a relaunch. A 401 `unknown_key` still re-registers once per request, and
  a registration that fails is not remembered, so the next request tries again: a
  registration the server keeps refusing is retried per report (up to 20 for a 20-report
  ZIP) and spends the IP's 10 failing attempts a day (AC1b), locking out other phones on
  that IP until the next day (US-52 AC1c, 2026-11-09: Brad's reinstalled phone). A failed App Attest call names its step and code on screen ("App Attest assert 3").
- Counter stale (401 `stale_counter`): one retry with a fresh assertion.
- Key store down, or `APP_ATTEST_TEAM_ID` unset: 503. Never open.
- Over a limit: 429 with a plain message; no model call.

**Config.** `APP_ATTEST_TEAM_ID` (no default: Apple enrolment pending; until set, the
endpoints answer 503), `APP_ATTEST_BUNDLE_ID` (default `com.drstanfield.healthroadmap`, the
placeholder above), `APP_ATTEST_ALLOW_DEVELOPMENT`, `APP_ATTEST_DEV_BYPASS`,
`APP_CHAT_DAILY_CAP`, `APP_LAB_DAILY_CAP`. The app's server address is a build setting; the release value is a
placeholder until Brad picks the host.

**Consent** (App Review 5.1.2(i)): before the first chat message, and before the first lab
upload, a screen names Anthropic, says what is sent, that Brad's server keeps none of it,
and that Anthropic handles it under its API terms, which do not let it train on the data,
and may keep it for a limited time (R7: the screen must not read as "kept by nobody";
Brad to confirm the retention wording against his contract). It sends nothing until the
user agrees. The agreement is kept on the phone with a version, so changed wording asks
again, and the chat and upload screens have a "Stop sharing" control that withdraws it. On the upload screen it also turns the Inbox off (US-82).
Before submission Brad updates the privacy policy and the App Store privacy label
(forwarding to a third party that keeps data may count as "collected").
Since 2026-11-15 (App Review 1.4.1, US-52 AC6h) the chat screen's first paragraph says the app
is education, not medical advice (`EducationNote.chatConsent`). It is not sharing wording, so
the consent's version stays v1 and no one who agreed is asked again. My health has a matching
line under its title (`EducationNote.myHealth`, US-73 AC13).

**The plan screen's sentence** (D9, adversary R1): "No health data left your device" is
false once a user has used chat or upload. It now reads "Worked out on this iPhone", which
stays true; the consent screens carry the sharing statement.

**Test vectors** (R3): the tests build a CA, attestations and assertions with openssl from
our reading of Apple's format, so they cannot catch a misreading shared by generator and
verifier. A real attestation and assertion from Brad's iPhone, once enrolment clears, is
owed as a fixture before release; until then the first real device is the test.

**Reviews (2026-10-21).** Design: adversary R1 to R14 fixed, Codex no findings. Code: a
fresh adversary (no blocker; R2 to R7 fixed) and Codex (R2 to R7 fixed; R1 "not wired into
RootView" is by design: the orchestrator wires `ChatView` and `LabUploadButton`). The chat
history order bug it found was then fixed in health-core (orchestrator's call,
2026-10-21): `mergeMessages` orders a question before its answer at an equal
createdAt (ids `u-<t>` / `a-<t>` used to put the answer first from the second exchange),
and `ChatSession.getMessages` reads in that order, so a file saved the old way reads
right before its next save. The app's own re-sort was deleted.

**The record stays the app's.** Lab extraction returns proposed values; the app shows them
for confirmation and writes the ticked ones itself, through health-core's
`bulkAppendValues` in the engine. Chat history is the web's `chat-history.json`, written
by health-core's `ChatSession` in the engine, kept beside the record.

**Where a report comes from (2026-10-22; redesigned 2026-10-25, US-52 AC10 to AC12).**
"+" opens a chooser: Files first, then Photos and Scan (VisionKit's document camera, real
phones only). Brad decided the order on 2026-10-25.
- *Files reaches every cloud.* The Files picker (`fileImporter`, which is
  `UIDocumentPickerViewController`) reaches any folder in Dropbox, Google Drive or iCloud
  Drive through their File Provider apps, and hands the app only the one file or folder the
  person picks, as a security-scoped URL. The sheet says so in one line.
- *Why no cloud lists (Brad, 2026-10-25).* From 2026-10-22 to 2026-10-25 the sheet had
  "From Dropbox" (a listing of the App folder, `Apps/Health Plan by Dr Brad`, and its
  subfolders, through engine doors over health-core's `dropboxListTree`) and "From Google
  Drive" (a Connect button and a pointer to Files). The Dropbox app is an App folder app
  and Google's scope is `drive.file`, so neither could ever show a person's own folders:
  Brad could not see his "Health" folder. Both screens, the doors `labFolderJson`,
  `labFolderFilesJson` and `labFile` (`engine/lab-files.ts`) and their Swift side went in
  one change, which moved the bridge id (D3). Sync keeps its scopes, `CloudSync` and the
  token store; the hosted connector still imports from the App folder (US-35 AC2).
- *Orphans removed (orchestrator, 2026-10-25).* health-core's `dropboxListTree` went with
  its only caller, and the fence no longer allows Dropbox `files/list_folder` or its
  `/continue`. Since US-82 it allows both only for listings rooted at Inbox (`InboxFenceTests`); every other root is still
  refused. The hosted connector's `dropboxListFolder` stays.
- *Consent moved to the send.* The AI consent now comes after a file is picked and read on
  the phone, before anything goes to the server. Choosing a source and signing in to
  Dropbox are not AI steps, so asking first got in the way.
- *Sync screen.* It says what sync does before a connect, names the cloud and folder once
  connected, and draws "not connected" as a phone (`SyncStatusText.symbol`): a struck-out
  iCloud symbol read as "iCloud is off".
- *The account's email (orchestrator, 2026-10-22).* Sync says "Connected to <email>", so a
  person with two Dropbox accounts can see which one is linked. Dropbox's token answer has
  no email, so connect makes one `users/get_current_account` call, as the web's
  `accountEmail` does (verified only, lower-cased); Drive's `about` call, already made for
  the account id, also asks for `emailAddress`; that it answers under `drive.file` alone is
  unverified until a real Google sign-in, so the cloud's name stays the fallback. No new
  scope. The lookup times out after 5 seconds (review R9). A missing email never fails a
  connect. It is kept only in `sync-account-email`, beside `sync-account` in the Record
  folder that backups leave out, never logged, and removed on Disconnect and on "Delete
  all my data". The web's code lives in the widget's adapter, not health-core, so the
  phone repeats the one call in OAuthClient beside Drive's `about`.

**The chat edits the record (2026-11-02, US-67; Brad: copy the web, F11).** The app sends
`edits: 1`, so the server offers the web's form tools, and the `done` line's `proposedEdits`
reach Swift as opaque JSON (`OpaqueJSON`), never read. One engine door, `chatEditsJson`, words
them against the record now, in the person's units; two edit kinds write them through the
usual path (`applyOnPhone`, or `cloudEdit` with its erase guard): `chatEdits` (part
`medications` or `review`, the proposals as received, the phone's day) and the engine's own
Undo edit, passed back as it came. A medication change saves at once with Undo; values,
height and sex wait in a banner with Save and Not now (`Chat/ChatEdits.swift`). A reply to a
question asked before an erase, and a banner made before one, write nothing: `RecordStore.Mark`
(the cloud erase, the eraseEpoch and the phone's erase count) is checked in the write's turn,
and ChatView drops the banners when it moves (US-16 AC2a).

**The chat never pulls a reader down (2026-12-29, US-52 AC29).** `ChatFollow` (following or
reading) decides whether a streamed piece scrolls the list. iOS 17 has no scroll phase, so
`ChatScroll` reads the list's place as a move up, down or none. Any move up means reading; only a
move down near the end, or being at the end, means following. Growth and the keyboard are no move. The web's 100px band is not copied
for leaving, because each streamed piece would pull a finger back inside it. The list is not lazy:
a lazy one guesses heights off screen, and its corrections read as the reader moving up.

**State 2026-10-22.** On the iPhone, chat answers "not available": the education server leaves
App Attest off until `APP_ATTEST_TEAM_ID` is set (`app/lib/app-attest.server.ts`), so chat and lab
upload wait for that secret and the team it names (Brad's personal team P7LB54J2PM now, DR BRAD,
INC. after enrolment; whether App Attest works under a personal team is not known). While a report
is read, the sheet shows where it goes (`LabUpload/LabReadingDiagram.swift`, US-52 AC13): the
report, "Read by AI", the record; it is not kept, and every value is checked before saving.

### D9 · No server telemetry; Clarity with every screen masked (Brad, 2026-10-21, amended 2026-10-22 and 2026-10-25)

The app sends no product events to Brad's server. Health values never enter any telemetry.

~~The usage signal is App Store Connect analytics only.~~ Fell 2026-10-22 (Brad): App
Store Connect cannot show where people get stuck. **Microsoft Clarity** now records
sessions, taps, rage taps and screen flow, as it does for the website, which masks its whole
health tool (`data-clarity-mask` on `HealthTool.tsx`'s root). The app matches that:
- `App/Analytics.swift` masks the whole window (`ClaritySDK.maskView`) BEFORE Clarity
  starts, so every tab, sheet, cover and alert in it is masked. Clarity's docs say a
  parent's mask does not force a text input's, so every TextField also carries
  `analyticsMasked()` (`clarityMask`). Screen names are fixed words (`Analytics.Screen`),
  never a navigation title, which can carry a supplement's name. Nothing is ever unmasked.
  The screens (2026-11-05, US-73, Brad): "Welcome", "Onboarding", "My health" (was "My data";
  "My plan" went with the merged tab), "Chat", "Apple Health metric".
- `AnalyticsMaskingTests` (US-25 AC19) fails if the window is not masked first, if any code
  unmasks, if a text input lacks its mask, or if any file but Analytics.swift calls Clarity.
- **Custom events, fixed words only (Brad 2026-10-25, US-57's usage signal; "Guide seen" and "Guide opened" added 2026-10-26 for US-58; "Alcohol answered" for US-60; "Chat edit proposed" and "Chat edit saved" for US-67; "Health Records asked" and "Health Records imported" 2026-11-02 for US-72 AC13; "Tile explainer opened" dropped and "Jump pill tapped" and "Blood test added" added 2026-11-05 for US-73, Brad; "Lab save all" and "Lab save one" added 2026-11-11 for US-52 AC8b, Fable on Brad's hand-over; the three "Lab review" words for US-13 AC13 and two "Lab upload" words for US-12 AC30; "Upload labs weight", "Upload labs cholesterol" and "Upload labs blood tests" added 2026-11-23 for US-73 AC14, Brad):**
  `Analytics.event` sends `ClaritySDK.sendCustomEvent` with a word from one enum,
  `Analytics.Event`: "Tour started", "Tour tip closed 1/2/3", "Tour skipped 1/2/3",
  "Cloud prompt shown", "Cloud prompt back up", "Cloud prompt not now", "Guide seen", "Guide opened", "Alcohol answered", "Chat edit proposed", "Chat edit saved", "Health Records asked", "Health Records imported", "Jump pill tapped" (any of My health's jump pills, never which), "Blood test added" (a save from the Add blood test sheet, never which test or value), "Lab save all" (the upload page's one Save, for two or more files, once a pick), "Lab save one" (the same for one file; neither carries a count or a name), "Upload labs weight", "Upload labs cholesterol", "Upload labs blood tests" (a heading's "Upload labs", naming the heading, never a value).
  US-78 adds "Medicine list imported" once per saved batch with a new version, including a withdrawal,
  and "Medicines reviewed and saved" once per save with a taking, keep or stop answer. Neither carries metadata.
  US-82 adds "Inbox turned on", "Inbox file read" (once a check, however many files) and "Inbox results saved" (once a review; Brad 2026-12-24).
  US-04 adds "Value removed" once per confirmed removal (2026-12-26), never which test or value.
  US-25 AC93 adds "My health refreshed by hand" on each pull and "New engine without restart" when a newer engine took over
  with the app open (2027-01-01), never which engine.
  The engine names the step and the app maps it to a word; no count, file name or value goes with it.
  Never a value, a tile's name, a test's name, a count or any other text; nothing before Clarity starts.
  An event fired before Clarity starts (a launch finish's "Tour started", S44) is held, the newest 20, and sent
  just after the start's screen name; never under the tests, without an id or after a refused start.
  `AnalyticsMaskingTests` pins the list, so a new word is a test change and a D9 change.
  Views reach the one `Analytics` through the environment (`\.analytics`, set by RootView).
- Second layer: the Clarity project's masking mode is set to **Strict** on its dashboard
  (Brad), which masks all text and images whatever the code does.
- **What masking cannot hide:** where a person taps on a masked layout. On a two-button
  question (Female or Male, a screening yes or no) the tap position can reveal the answer to
  someone who knows the layout, and a wheel's swipe distance hints at a value. The website
  has the same limit. The privacy policy says so. Pausing Clarity on those screens would
  remove the onboarding funnel this amendment exists for: Brad's call (review R2, 2026-10-22).
- On since 2026-10-22: Brad created the mobile project (`z1kbjvj8u6`, Strict masking) and
  `Analytics.clarityProjectId` holds it. Never under XCTest, nor in the UI tests
  (`--ui-testing`). Clarity 3.5.4, exact version.
- **No consent prompt (Brad, 2026-10-22):** "we aren't recording text or images." The app
  never calls `ClaritySDK.consent`. Risk stated to Brad and accepted: Clarity keeps a random
  install id on the phone, and under the EU ePrivacy rule (and the UK's and Switzerland's
  equivalents) storing an id for analytics needs consent whatever is recorded; Microsoft's
  Clarity terms also ask for a consent signal from those users. How the iOS SDK behaves
  without one is not known. Revisit if Clarity stops recording those regions or a regulator asks.
- Apple's Guideline 5.1.3 (no Health data to third parties for analytics) holds because no
  value reaches Clarity. The privacy policy and App Store answers name Clarity, and Clarity
  derives a coarse location from the IP address, declared as Coarse Location.

**State 2026-10-22.** Project `z1kbjvj8u6`, Strict masking confirmed on the dashboard. No
recording had arrived by evening, so the masking check on a real recording is still open.

### D10 · Old app versions stay safe

Any change to merge behaviour bumps the schema version, so an older app refuses the file
(`SchemaTooNewError`) and asks for an update instead of merging the old way. Over-the-air
engine updates (D3) close most of this gap; the bump covers what they cannot reach.

The rule is for merges that could lose or change data. A change that only orders what
merges already keep does not bump. Decided 2026-10-21 by the orchestrator, for Brad to
revisit: `mergeMessages` now sorts question before answer at an equal `createdAt`
(US-52). Codex asked for a chat-history version bump. Not done, because every reader
sorts on read (`ChatSession.getMessages`), so a file an older client writes still reads
in the right order, and nothing can be lost or duplicated. A bump would have cut every
open web tab, Pages fork and CLI off from its chat history until it updated.

Decided 2026-10-22 by the orchestrator, after Codex and an adversary reviewed it:
last-write-wins now reads clock time first and the lamport counter only on a tie (US-10
AC8). No bump, accepted with the residuals below stated. An
older app merges the old way, which is exactly today's behaviour: it can put back an
older value, the bug AC8 fixes, but nothing a current app writes breaks it, and nothing it
writes breaks a current app. The file's shape is unchanged, and the field-stamp invariant
reads the same either way (each side treats the other's merged object as not stale and
reads its field stamps). The cost of no bump: a mixed fleet, older and current clients
syncing one record, can settle a scalar (a medication, a supplement, a reminder setting, a
profile or screening field) on a value that is neither the newest edit nor the highest
counter, and the cloud copy may switch between values on each save until the older client
updates. No rows are lost: append-only arrays, history and erases merge as before. Old
GitHub Pages forks and local CLI or stdio MCP installs may never update, so for them this
residual may never end. Where the file's meta was hand-edited with an offset spelling, an
older client clamps a row to that spelling and a current one does not, so a mixed fleet can
hold the row twice, the second as an `id#dup-…` copy. Nothing is lost. A second residual, from the new rule itself: after one write from a
fast clock to any profile or screening field, the WHOLE object orders by counter until real
time passes that stamp, because each later write stamps past every clock the object holds.
The cost of a
bump: every open web tab, Pages fork, local CLI and stdio MCP refuses the record until it
updates, and the published agent contract (`schemaVersion` 2, docs/agent-access.md) moves.

### D11 · My data: no title bar, one blood pressure, Apple Health's metric page (Brad, 2026-10-22, US-25 AC17)

- **No title bar.** It cost a line for a word the tab bar already says. The "+" and Sync
  sit on the About you header, the unit switch on the Vitals header. With no bar, iOS 26's
  scroll edge effect left rows legible behind the clock (checked in the simulator), so a
  zero-height top inset carries the list's background into the status bar (`solidStatusBar`).
  On an iPad running the iPhone app (iPadOS 26) the window controls sit at the top left, over
  the title: the inset grows to clear their corner (`containerCornerInsets` less the status bar's
  height; zero on an iPhone, because the app is portrait-only and its status bar covers the corner).
  My plan lost its bar too (Brad 2026-11-03, US-25 AC26): "Your health snapshots" heads the
  tiles in the sections' own `PlanHeading` and scrolls with them; same inset, plus `firmTopEdge`.
- **Blood pressure is one engine edit.** `bloodPressure` (`engine/blood-pressure.ts`)
  runs health-core's `appendMeasurement` or `correctValue` for each half on one record and
  returns the first refusal, so both rows land or neither. Two Swift calls in a row would
  save a lone systolic when the diastolic is refused. The record keeps two rows per day,
  as the web pairs them; no new row shape. Replacing corrects the half that changed,
  and health-core saves the other again with the same stamp (US-03 AC13, Brad 2026-12-29), so the
  merge takes or leaves the pair whole. The cost, accepted: another device's fix of the other half
  of the same reading stays in the history only (superseded, 2026-10-22: the unchanged half kept
  its row for that reason). The exact
  same pair writes nothing. A held day is asked about before any half is written, and a
  replace carries the active row ids the user saw (`seenIds`); other ids at save time
  refuse it, as a single value's stale correction is refused.
- **The history replays the day** (orchestrator, 2026-10-22, after a re-check found
  the window-based struck pairs dropping and duplicating values). All the day's rows, in
  order of their instants (`createdAt` in any form, a correction after the row it names, then id), grouped into
  writes, and the writes then put in order: one a slow clock stamped no later than the write it
  corrects comes after that write. A write has one row per half, within 5 s of the write's first row, never a correction of a
  row in the same write unless that row is itself a manual correction less than a second old (the web
  corrects both halves one after the other without a wait, and each correction saves both). Each
  write sets its halves and leaves a snapshot; the newest write with an active row is the pair now,
  the rest are struck.
  One choice beyond the brief: a row merge set aside shows over the pair as it stood but
  does not change it, or a lost write would leak into every later snapshot and into the
  active pair. Ids are per snapshot, so the active and a struck pair never share one.
- **Feet and inches in the engine.** `profile` takes `heightFeet` and `heightInches` and
  calls health-core's `feetInchesToCm`; My data gets `cmToFeetInches`. Same maths and
  rounding as the web's form, no Swift copy (D2). Not unit-dependent, so the cloud's
  unit-change guard does not refuse it. Wheels saved unchanged write nothing, so a metric
  height is never rounded to the nearest inch.
- **A pushed page, not a sheet.** Apple Health's pattern: range picker, headline, chart,
  values. The range logic (`ChartRange`, and what is in view) is hand-ported in Swift and Kotlin, each held
  to health-core's `chart-days-cases.json` and `chart-view-cases.json`;
  values and pairs come from the engine. Days are midnight UTC and the chart reads them
  in UTC, so no zone moves a point to the next day. No target band: the engine has no
  per-metric target to give, and drawing one is a clinical call.
- **Two Charts traps:** a material background inside a chart annotation renders black, so
  the callout uses a solid system fill; and the newest axis label clips unless the marks
  use the `.aligned` preset.
- **Record rows and lab history (US-79 AC31, US-12 AC21).** The web and iPhone show
  readings without grade colours, spoken grades or app-generated targets. Health-core
  groups lab results in `labSeriesRows` and keeps the range the lab printed. A limit keeps
  its comparison sign on the row and in history, including the sign on each half of a
  blood pressure reading. Neither client adds a note explaining a missing grade.

- **A lab test's page (Brad 2026-11-02, US-25 AC25).** A lab row opens `MetricDetailView`, the
  metric page, with its history from the history door's optional `series: "lab"` (D14: an older
  engine fails the read, and the page shows no history). The row itself says it is a lab test
  (`series`), and the page, its kept history ("lab:<key>", `RecordStore.historyKey`) and its adds go
  by that, never by name: a lab test filed as "Weight" is not the core weight (review R1). A value
  is added by a new edit, `labAdd`, in the unit the sheet showed, through health-core's
  `addLabValue` (the web's add too), and corrected by `labCorrect`, the engine's `correct`, in the
  row's own unit and free of the record's units. No row is "used" or carries a limit note: lab tests
  are never graded. A mixed-unit series draws no chart (US-21 AC3a).

**About this measure (US-58, superseded 2026-12-26).** Metric pages link to the library (US-77 AC34 and AC44).
Health-core's `library/links.ts` selects the page and `library/reading.ts` supplies its sections. The old
`screenJson` guide map and per-question guide sheets are retired.

**Added 2026-10-30: medication changes on a metric page's chart (US-25 AC9b, Brad: the web's markers on the phone).** A metric page draws each recorded medication change as a dashed indigo rule (the web's `#6366f1`, `#818CF8` in dark mode), with a dated list below the chart that VoiceOver reads; the rules are hidden from it, so nothing is read twice. The drug-to-metric map, the log projection and the words were the web's (`widget-src/src/lib/medication-annotations.ts`); they moved to health-core's `medication-annotations.ts`, which the web's HistoryPanel and RoadmapStore now import, so there is one source. The engine serves each page's as `markers` (`{id, day, label}`, oldest first) on `historyJson`'s `MetricHistory`. Why there: a marker belongs to one metric page, which already reads `historyJson`; `screenJson` would carry every metric's markers on every draw. Why no bridge change: the contract names `historyJson`'s return only as "MetricHistory JSON", and an older app ignores a field it does not know, as with `guides` (id unchanged, `2d467ff50c66c42d`). An older engine sends none; Swift reads the list leniently (the shared `Lenient` wrapper, `MetricHistory.medicationMarkers`): a malformed marker is left out, a malformed list reads as none. The day is the phone's local day of health-core's `recordedTime`, the time the web's chart plots too: a day slot at local midnight, any other stamp read by `stampInstant`, so V8 and JavaScriptCore agree (adversary R3). The chart's range reaches the markers, as the web's does; the scrub still picks only values (`ChartData.days`).

**Added 2026-10-22.** Number boxes refuse, as typed, what no value can be (`MyData/TypedNumber.swift`,
US-25 AC17b): blood pressure 3 whole digits, values 5+3, doses 5+2; a refused change goes back to
the last accepted text, a loaded value is never cut, and an over-limit loaded value is never
restored (no flip loop). Colours follow Apple Health (AC17c): blood pressure red, body measurements
purple, blood tests blue (their charts; the heading's drop is red since 2026-12-24); the light accent is dark enough for white text (5.35:1) and dark-mode
accent buttons carry black text (`OnAccent`, dimmed when disabled). Controls carry the brand accent (Brad 2026-10-30): pickers' and menus' values, buttons, "+" and Sync; rows that open a value keep their text in the label colour (`.tint(.primary)`, AC17's plain names).

## Build and test

**Layout.**
- `engine/entry.ts`: the one door Swift calls, JSON in and out: `screenJson` (My data and
  the Plan tab's sections and tiles from one read and one plan, with the suggested supplement list, D21; the self-test calls it too,
  so it proves what both screens draw), `planJson` and `sectionsJson` (the parity goldens; the
  self-test also checks `planJson`), and `newRecordJson`, `applyEditJson`, `numberJson`. Every door reads the record through health-core's `ROADMAP_DOC.migrate`
  (shape check, then migration), as the web, CLI and connector do. Health-core's `record-screen.ts`
  builds the rows, plan, topics and questions. The door supplies row ids, document formatting,
  alcohol wording, storefront products, timing and migration reporting. `packages/health-core/test/record-screen.test.ts`
  compares both answers on the records pinned in `engine/screen-golden.test.ts`.
- `engine/shim.ts`: fetch, timers and friends over Swift's natives (D2). `engine/cloud.ts`:
  the phone's `RecordHost` and the cloud doors Swift calls (`cloudOpen`, `cloudEdit`,
  `documentSave`, `cloudErase`, `cloudVisible`, `cloudHidden`,
  `cloudRefresh`, `cloudFlush`, `cloudClose`), D5. `engine/cloud-adapters.ts`: the two
  stores it stands on (the cloud through health-core's REST adapters, the phone's file as
  the mirror), the cloud natives and the failure kinds. All tested in Node by `shim.test.ts` and `cloud.test.ts`,
  which `test:all` runs.
- `engine/reminders.ts`: the phone's reminders, `remindersJson` in `entry.ts`: health-core's
  schedule plus the notification days (D7). Tested by `engine/reminders.test.ts`.
- Health-core builds My health in `record-rows.ts`, with questions in `record-forms.ts`,
  derived values in `record-derived-rows.ts` and screening history in `record-screening-history.ts`.
  The row and form tests are `record-rows.test.ts` and `record-forms.test.ts`.
- `engine/my-data.ts`: the record reader and edits for My health and Settings, each one
  health-core's own (`createEmptyFile`, `updateProfile`, `stampProfile`,
  `appendMeasurement`, `correctValue`, `upsertMedication`, `upsertSupplement`), with
  values in the user's units (US-25 AC7). Not yet through `RecordSession.edit` (D4).
- `engine/lab-adds.ts`: the add sheet's lab adds (`labAdd`, `labAddName`), health-core's
  `addLabValue`, called by `applyEdit` in `my-data.ts`.
- `engine/blood-pressure.ts`: the `bloodPressure` edit (both halves or neither) with paired
  history in health-core `record-pressure-history.ts` (D11). Tested by `engine/blood-pressure.test.ts` and `packages/health-core/test/record-pressure-history.test.ts`.
- `packages/health-core/src/record-forms.ts` builds the medication, screening and supplement
  forms. `engine/my-data-forms.ts` calls `formsAndBasis` to check and save answers
  (only a shown question, only an offered answer, then the web's writes), and
  `metricHistory` (every row of a metric, entered-in-error included, and its medication
  `markers`, health-core's `medication-annotations.ts`). The door is `historyJson`. Tests in `engine/my-data.test.ts`.
- `scripts/build-engine.mjs`: bundles health-core with esbuild (target Safari 17, iOS 17's
  JavaScriptCore) into `HealthRoadmap/Engine/health-engine.js`, and writes the parity
  goldens. Run it before any Xcode build: `node ios/scripts/build-engine.mjs`. Its outputs
  are generated and ignored by git.
  **Minified since 2026-12-04 (Brad's permission; US-25 AC48).** esbuild `minifyWhitespace`
  and `minifySyntax`; identifiers keep their names; no source map. Measured that day, bytes
  raw / gzip: plain 1,173,781 / 295,964; whitespace and syntax 854,263 / 247,933, the one
  chosen; full with `keepNames` 687,338 / 227,574; full 653,131 / 213,260. Every option
  built twice was byte-identical. Why names stay: JavaScriptCore's TypeError text quotes
  the source ("evaluating 'UNIT_DEFS[metric].label'" would read "evaluating 'U[e].label'"),
  and that text is what a Swift test failure or a simulator session shows. Full minify
  would save only about 35 KB more gzip, and load time does not change: on macOS `jsc`
  (cold, median of 15) every option loads in 52 to 71 ms, within the run-to-run noise, and
  the first plan takes 9 to 13 ms. The gain is bytes to download and store. The parity
  check runs the built bundle against the source on `planJson` and `sectionsJson` for every
  fixture; the wider proof is the XCTest suites, which run the built bundle.
- `scripts/release-engine.mjs` (`npm run engine:build`, loading `release-build.mjs`), `scripts/sign-engine.mjs` (run directly), `scripts/engine-keygen.mjs`,
  `scripts/engine-signing.mjs`: signed over-the-air releases into `engine-release/` (D3).
  `engine/bridge-contract.json` is the native bridge's contract; its hash is the bridge id.
  `engine/bridge-optional.json` holds the both-way additions that keep it (D3, D14).
  The bridge id moves when a door or an answer's wire shape changes, not when an existing answer gains a
  declaration (US-25 AC64). Event names stay in the hash. Reader declarations (`unhashedResult`), refusal fields (`refusal`)
  and event payloads (`eventPayloads`) stay outside it, frozen append-only in `engine/__fixtures__/required-answer-shapes.json`.
  The two bridge files are generated from `engine/contract.ts`, the one source (I-2, 2026-11-13):
  edit it, then `npx tsx ios/scripts/gen-contract.ts`; `engine/contract.test.ts` fails
  when either file differs from what it generates. Its optional doors live in
  `engine/contract-optional-doors.ts` and its wire types in `engine/contract-wire.ts`
  (split 2026-12-03, a pure move; `DOORS` spreads the optional doors in at their old place). The same script writes
  `engine/contract.schema.json` (the bridge, neutral, for any platform's generator) and the
  app's Swift, checked in: `HealthRoadmap/Engine/Generated/EngineContract.swift` (the bridge
  id, the doors list, the wire types: EngineEdit, EditOutcome, UnitConversion and the shapes
  they hold) and `EngineDoors.swift` (one typed `door…` method per door on HealthEngine, the
  app's only way to a door). `engine/contract-drift.test.ts` fails in CI on any difference, and
  on hand-written Swift that names a door in a raw `call`.
  **One failure shape, declared ahead of use (I-10 step 1, 2026-12-03, US-25 AC37):** `contract.ts`
  declares `FAILURE`, `{ok: false}` with a `kind` the app branches on (`refused`: the engine's words
  for the person, `existingId` kept for the Replace; `cloud`: the app's own words by reason; `failed`:
  a fault, words for code only) and a closed `reason` list under each, every reason one the engine
  gives today. Two levels, not one flat list, so each platform switches on three kinds, not eight.
  The generator writes it to Swift as `EngineFailure` (decoder and encoder) with `RefusalReason`,
  `CloudReason` and `FailedReason`; a union's literal field other than its tag (`ok: false`) is a
  constant, written and checked, never a case's parameter. A union an answer carries is read too.
  The three reason enums are `open`: a build reads a reason added later as its kind and words
  (`unknown(text)` in Swift), so an engine can add one without breaking an installed build; an
  unknown kind, a missing message or `ok` other than false still fails to decode.
  No door answers it yet, so the bridge id did not move; the producers' `reason` types narrowed to
  the list, and `engine-failure-cases.json` (generated by running them) holds both sides to it.
  Tested by `scripts/release-engine.test.ts`, `scripts/signing-key-guard.test.ts` and
  `engine/bridge.test.ts`.
- `scripts/ui-test.sh`: the UI tests, one at a time, each on a fresh install (US-54).
- `scripts/app-store-shots.sh` and `scripts/app-store-video.sh`: the App Store screenshots, preview and header (US-25 AC10, app-store.md step 6).
- `scripts/sim-run.sh`: the one door to the simulator (US-71 AC7, 2026-11-11). Every session takes turns on
  one device, "HR Shared iPhone" (iPhone 18 Pro, newest iOS runtime), under a kernel lock: `lockf` on a
  file descriptor the wrapper opens in `~/Library/Caches/health-roadmap-sim`. The kernel frees it when the
  holder exits, however it exits, so there is no stale lock to take over (a hand-made mkdir lease came first,
  and review found five races in it; Fable 2026-11-11). lockf's command form was not used: it drops the lock
  when lockf itself is signalled while its command runs on, and its timeout exit (75) is a command's too.
  A perl shim keeps the descriptor while the device steps and the command run in their own process group,
  and stops the group (TERM, then KILL) at the time limit, on a signal, or if the wrapper is killed outright,
  before the lock frees. The device stays booted between runs and a detached sleep shuts it down after 20
  idle minutes. Why: each test run booted its own simulator (load spikes of 33 to 47 on 2026-11-11), and 171
  simulator-runtime processes from runs 9 and 11 days old were still alive. The test scripts here run through
  it. Demos use their own device: a demo hold on the shared one was built and dropped the same day, because a
  second lock with its own lifetime on top of the first kept handing the device to two callers. Tested by
  `scripts/sim-run.test.ts` with a fake xcrun (macOS only; CI skips it). Two slots since 2026-12-13 (Brad:
  "You can use two simulators"): "HR Shared iPhone 2" has its own lock, holder, udid and idle files beside
  slot 1's unchanged ones; a run takes slot 1, else slot 2, through one queue, a lease call stays on its
  slot, and the scripts give each slot its own DerivedData (`{slot}`, `SIM_SLOT`) so two runs in one
  checkout never share one. The limit is two shared simulators, plus the demo device when a demo is run
  with its documented hatch (Brad 2026-12-13: "a third is fine"); sim-run still refuses or stops a run
  while the demo device is booted.
- `scripts/sim-guard.sh`: sim-run's one-booted-simulator guard, sourced by it (US-71 AC7, 2026-11-12): the
  refusal (75) while a device other than the shared ones is booted and the watchdog that stops a run (76) when one boots. Every
  `simctl list` call is bounded, and its whole process group is killed when it ends, however it ends; the
  watchdog runs in its own process group, which gets TERM then, 2 s later, KILL. So neither a hung list nor
  a child it leaves holding the output keeps the lock or sim-run's stderr (review of PR 1435, R1, R5, R6).
  A list that times out fails open and says so on one line. Split out to keep sim-run.sh under 500 lines.
- `scripts/fresh-sim.sh`: builds and starts the app on the demo device, "HR Demo iPhone" (made once by name, never the shared one; only with the hatch in ios/CLAUDE.md), as a new install (app, keychain, settings and privacy answers removed; settings written with `simctl spawn defaults`, as app-store-shots.sh does, live outside the app and survive an uninstall), so onboarding runs from its first screen. Brad's feedback runs start here (2026-10-23).
- `scripts/test.sh`: builds the engine and runs the unit tests (not the UI tests) once in UTC and once in
  Pacific/Auckland. Gotcha (2026-10-21): JavaScriptCore reads the time zone once per
  process, so `setenv("TZ")` inside a test does not reach the engine; the first
  parity test passed in Auckland and failed in UTC for that reason. The zone is set at
  launch with `TEST_RUNNER_TZ`, and a zone with no golden skips (a Tokyo run proved
  the pin reaches the test).
- `HealthRoadmap.xcodeproj`: hand-written, using Xcode's synchronized folders, so a file
  added to `HealthRoadmap/`, `HealthRoadmapTests/` or `HealthRoadmapUITests/` joins its
  target with no project edit. No project generator. One Swift package: Microsoft Clarity
  (`clarity-apps`, exact version 3.5.4, D9), resolved in
  `project.xcworkspace/xcshareddata/swiftpm/Package.resolved`.
- `HealthRoadmapUITests/`: XCUITest on the simulator (US-54); each test needs a fresh
  install, and the app is launched with `--ui-testing` so Clarity never starts.
  Apple's Health sheet (#999, iOS 27.0, measured 2026-11-09): under load its Don't Allow drops
  out of the tree for a moment, and reading an element's `frame` then fails the test, so
  `declineInSheet` reads a snapshot, which throws instead. A snapshot's frame is not in screen
  points (the button read 766 by snapshot, 828 by `frame`; the sheet's window starts 62 pt down),
  so the helper places it against the window's own snapshot at each look. It reads a window's
  live frame once, after both snapshots have read, waits for Apple's OK to have a place, and
  passes only once the sheet's windows are gone; each miss names its own cause (#1032).
- `HealthRoadmap/`: the SwiftUI app, one folder per feature:
  - `App/`: the entry point (`AppParts` makes the engine and the record at a launch), `Relaunch` (both again on a newer engine, D3),
    `RootView` (the tabs: My health, Chat; and the first-run cover),
    `WelcomeView` and `WelcomeConnect` (its cloud connect derives its phase from CloudSync
    each time and keeps no copy, so a relaunch waits on the launch open; US-54 AC2b; a failed open shows
    the Sync screen's words for its problem and offers Try again only where it can help, `failure`, AC2c), `LogoMark` (the logo and, through `scripts/make-icon.swift`, the app icon:
    the original road-to-heart icon, our own drawing, redrawn as Shapes on 2026-10-25; never an
    SF Symbol, traced or not, US-25 AC10), `Analytics` (Clarity, masked, D9), `Colors` (the app-wide colour helpers)
    and `MessageAlert` (the one-button alert every tab uses).
  - `Onboarding/`: the new-user flow (D12, US-54). `OnboardingPlan` (what Apple Health supplied, the first page and
    each page's next and previous, health-core's `phone.plan` through the optional door `onboardingPlanJson`, US-54 AC14),
    `OnboardingSteps` (whether the flow is needed, region units, Health's sex and birth month and year), `TypedAnswer` (a typed
    height or weight and its entry-only unit switch), `OnboardingFlow` (the flow's one named
    state, below), `OnboardingView` and `OnboardingPage` (one screen's layout). A new record's region
    units are health-core's `phoneUnitSystem` through the optional door of that name (US-05 AC8, lead
    M11): Swift sends its tag, time zone, measurement system and the region's own one; a broken engine
    without the door gives no answer, so no starting units are written and the record keeps the units `newRecordJson` made it in (`HealthEngine.regionUnits`, US-25 AC74); no Swift copy, no second answer. The welcome story's first scene draws its made-up values in the same units (`WelcomeStory`, US-05 AC9, lead M16): its first frame keeps the locale's guess and swaps only where the engine disagrees. A confirmed stale weight takes the row's stored kilograms from the engine's `historyJson` with the weight shown in SI, the row's unrounded `number` (`OnboardingSteps.storedKilograms`, US-54 AC12, lead I-5); Swift never reads the row from the record. The tour after it (US-57): `TourState` (the tour's one
    state and its pure `transition`; `TourSight`, the facts My health's list reports), `TourTips`
    (`TourGuide`, which runs it; the three tips, one line each, as the app's own popovers; the step kept
    in TipKit's store; `TourSetup` hides the tour under `--ui-testing` unless `--show-tips`), `TourList`
    (the list's side: on screen, at rest, its anchors, the scroll) and `CloudPrompt` (the one backup
    offer after the third own save). Why: § The tour's one state, below.
  - `Engine/`: `HealthEngine.swift` loads the bundle into a `JSContext` and awaits its
    Promises; `PartsGate.swift` is what refuses once they are frozen or retired (D3); `EngineNatives.swift` is the bridge (D2); `PhoneFiles.swift` the phone's copy
    of the health record and pending marker the natives read and write; `EngineHTTP.swift` its network
    fence (D3); `HealthEngine+Cloud.swift` the typed cloud doors and `HealthEngine+Erase.swift`
    the erase doors. The generated bundle and its `health-engine.json` sidecar sit beside them.
    **Where a bridge door lives (one rule):** a door one feature alone uses sits in that
    feature's folder as `Engine<Feature>Doors.swift` (`Chat/EngineChatDoors.swift`); a door
    the record, sync or erase paths share sits in
    `Engine/` as `HealthEngine+<Feature>.swift` (`+Cloud`, `+Erase`). Both are extensions of
    `HealthEngine`; the core doors (plan, My health, edits) stay in `HealthEngine.swift`. This is
    the split the files already follow, so neither moves.
  - `LabUpload/`: "Upload labs" (US-52). `LabUploadSheet` (the flow), its one
    named state `LabUploadFlow` (a pure `transition`, AC8c), `LabUploadPicks` (what each source
    hands the upload), `UploadSession`, `UploadRunner` and `UploadReviewView` (the shared upload and
    its one page), `LabReadSender` (a send), `LabUploadExplainer`, `DocumentScanner`,
    `LabFileReader`, `LabFileHeld` and `ZipReader`. The per-document path builds 12 and 13 used
    (`importLabs`, `saveDocument`, `EngineLabDoors`) is gone from Swift (2026-11-21); its engine
    doors stay in the contract for those builds.
  - `EngineUpdates/`: over-the-air engines (D3, AC18). `EngineRelease` (pins, bridge,
    limits, address), `EngineManifest` (`ManifestCheck`), `EngineFolder` (staging and
    state), `EngineUpdater` (the check), `EngineBoot` (which engine runs),
    `EngineSelfTest` (the quarantine's test and `QuarantinePort`).
  - `Sync/`: cloud sync (D5, US-25 AC11). `CloudProvider` (client ids, redirects),
    `PKCE`, `TokenStore` (Keychain), `OAuthClient` (sign-in and refresh), `CloudSync`
    (opens the engine's session, follows the app on and off screen, answers the engine's
    `CloudPort` calls), `SyncProblem` and `SyncStatusText` (the words), `SyncView` (the
    screen, from the cloud button on My data's About you line).
  - `MyData/`: the record and its tab. `RecordStore` keeps the record and applies edits
    through the engine; `RecordFile` is the file on disk and the engine steps that read and
    write it; `MyData.swift` is the engine's view of the record and the
    `RecordEdit` the tab sends; `MyDataView`, `ValueRow` (a row, a vitals card, its
    sparkline; the row follows the web's MyDataRows.tsx, without grade colours: "target · date" under the name, the value
    with the previous one in brackets, both served by the engine, US-62 AC8), `ValueEntrySheet` and `DayText` draw it. `SheetSave` is a sheet's save and
    the "Not saved" alert (`refusalAlert`, over `App/MessageAlert.swift`).
    The form sections (US-25 AC8): `FormModels` (the engine's question JSON and `FormEdit`),
    `FormFieldRow` (one question: menu, month wheel, number or dated value),
    `MedicationsSection`, `ScreeningsSection`, `SupplementsSection`
    with `SupplementSheet`. `ScreeningSheet` puts a result's follow-up
    questions under the result, and My health's row repeats the answer once its date is on or after the test (US-77 AC57). `RecordScreeningTestView` adds or edits a screening test; the month wheel shows only at `TestEntry`'s
    month step, then as a row whose tap (`monthAgain`) goes back to that step (US-77 AC55). Value pages (AC9, AC17): `MetricDetailView` (pushed:
    range picker, headline, values, tap to correct, removal only by the person, never automatic), `MetricChart` (Swift
    Charts, scrubbing, the VoiceOver chart descriptor, the medication markers and their
    list, `MedicationMarkerList`), `ChartRange` (which ranges to
    offer), `MetricEntrySheet` (picks `BloodPressureSheet` or `ValueEntrySheet`) and
    `FeetInchesSheet`. `SystolicAdvance` is the blood pressure sheet's move from systolic to
    diastolic (US-02 AC12, root fix R30): one state (idle, asking, pausing) and a pure
    `transition`; the rule is health-core's `bpSysAdvance`, asked of the engine for each systolic
    typed through the optional door of that name (bridge id unchanged), never copied into Swift.
    The sheet runs what the state asks for in `.task(id:)`, so a newer state cancels the question
    or the pause. Only the 800 ms pause is a Swift constant (the web's `useAutoAdvance`).
  - `Reminders/`: on-device reminders (D7). `PhoneReminders` is the engine's answer,
    `ReminderScheduler` keeps the pending notifications equal to it behind
    `NotificationScheduling` (a fake in the tests), `ReminderTaps` sends a tap to My plan,
    and `RemindersSection` is the switch and list in My data.
  - `Health/`: Apple Health (D6). `HealthKitClient` is HealthKit; `AppleHealthSync` runs
    the import and the writes; `HealthReading.swift` is what crosses to the engine;
    `HealthSyncMemory` the anchors; `AppleHealthSection` the row in My data.
  - `AppleHealthMetrics/`: US-56's live heart, sleep and fitness metrics, read from HealthKit
    and never in the record; only the cards' last readings are kept, on the phone (D6, US-56 AC2).
  - `AppleHealthDays/`: US-81's switch, card and saves to the person's own `apple-health.json` (D6).
  - `Plan/`: `Plan.swift` is the slice of the engine's JSON the app reads, evidence included.
    Health-core's `planSections` (packages/health-core/src/plan-sections.ts) sets the sections,
    card order and groups for both the phone and the web's results panel. One plan gives
    `screenJson` both sections and tiles (US-25 AC22). Health-core's `record-screen.ts` calls
    `recordTiles` in `record-tiles.ts` with the phone's unit choices. My health shows the plain
    numbers on rows and value pages (US-77 AC7). The web's Quick Stats keep their tile rules
    (order, words, units, statuses and evidence) in `packages/health-core/src/stat-tiles.ts`.
    `PlanCardView.swift` draws the suggestion rows with the priority badge. `StatusCapsule` still
    follows the rules set for the earlier Plan tab's summary tiles. Swift picks only the
    status capsule's colour: names are plain text, no symbol (Brad 2026-10-23). The capsule
    carries the web's status colours, normal in the brand teal-green (Brad 2026-10-30):
    `Color.status` in `App/Colors.swift`, one map shared with the plan's priority badge,
    the shades fixed per mode so each word passes WCAG AA on its capsule.
    In the earlier Plan tab each card
    rises in once, the first time any of it scrolls into view (`RiseIn`, iOS 18's
    `onScrollVisibilityChange`; on iOS 17 cards are simply there). A section-wide transition
    tied to scroll position faded a section out while it was being read, once an opened card
    made it taller than the screen (Brad 2026-10-23, "Micronutrient base"); a latched
    per-card entrance cannot. The earlier fixes (4fd330bc, then a `.visible(0)` threshold)
    worked on the animation and missed this.
- `engine/fixtures.mjs`: the parity records (the sample, an urgent value reached by a
  correction, a minor, an excluded value, no height). `engine/golden.ts` runs the engine
  from source on each to make the goldens.
- `HealthRoadmapTests/`: XCTest. `EngineParityTests` is US-25 AC1 (every fixture, plan and
  layout, byte for byte); `PlanLayoutTests` pins the sample's web layout and checks that
  no card loses its evidence or ingredients; `RecordEditTests` runs the My data writes in
  JavaScriptCore; `RecordStoreTests` covers the file (AC4) and the plan following it
  (AC6); `DayTextTests` pins the local day; `MyDataLayoutTests` is AC17; `FormEditTests` runs the form answers,
  supplements and history in JavaScriptCore (AC8, AC9). Sync (AC11): `ShimTests` (the
  shim in JavaScriptCore over a URLProtocol stub, `StubHTTP`), `SignInTests` (Keychain,
  PKCE, code exchange, refresh), `CloudSyncTests` (the whole path against a stubbed
  Dropbox with its rev rules), `SyncStatusTextTests`, `LiveDropboxTests` (real Dropbox,
  scratch account, skipped without a token); `ReminderSchedulerTests` is AC12.

**Code for AI agents to read (HARD, Brad 2026-10-21).** This app is written and maintained
by AI agents, so the code is shaped for a reader with no memory of how it got here:
- **One feature per folder, one main type per file**, named for what it holds. A file
  over ~200 lines is split.
- **Every type opens with a doc comment** saying what it is for and, when it serves a
  story, the US-id. Comments say why, not what.
- **Point at the web's twin.** Where Swift mirrors web behaviour (grouping, labels,
  order), the comment names the web file, and a test pins the match.
- **No clever code.** Plain SwiftUI and Foundation, no third-party packages without a
  decision recorded here, no custom operators, no deep generics, no global state. Logic
  that can be a pure function is one, so a test can call it.
- **Clinical logic never lives in Swift.** If a screen needs a clinical rule, the engine
  provides it; Swift only renders.
- **This file is the map.** A new folder or a moved responsibility updates the layout
  above in the same commit.

**Bundle ID:** `com.drstanfield.healthroadmap` (2026-10-25, team KAV75KMV2R, Dr Brad, Inc), permanent once
the app is on the App Store. The earlier `com.drbrad.healthroadmap` was claimed by the free personal team
when the app was first installed on Brad's iPhone, and Apple will not move an id from a free team to a paid one. Enrolment: DR BRAD, INC.
under brad@drstanfield.com, Enrollment ID 726UVSY5YZ, waiting on Apple's check of signing
authority (2026-10-21). The 2015 team (Caddy Limited, b.d.stanfield@gmail.com) expired in
2020 and is not used.

**Measured 2026-10-21 in macOS JavaScriptCore** (the same engine iOS ships): the bundle
gives Node's plan byte for byte in UTC and Pacific/Auckland, at a pinned instant that
falls on different calendar days in the two zones. First plan 10 ms (parse and warm-up),
then about 1 ms each.

- **Tools:** Xcode 26 (required for App Store uploads since 28 April 2026), the iOS
  Simulator, and a real iPhone. Claude Code builds with `xcodebuild`, drives simulators with
  `simctl`, and runs XCTest and XCUITest. Signing, App Store Connect, background HealthKit
  delivery and real performance need the phone and Brad's account.
- **Conformance tests:** `build-engine.mjs` runs each fixture through the engine's source
  (tsx) and through the bundle (Node), and fails if they differ; the app's JavaScriptCore
  must then match the source's goldens byte for byte, with `now` and the time zone pinned.
  Known gap: an Xcode build does not rebuild the bundle, so a build from Xcode after a
  health-core change runs the old engine until `build-engine.mjs` or `test.sh` runs.
- **Stories first:** each feature gets a US-id with acceptance criteria before code (Lane
  B). Tests cite the id.
- **CI:** a macOS runner job. Workflow files are Brad-only.
- **Minimum iOS:** 17 (proposed).

### D12 · Onboarding: four questions, prefilled from Apple Health (Brad, 2026-10-22, US-54)

A new user answers sex, birth month and year, height and weight, one per screen, after one
"Use your Apple Health data" screen, then lands on My plan. Design and reasons:
[onboarding.md](onboarding.md).
- **Why:** the full My data form asked thirty rows before the plan; the plan runs on sex
  and height. Apple Health and Fitness ask these few things first and get out of the way.
- **Writes are the engine's own** (`profile`, `feetInches`, `add`, `correct`), saved as the
  person goes, so quitting keeps answers and a relaunch resumes. No health-core change.
- **Health's sex and date of birth** are now read (new purpose text). Only the birth month
  and year are used, and only once the person continues; the day is never stored.
- **Existing users skip it**: a record holding sex, birth year and height. "I already use
  this" connects the cloud first, then asks only what is missing.
- **No usage event** (D9 holds): App Store Connect retention is the signal.
- **One named state (2026-11-13, iPhone survey S6, US-54 AC5d).** `OnboardingFlow.Mode` is
  starting, connecting, `page(Page, SheetSave.State<Replace>)` or `finished(Page?)`, changed
  only by the pure `OnboardingFlow.transition`, which returns the effects the view runs (pin,
  repin, unpin, connect, finish, save, replace, restart); `OnboardingFlowTests` holds the table. It
  replaced seven `@State` flags (step, editing, message, connecting, birthAnswered, replacing,
  saving). Why: they drifted apart, and each drift was a bug (a double tap saved or connected
  twice, finish ran twice, a silent unlock). A page's save is the sheets' `SheetSave`, so the
  tap claims it in its own turn and "Replace it" carries the row and the weight typed.
  `finished` holds the last page so the cover slides down with it drawn. An answer it cannot
  write (`Landing.unwritten`) keeps the pin. A refusal while the pinned record is no longer the
  one shown (`RecordStore.pinStillShown`, the same `shows` predicate `applyInTurn`'s guard uses)
  is a `restart`: the words show, the page waits, the store repins and the flow is planned again
  from the record now shown by begin's own plan (`OnboardingPlan`). Onboarding cannot close as a
  sheet does, so it plans again instead of refusing for good. The trigger is state, not the
  refusal's text or reason (owner's ruling (c) over carrying `reason` on `ApplyResult`, PR 1570):
  one place, `OnboardingFlow.landing(moved:)`. Any other refusal shows its words and repins. Pin and unpin are effects: begin pins as the first page shows,
  finishing gives the pin back. Lead F3: a save landing after `onDisappear` could unpin twice
  (no live path: the cover closes only through finish).
- **The plan is health-core's (2026-12-19, US-54 AC14).** What Apple Health supplied that still counts (a weight
  only from the last Gregorian year before the phone's day), the first page and each page's next and previous come
  from health-core's `phone.plan` (`onboarding-steps.ts`) through the optional door `onboardingPlanJson`; Swift's
  `start`, `first`, `next`, `previous`, `fresh` and `supplied` are deleted, and a stale Health weight is the plan's
  word (Health gave it, the plan does not supply it). The view sends what it holds (`OnboardingView.planAsk`: each
  answer held or not, the weight and its day, the phone's day as `DayText.iso`, as other doors take a day) and keeps
  the answer as `plan`, data beside the mode, never a mode: begin and a restart await it before the first page
  shows (the cover shows its progress view while starting), a save's landing and Apple Health's connect await the
  next step while the page waits with its save claimed, and Back reads the kept plan as it draws. A changed ask
  plans again (`onChange(of: planAsk)`). An ask that moved while the engine answered is asked again, at most
  three times (`OnboardingPlan.settled`), and the answer shown is the one kept, so a page and its Back come from one
  ask; no ask (an unreadable record) keeps the neutral plan. Neutral path (US-25 AC74): an engine without the door, or an answer that does not
  read, gives `OnboardingPlan.plain`, every page in order from Apple Health with nothing supplied or skipped, no
  summary and no weight taken as stale, so nothing is left unasked; on it, the Continue of an answer the record
  already holds in full saves nothing. The bundled engine has the door. Pinned by the shared table's `phone.plan` rows and
  every start, first, next, previous, fresh and supplied row, replayed by `OnboardingStepsTableTests` in the bundled engine.
- **The cover and the backup offer, one state each (2026-11-13, iPhone survey S9, S16).**
  `Cover` (App/FirstRun.swift) is deciding, welcome, `questions(Run)` (fresh, onlyMissing,
  afterErase) or none, changed only by `Cover.transition` (launched, started, connected,
  finished, erased), which names its effect, finish or startOver. It replaced `firstRun`,
  `decided` and three `@AppStorage` aliases. Why: finish ran from three places, so it could
  run twice; now a second finish does nothing. The eight keys keep their names, so no
  migration: `FirstRunKeys.persist` writes them, and finishing now clears the run's flags.
  After an erase the view takes the Apple Health page out of the plan
  (`OnboardingPlan.withoutHealthPage`, US-72 AC10a), at the start and on Back.
  Welcome's Start on a full record finishes too (S34), so its saves count. An unread record
  (`store.myData == nil`) sends `needs: nil`: the cover closes without finishing and
  `onboarded` stays false (S42). The first launch that reads the record decides: questions if
  it lacks answers, else a finish at launch (`launched` with welcomed, not onboarded and a
  full record), which also catches a phone left welcomed-but-not-onboarded before S34. An
  unread record at launch finishes nothing. `Offer` is idle,
  `offering(backUp:)` or sync, replacing three Bools; Back up leaves `prompting`, which closes
  the prompt, and Sync opens in its onDismiss, so two sheets never overlap. One
  `.task(id: offerAsks)` holds the 1 s wait, so a newer ask restarts it. `FirstRunTests` holds
  both tables. Open: a remote erase while the backup or Sync sheet is up (S9 fault 1) waits for
  a simulator probe. Every sheet below the tabs is presented through the closing modifier
  (`sheet(isPresented:closeAsksOffer:)`, App/SheetClosed.swift), or calls the same `sheetClosed`
  action from its own onDismiss, so the cover's look happens at its close (S65, 2026-12-03). Not a
  document's preview or the plan card's dialog: their only close signal is a binding that can
  change mid-dismissal, so they wait for the next tab change or return to the app.

### D13 · "Do you drink alcohol?": one profile answer, the engine drops the card (Brad, 2026-10-31, US-60)

Only the reduce-alcohol suggestion has a Dismiss button (keyed off its id in
`PlanCardView`), shown while the card is on the plan. It opens the app's usual
confirmation dialog, attached to the button so its arrow points there. Unanswered:
"Do you drink alcohol?", "I don't drink" or "I drink". A drinker (Brad 2026-11-01): "Do
you still drink alcohol?", "I've stopped" (saves `none`) or "I still drink", which saves
nothing and shows one line in an alert on the same button (`messageAlert`, no title):
the card stays because its advice applies to anyone who drinks, and About you changes the
answer. A non-drinker has no card, so no question: the engine has already dropped it. Any
save is checked against the screen recorded at the tap. The question's words come from
health-core's `appAlcoholQuestion` through `screenJson`, on the reduce-alcohol suggestion,
and Swift draws them (US-60 AC7); so are the Dismiss word and the dialog's buttons, and
Settings' Alcohol choices come in `myData.alcoholAnswers` (US-60 AC8, lead M22). Swift
keeps only VoiceOver's hint. Plan:
[docs/drafts/alcohol-question.md](../docs/drafts/alcohol-question.md).
- **The answer is a profile field** (`profile.alcohol`), written by the engine's own edit
  (`{kind: 'alcohol'}` in `engine/my-data.ts`, health-core's `stampProfile`), so it merges
  field by field like the rest of the profile. "Not answered" in About you writes null, as
  every cleared profile field is stored, so a clear merges as a write.
- **Swift never filters cards.** "I don't drink" reaches the engine, which stops sending
  the card. The plan animates on the answer alone (`.animation(value:)` on it: the save
  lands after an await, outside any `withAnimation`), so the card fades out and the rest
  close up while nothing else on the plan animates.
- **Asked again only on a tap.** "I drink" keeps the card; its Dismiss now asks whether
  they still drink (it once vanished, which left a drinker who had stopped no way off the
  card but About you).
- **No new bridge.** The edit and the field ride the existing `applyEditJson`/`screenJson`
  doors; the contract file is unchanged. Swift reads the field leniently, so a value it
  does not know shows as "Not answered", never a broken My data.
- **Usage signal:** Clarity's "Alcohol answered", sent from the plan's dialog only, once
  saved ("I've stopped" counts; "I still drink" saves nothing and sends nothing), never
  the answer (D9). The chat allow-list (`ChatClient.contextKeys`) carries health-core's
  new `alcohol` key, so the chat knows a non-drinker.

### D14 · Dr Brad's products on the US plan: the App Store storefront decides (Brad, 2026-10-31, US-61)

**Superseded 2026-12-21 by D21 (US-80):** the products moved from the plan's cards into the suggested supplement list; the
storefront is now passed as its code. What follows is history.

A known adult whose App Store storefront is the US sees, on each mapped supplement card, the
product that holds it (MicroVitamin+, or Sleep on Melatonin alone, US-07 AC35), and under the last
Supplements card one line saying Brad owns the company. Everyone else sees the plan as it
is. Spec: docs/user-stories.md US-61.
- **Why the storefront.** StoreKit's `Storefront.current` is the App Store country of the
  Apple ID, the same market the app is sold in, and needs no permission, no location and no
  network call of ours. The phone's region is a display setting anyone changes; the record's
  units say nothing about the market. Nil (no Apple ID, StoreKit cannot say) keeps the saved
  answer and writes nothing; with nothing ever saved it is not the US (`AppStoreCountry.remember`).
  `AppStoreCountry` keeps the last answer in the app's defaults, so a launch draws the plan
  at once with it; each return to the app asks StoreKit again (the storefront changes only in
  Settings) and a change redraws (`RecordStore.follow(storefrontIsUS:)`). Under the tests it
  is always false. DEBUG only, compiled out of Release: the launch argument
  `-StorefrontCountry USA` (or `NZL`) stands in for StoreKit, for simulator checks.
- **The engine stays the one source.** `screenJson` takes `isUS` as a new last argument and
  answers `plan.usProducts`: health-core's `usProductSections` (us-products.ts, the web's own
  overlay), the sections ready to draw. It applies the adult rule `medicinesShown` itself, the
  web's. Only `true` counts. Every word, link, card choice and place is the engine's, so a
  wording or mapping change ships over the air (D3), and an engine release that empties the
  mapping removes the blocks (no kill switch, Brad). `plan.sections` stays the web's
  `planSections`, product-free; `usProducts` is left out when no block shows. Swift decides
  nothing: it draws `usProducts` when present, else `sections` (simplified 2026-11-01; the
  first cut had Swift and the web each place blocks, swap text and add the line).
  **Host pin:** decoding refuses a block whose link is not https on `microvitamin.com` (host
  compared without case), and then the whole `usProducts`, so the plan shows plain: a signed
  engine can choose among those product pages but cannot point a link anywhere else.
- **No bridge change (corrected 2026-10-31, adversary review).** The change works both ways,
  so the id stays `2d467ff50c66c42d` and over-the-air engines keep reaching builds 3 and 4.
  An older app sends four arguments: `isUS` is undefined, so it gets no blocks. An older
  engine ignores the fifth argument and sends no `usProducts`, which Swift decodes as none.
  `isUS` and `usProducts` are recorded in `bridge-optional.json`, not the hashed contract
  (D3). `usProducts` changed shape on 2026-11-01, from `{blocks, ownershipLine}` to the
  sections ready to draw; no build before US-61 reads it, so the change is safe for builds 3
  and 4. A first cut moved the id to `d0ffd9e53f8499b3`, which would have cut builds 3 and 4
  off every later engine; it never shipped.
  **The rule:** `bridge.test.ts` pins the id as a literal. A real bridge change (anything an
  older app cannot do without) moves the id and updates that literal; `bridge-optional.json`
  is never a way around one, only a place for additions that work both ways.
- **Costs, accepted (2026-11-01, review of the /simplify change):** for a US adult, `screenJson`
  ships the sections twice (`sections`, product-free, plus `usProducts`, ready to draw), and the
  plan's `ms` timing includes the overlay. A product link that fails the https microvitamin.com pin
  drops the whole overlay, so the plan draws plain and nothing records it; only a bad signed engine
  can cause that, and plain is the approved non-US view.
- **Taps only, no new Clarity word.** The links carry `utm_source=health-tool&utm_medium=ios`,
  so taps and orders show in Shopify, and nothing from the record enters a URL. No impression
  is counted: a Clarity event would add a word to D9's fixed list, which US-61 leaves as it is.
- **Tests:** `ios/engine/us-products.test.ts` and `bridge.test.ts` (Node), `USProductsTests.swift`
  and `EngineBridgeContractTests.swift` (XCTest). Both directions: the Node test calls
  `screenJson` with an old app's four arguments; the XCTest runs the plan on a stand-in for an
  engine before US-61 (four arguments, no `usProducts`).

### D15 · Lab results printed as a limit: the engine says them, Swift draws them (Brad, 2026-11-02, US-12 AC20)

A lab result printed "> 60" or "< 5" is saved with its comparator. The engine owns every
word: My data, the metric page, the lab review and the plan tiles get strings with the
symbol, and the grading rule ("only when it decides") runs in health-core. Swift only draws
a limit point hollow, off the chart's line, from `historyJson`'s optional `bound`; an older
app finds no number in "< 2.0" and leaves the point off the chart. The phone's chat sends a
limit as `limits` only, never the field's hidden representative, and `limits` joined
`ChatClient.contextKeys`, which moved the bridge (build 5 takes no over-the-air engine from
this release on). Apple Health never gets a limit (device-export.ts). The phone sends no
`product_events`, so it has no count of limits.

### D16 · My health: one tab, laid out by the engine (Brad, 2026-11-05, US-73)

My data and My plan became one tab, My health, beside Chat (seven prototype rounds, draft PR
842). Swift places no suggestion: `screenJson`'s `plan.topics` (health-core `topicSections`)
puts each in a topic's cards or on a row (a medicine question by key, a screening group by
id), an urgent one in both. `HealthPage` reads it once per draw (`RecordStore.draws`: an edit,
and also a redraw at foreground, midnight or a storefront switch, which moves no `revision`;
review round 2), with the two series below, and turns it into `[DrawnTopic]`, every topic's parts in order, which `MyDataView`
only maps to views (US-73 AC32). `HealthLayout.drawn` makes the same value from the engine's layout, and that is drawn when it holds exactly what `HealthPage.held` lists from the record and the plan; else the app's own order is (US-73 AC33). `screenJson` is asked for the layout only when the engine also answers `phoneWordsJson`, and with `hasSettings`, so the words still send people to Settings. `HealthPage.drawn` reads the
suggestions back out of that value, so a test on it is a test on what the view is given (each suggestion exactly once; an urgent one in its card and on its row). An unknown
topic goes under Other, and with no layout every card does, so nothing is dropped. An urgent
card leads its section and the red banner scrolls to it. The waist-to-height row reads
`historyJson`'s `whtr` series with metric `whtr-summary` for the newest two rows and the trend (US-25 AC61). Older engines ignore the metric and return all rows. An answer with a layout carries the ratio itself (`myData.whtr`), and then the series is not asked for. The eGFR row is the plan's current eGFR (its tile, on the day and
from the source the `egfr` series' `plan` names, a lab limit included), the series giving only
the previous value and the trend. Both series read the plan for the day drawn, so
`RecordStore.chart` keeps them per draw as well as per `revision` (review round 3); until the
page's task reads them again, the page draws the last ones. It opens its source's page, and creatinine's and the lab
eGFR's pages link to each other; the lab's own eGFR row leaves Blood tests only while the eGFR
row stands for it. The tiles are gone: each tile's explainer sits on its row's page
(the engine's `myData.planRows.tilePages`; the rows built from the plan come from that field too, US-62 AC60). The add sheet searches through the optional door `labSearchJson` and adds
by name in one place (`RecordEdit.labAddName`); an engine without the door lists the record's
own tests only. About you, units, alcohol, reminders, Apple Health and the record sit in a
settings sheet behind the person button; its close lets a due backup offer show (US-57 AC8).
The review prompt waits for a plan card on screen (US-25 AC10). The tour's three tips anchor on
the tab in Brad's words (US-57, approved 2026-11-05).

**The tour's one state (2026-11-27, US-57 AC12).** Tip 3 failed twice under timing patches (a
late attach after a 700 ms sleep, then a second scroll after one), because TipKit decided when a
tip showed: a `popoverTip` presents on its own when its rules turn true, and on iOS 27.2 one whose
row is created after that never presents. My health's list creates the Blood tests row only when
it scrolls near. Worse, TipKit's wrapper hid the heading's scroll id, so the scroll to it did
nothing: on main it failed 10 of 10 (docs/gotchas.md). Now the app owns it.
`TourState` (`notStarted | waiting(step) | bringing(step) | showing(step) | leaving(step, then) | finished`) changes
only through its pure `transition`, with a table test. A due tip shows when the list reports, through
`TourSight`, that its anchor is on screen and the list is at rest (`onScrollPhaseChange` for the
person's and iOS's scrolls, iOS 18+; below that, never known). Off screen at rest, it scrolls the
anchor in (`bringing`) and shows the tip once the anchor has arrived: it sits where the scroll puts
it (top or middle), or the list can go no further that way, read from the scroll geometry
(`onScrollGeometryChange`, iOS 18+). Three things were measured on iOS 27.2 first: the scroll phase
does not report a scroll the app starts; `withAnimation`'s completion fires at once for a List (it
looped); and an instant `scrollTo` into the lazy list lands short of a row not yet drawn, so only an
animated scroll reaches Blood tests. No iOS 17 runtime was run: there the list reports neither the
scroll phase nor its geometry, so a tip shows once its anchor is on screen, possibly while the
person's own scroll still moves. A tip waits while anything else is presented in the window, read from
the window. A step saved by an earlier build ends at the upgrade (`Tour.keptByThisBuild`, owner
ruling); one this build saved resumes. "Where the scroll puts it" has 12 points of slack: the row ends 5
points above the list's edge (section spacing). Below iOS 18 the anchor on screen counts as arrived.
A tip also waits while the first-run cover slides away: a scroll asked for then did nothing. A scroll to the top from a tap by the clock, the person's own scroll or a redraw never
loses a due tip. The next tip, and tip 3's
upload, wait in `leaving` until the popover's view has gone, so two presentations never overlap. No
timer decides anything. The popover is SwiftUI's own (`.popover`, compact adaptation `.popover`):
a tap outside only dismisses it, as Apple's popovers do, and counts as closed. TipKit only keeps
the step (`Tour.step`, the same parameter as before, so a phone mid-tour resumes), in the store that
already has the demo record's folder and the UI tests' fresh start. Rejected: driving TipKit's
`popoverTip` from the state (its presentation stays TipKit's, the part that failed), and a full-screen
overlay (it would hide the row the tip explains and needs its own VoiceOver focus handling). Clarity's screen is "My health", with two
new events, "Jump pill tapped" and "Blood test added" (D9, Brad 2026-11-05). Sleep and Fitness
read Apple Health in their own view, so a live refresh never rebuilds the list.

**Documents at the foot (2026-11-09, US-73 AC12, the web's `HealthRecordsSection`).** The letters
and scan results the app files are listed after the sections: "Scan results", then "Documents",
newest first by health-core's `byNewestDocument`, the web's order too (Brad 2026-11-09). The engine
builds the list (`record-documents.ts` `documentShelf` with the formatter in `engine/documents.ts`, `myData.documents`):
live rows only, never a lab archive row (health-core `isLabArchiveDocument`), with the web's kind
labels, now health-core's `DOCUMENT_TYPE_LABELS`. A row pushes `DocumentPage`: the markdown drawn as
SwiftUI text by `DocumentText` (no web view; links lose their target, since the words come from an
uploaded file), and "View original file", which reads the original by document id through the
optional door `documentOriginal` (`RecordStore.original(of:)`, only with a cloud open) into a
temporary file for Quick Look, removed when the preview closes; the read is cancelled if the page
goes, and `DocumentPage.sweep` clears leftovers when a page opens. Only the web's passive kinds open,
by one rule both clients use (health-core `file-kinds.ts` `originalPreview`, US-14 AC14): the engine
sends each original's `previewName`, and Swift keeps no table; with no name (an older engine) nothing
opens, stricter than the rule, never looser. The engine's `original.previewName` is the only rule
for which originals open, so Android can share it: the phone keeps no second list, and the engine's
signature is the trust root for this field, as for everything else the phone shows (PR 2204 review R1). The engine
completes legacy rows with the web's defaults and Swift decodes the list row by row (review R1). No delete on the phone yet: the engine has no
document delete door, and the web's delete is its store's own tombstone (Brad's call).

### D17 · Home screen name: "Dr Brad" (Brad, 2026-11-23, US-25 AC29)

The name under the icon (`INFOPLIST_KEY_CFBundleDisplayName`, Debug and Release) is "Dr Brad". About
11 to 12 characters fit under an icon, so "Health Roadmap" showed as "Health Roadma...", and Apple
wants it a recognisable short form of the App Store name, "Health Roadmap by Dr Brad". The store name, bundle
id, target, scheme and CFBundleName stay. Directions and the notification title use the same name
(Brad 2026-11-23, option a). The four permission prompts (camera, Health read, Health write, health
records) open "This app …" instead (Brad 2026-11-23); the rest of each sentence is unchanged. The too-new-record message says "A newer version of this
app" (Brad 2026-11-23). Pinned by
`ios/engine/home-screen-name.test.ts`.

### D18 · The record build: the record plan on the phone (Brad, 2026-12-10, US-77)

- **What:** the engine's screen and plan doors run health-core's `computeRecordPlan`, not the full plan. My health
  shows the record plainly (no grade, status, target or colour chosen by a result), plain-number tiles with their own
  "what it is" lines, the always-shown lifestyle cards, screening by a named authority with Dr Brad's view as fixed
  notes, and past screening tests. The web, the command line and the connector keep the full plan; the chat answers from the saved record and general education (US-15 AC110).
- **Why:** one record, shown plainly, with general information beside it; the full plan's grading and medicine
  cascades stay where a doctor-facing view belongs. Rules as built: `health_roadmap_algorithm.md` section 14.
- **Named parts:** `ios/engine/engine-inputs.mjs` lists every health-core file the bundle may read;
  `record-bundle-guard.test.ts` keeps the full plan's parts and words out of it.
- **Question cards:** static guides opened from question rows, the same words for everyone, with sources. No value
  picks a card or its text. The text, who is offered which card (a known minor by birth data, plan or not) and where
  each sits are health-core's (`library/question-cards.ts`, `placeQuestionCards`), carried in the screen answer's
  optional `plan.questions` from the same call; `HealthPage.Questions` only reads it, and none means no question rows (US-77 AC32).
  A question with a `suggestionId` opens from that suggestion. Older apps keep its separate row.
- **Library pages (US-77 AC34, AC35):** health-core's `libraryReadingJson` decides how a page reads: sections, word
  groups, drawings, the urgent ground, and (AC35) each list's layout (steps, rows or bullets), whether rows share a label
  column, each item's `whole` and its text with the label's space trimmed, the About link's `label`, and `foldSources`
  (pages fold, question cards show them open). Swift (`LibraryReading.swift` `ReadingList`) draws these as sent and
  keeps no copy of the rule. A field left out, or a layout this build does not know (`LibraryListLayout` is an open
  enum), takes the neutral path (US-25 AC74): steps or bullets by the list's `ordered` flag, no label column, the
  item's label then text as sent, the page title alone, sources open. Each client still decides one thing itself: the
  iPhone stacks every label above its text at an accessibility text size; the web drops the column when its width is
  narrow (a container query in `library.css`).
- **Library drawings as data (US-77 AC37, 2026-12-18):** waist to height is drawn from health-core's scene
  (`library/figures/`, format version 1), served with its palette, Increase Contrast weight and thinnest line by the
  optional door `libraryFigureJson(id)` (null for a figure with no scene; the bridge id is unchanged). The engine checks
  every registered scene with `validateScene` once when it loads; the door only looks up. Why: one picture, one source;
  the web draws the same scene (`FigureStage.tsx`). Released iPhone builds read this format strictly. A scene that uses
  anything a shipped build does not know (a new field, kind, easing or version) draws nothing on that build, and its
  words stay. So existing scenes stay inside what shipped builds read; a scene needing something new carries the next
  version number. `FigureScene.swift` checks structure (version, keys, kinds, easings; `SceneArt` the colour names) and
  only the values its own code needs to be safe (keyframe times strictly increasing within 0...1, two keyframes or
  more, aspect, duration, segment ends, stroke width and radii above 0, a trimmed layer of one shape, the array caps);
  `validateScene` owns every other value, since a scene only arrives from a signed engine that checked it. The shared
  table `figure-scene-cases.json` pins the two readers together. `SceneDrawing.swift` follows the format's paint rules
  (scene.ts): each layer one group under its opacity and its own clip, each shape filled then stroked, round strokes
  round-capped and round-joined, others butt-capped and mitered at the answer's `miterLimit` (AC43; the system default without it), trim only on one shape. `Track.at` samples as
  `sample.ts` does (`figure-sample-cases.json`). Per US-25 AC74 Swift keeps no copy of the drawing: without the answer
  waist to height draws nothing and the page keeps every word. `FigurePlayback` stays the iPhone's playback machine; a
  scene's progress is its animated clock. Since AC39 all four drawings are scenes, and Swift draws none of its own
  (below). One `FigureGround` draws every drawing's ground
  from a top and bottom colour pair. Exported frames of the Swift drawing and the scene matched to anti-aliasing only.
- **The drawing's rules from the engine (US-77 AC43, 2026-12-19):** `libraryFigureJson`'s answer also carries the
  miter limit and the drawing's and Replay's accessible names (`figureLabel`, `replayLabel`), and `libraryReadingJson`
  says on each list in a drawing's section whether its steps go with the play (`tiesFigure`, health-core
  `tiesSteps`); the web reads the same flag. All optional fields, so the bridge id is unchanged. Per US-25 AC74 an
  engine before AC43 gets the neutral path, not a Swift copy: the system's default miter limit, the drawing and Replay
  hidden from VoiceOver (`spoken`), no step marked. Swift holds no 4, no "Illustration" or "Replay", no tie rule.
  The playback table is health-core's `figure-playback-cases.json`, replayed by `LibraryFigureTests`; the machine
  itself stays in Swift, since an animation's completion cannot wait on the engine.
- **Guides in context, no Guides list (US-77 AC44, 2026-12-20, owner ruling):** every library page opens from a link
  where it belongs, never from a list. A measure's page links its About page (`aboutPageFor`); the three pages no
  measure owns come from health-core `guideLink(place, key)` through the optional door `guideLinkFor`: protein at the
  foot of its question card ("Read the full guide"), urgent care on blood pressure's page. The doctor
  questions page and its Settings link went on 2026-12-24 (US-79 AC36). Swift names only the place it draws
  (`GuidePlace`); which guide, and its words, are health-core's. An engine without the door links none (US-25 AC74).
  The library's optional door methods are generated into `EngineLibraryReading.swift`, so `EngineDoors.swift` stays
  under the size cap. Bridge id unchanged.
- **An optional door may take a trailing optional argument (US-13 AC31, 2026-12-26):** the FIT row needs the app to say
  it can draw it, or an installed app would save a tick its person never saw. The four upload doors take `fits`, listed as
  `optionalArgs` in `bridge-optional.json`. Left out, a state or event holding a FIT choice is refused as before. The
  usage door and the Inbox read a finished review leniently, or the Inbox would offer a saved file again. An older engine
  ignores the extra argument, and Swift sends `reviewedFits` only when the view held `fits`. A letter's screening row
  (AC33, 2027-01-01) has its own argument, `letters`, because installed apps already send `fits` and draw no such row;
  Save writes only `reviewedLetters`, and the row reuses the FIT row's type and views. No new door, bridge id
  unchanged. The four methods and the row's types are generated into `EngineUpload.swift`.
- **Blood pressure as data too (US-77 AC38, 2026-12-19):** the blood pressure drawing moved to health-core's scene
  (`library/figures/blood-pressure.ts`) and `BloodPressureFigure.swift` is gone; the iPhone draws it through
  `SceneDrawing`, the web through `FigureStage`, and without the answer it draws nothing (US-25 AC74). The format stays
  version 1 and gained four features, because no build holding `FigureScene.swift` has shipped: a `rect` shape with
  circular corners (radius clamped to half the shorter side; the iPhone draws Path(roundedRect:style: .circular), the
  web a native rect), a layer `transform` (turn about the origin, then move; shapes, clip and gradient alike), an
  elliptical `arc` path segment, drawn as cubics by one rule on both clients (`arc.ts`, `SceneCommands.arcCubics`), and
  named `phases`, so a track runs on a phase's eased progress (`Track.at` takes its window as `FigureScene.read` reads
  the scene). Why: the simplest format that draws every part exactly, before it locks at the first build that ships the
  reader. Continuous corners were dropped for circular ones (sub-point differences at the ends of limbs); traced
  keyframes for arcs and phases (the answer fell from 49,927 to 8,873 bytes). Each client resolves a layer at a moment
  into draw commands before painting: health-core `resolve.ts` (the web paints it as SVG) and `SceneCommands.swift`
  (`SceneDrawing` paints it with Canvas); `figure-command-cases.json` pins the resolved inputs each painter is given
  (matrix, gradient ends, clip and shape geometry, stroke width, trim, opacity). How each painter applies them, about
  35 lines per client, is not run by a test. A trim is allowed only on a layer of one path or line: a rect or an
  ellipse has no start the clients agree on. Once a build ships, a new need
  takes the next version.
- **2026-12-29 (US-77 AC36, AC53).** Suggestion descriptions and steps precede the drawing and legend. All stages loop after a cancellable two-second rest. The drawing handles pause and restart. Reduce Motion keeps step selection only. The engine supplies the optional pauseLabel hint and keeps replayLabel for released clients. My health omits the waist prompt in topic layout and links the guide from the ratio question.
- **A drawing on a suggestion card (US-77 AC53, 2026-12-26):** a card's drawing, legend and steps come as the optional
  `Suggestion.figure` (health-core `library/figures/cards.ts`). `CardFigureView` draws them with the library's `FigureStage`,
  `NumberedSteps` and playback, and `SuggestionRow` fetches the scene by key through `libraryFigureJson`, so opening the
  card waits for nothing. Why data on the card and not a card id in Swift: the next cards arrive by engine update. A new
  drawing must use only what scene format version 1 has, or installed apps show its steps without it.
- **All four drawings as data (US-77 AC39, 2026-12-19):** waist measuring (`library/figures/waist-measure.ts`) and ApoB
  (`apob.ts`) moved to health-core's scenes too, so every library drawing is one scene that the iPhone draws through
  `SceneDrawing` and the web through `FigureStage`. `ApoBFigure.swift`, `WaistMeasureFigure.swift` and `FigureInk.swift`
  are gone, with `StagedFigure` (a section's drawing is now its `SceneArt`) and the Swift path helpers; `FrameSpace`
  moved to `SceneCommands.swift`. Without the answer no drawing is drawn and the page keeps every word (US-25 AC74).
  Version 1 grew by three features, each in the schema, the Swift reader and both painters: a `radial` gradient
  (centre and radius), an optional `opacity` on a gradient stop, and an optional `scale` on a layer transform (x and
  y, applied before the turn). On the iPhone the context now takes the layer's matrix, carried into points, as an SVG
  group does, so strokes, clip and gradient scale with the layer on both clients; shapes stay laid out in points,
  because SwiftUI flattened small corners drawn in frame units. A layer flattened by a scale of 0 draws nothing. A
  layer's opacity is set on the context its group is drawn into, so the group composites once, as SVG's does. Why each: the ApoB particles are lit by a radial gradient and HDL fades to a
  translucent edge; the rib shading fades from clear; the ApoB marks pop out from their foot and the waist tape's ring
  widens with the breath and settles snug, which a scale says in one track where moving every point would not.
- **Separate cards on each topic's colour (US-73 AC28, 2026-12-26, owner; replaces AC27's one card per topic):** My health
  is a `.plain` List with no gaps, because an inset-grouped one cannot colour the space between its sections. Every row,
  the page's own top and notes too, takes `bandRow(_:)` (`BandRow.swift`), whose background draws the topic's colour edge
  to edge and, over it, that row's part of a white card. `BandRow` is the one value that says which part: `bare` (a
  heading or a note, straight on the colour), `whole`, `top`, `middle` or `bottom`; the card's corners, the half gap each
  card brings and the hairline all follow from it. Nothing is measured, so a row List makes late looks right at once.
  `BandCard` gives each item its part. `banded` puts a topic's colour in the environment (`topicBand`), adds the heading
  and leaves room under the last card. The colour is `myData.topicLabels[].band` (health-core `TOPICS`); an engine
  without one, or a value that is not "#RRGGBB", gives the page's grey, which rows outside a topic also have. The symbol's
  colour is `tint` beside it, the web's own; without one, `HealthTopic.style`. A category title shows only beside a
  priority badge (`PlanCard.badge`); every other label inside a card is a `CardLabel`, the web's quiet one.
  A plan card, a run of `PlanCard.grouped`, is one row (`PlanCardView`), and its ForEach id `card.<first suggestion>` is
  the scroll id; numbers, medicines, screenings and supplements are one row each, `BandCard`'s parts of one card.
  `CardRowStyle` makes a whole card row one button of at least 44 points, since a plain List's own row button would also
  take taps in the coloured margin. A symbol is a `HealthSymbol`: an SF Symbol's name, or our own artery for Cholesterol
  (`HealthSymbol.swift`, shapes in a 24-point square, sized by a hidden `circle.fill` so it follows the font).
  `LiveCardsSection` reads Apple Health and hands its rows to the topic, so a live refresh still redraws that topic
  alone. The supplements keep a `Section`, since their refusal alert hangs on it.
  A row is closed to its title, Sources mark and chevron (US-73 AC18, 2026-12-21); its `expanded` state opens
  `SuggestionDetails` (the description first), then the product block and Dismiss.
- **One Medications card:** both topics draw `MedicationsSection` from health-core's medicine rows
  (`record-medicine-rows.ts`) and edit in one sheet, opened at full height so the dose shows once a medicine is picked
  (US-25 AC82). Step-up answers stay in the file untouched.
  **Amendment (2026-12-21, US-06 AC38).** A recorded Metformin formulation and dose adds an editable row below
  the SGLT2 inhibitor. The sheet offers one choice for formulation and daily dose together.
- **Health Records medicines and schema version 5 (US-78).** The phone and cloud session carry provider versions
  (`medicationRecords`) and choices (`medicationDecisions`) inside the record. The first row in either log requires
  version 5. Both stay out of chat and connector answers. The required bridge and its id stay unchanged. Hold this
  engine for the matching app build because installed builds accept only their own schema version over the air.
  Under Cholesterol's Medications card, `ProviderMedicineSection` draws the groups from `medicationListJson`
  once for both topics, even when disconnected. An empty or unavailable list hides the card. The review row
  is one 44 pt button counting `medicationReviewJson` offers. The sheet shows names, directions and existing answers.
  “I take this” reveals form and dose groups with no default. “I don't take this” dismisses. For “Do you still take this medicine?”,
  Yes keeps the plan answer and No stops it. Both reducers replay `medication-review-cases.json`. Save claims the draft synchronously on tap, then sends the snapshot and
  choices through `medicationReviewSaveJson` in the store's turn. Only health-core validates. An invalid reply returns the draft
  to editing with a problem code and optional offer index. A target change clears the sheet without requesting backup.
  After a stale save, tapping Reload disables it until the read finishes or fails. A failed write keeps the choices. With `--demo-record --demo-sample --demo-health-records`
  on a fresh simulator, Connect Apple Health reads three fictional current orders and one dated stop.
- **Screening history and schema version 4:** recorded tests live in `screeningHistory`, append-only, one active row
  per (screening, method, date). A record that holds a row is written as version 4; one without keeps its version, so
  older readers still open it. **Release order:** the readers (web, connector, command line) deploy before the phone
  build that writes the array; an older reader refuses a version-4 file rather than drop its rows.
- **Demo:** the sample record and its launch flags (`--demo-record`, `--demo-sample`, `--demo-live-health`) are DEBUG
  and simulator only (`DemoRecord.swift`).
- **Version 0.5 (build 18, 2026-12-12; US-77 AC7, AC8, AC15 to AC17):** the rows show a person's own values and the
  range their lab printed. A core row carries no target or cut-off line (`row-target.ts` and `reference-hints.ts`
  are excluded from the engine; Weight keeps its BMI as a plain number, and Waist-to-height the waist from the same day, US-77 AC56). The record plan shows no card raised by a
  value or a symptom answer (the crisis, follow-up, raised-PSA and bleeding cards stay on the web), so no card is
  urgent and My health has no "Needs attention" banner. A result that opens a follow-up withholds the routine due
  card while the follow-up is open. Reminders keep the routine ones only (D7). The retinoid card, its reason and its sources name no prescription medicine. The bridge id
  did not change: `target` stays a nullable row field, and `firstSeen` an optional answer field.

### D19 · The bridge contract also generates Kotlin (orchestrator, 2026-12-11, US-25 AC54)

- **What:** `ios/engine/contract-kotlin.ts` reads the neutral `contract.schema.json`, as `contract-swift.ts` does,
  and writes `android/bridge/generated/EngineContract.kt` (bridge id, contract hash, required doors, natives,
  required types), `EngineScreen.kt` and `EngineAnswers.kt` (the required doors' typed answers), `EngineOptionalAnswers.kt` and `EngineMoveTest.kt`
  (types only optional answers reach) and `EngineDoors.kt` (each door's name, kind, optional flag, arguments, typed answer).
  The Swift generator splits its files the same way. `gen-contract.ts` writes them with the Swift. `contract-kotlin.test.ts` checks them against the contract.
- **Why:** an Android client gets the bridge from the one source the iPhone uses, before any Android app exists
  (sharing scorecard move 1, first half). It changes no engine byte, no Swift and no bridge id.
- **Android's two doors (2027-01-01, US-83 AC6), both optional, so the bridge id stays.** `cloudStepJson` steps health-core's `cloud-connection.ts` and
  `cloud-leave.ts` for Kotlin, which keeps the state as text. The iPhone keeps its hand ports, because a tap must claim there in the same turn.
  `placeName` says what the engine's own sentences call the device (`place.ts`); the iPhone never calls it, so its words are unchanged.
- **Limits:** no Kotlin compiler runs here, so the output keeps to plain kotlinx.serialization and the test checks
  its structure. Swift and Kotlin type lab search, upload verdicts, the view, planned letter text, usage and the save result (US-25 AC59 and AC60). Swift keeps the raw text methods and stamps saves locally. JavaScript keeps the step's state as text. The generated readers treat effects as an open union (AC76). Swift skips an unknown tag. A malformed known effect fails the step.
  US-25 AC64 types the screen, history, chat edits and reminders. The generators also read `contract-reader-answers.ts`
  for library pages, index and links, Health writes, cloud open and erase, and five bare-word answers, each an open enum read from the raw text with any case name its declaration gives (AC70). Swift stamps cloud replies before decoding.
  US-25 AC72 adds `settled` to the schema. Phone erase (AC76), chat list, messages and delete read the success envelope's `value`. `chatRecordExchangeJson` reads the whole envelope for `saved` beside `value`. Missing or null means saved.

### D20 · My health's first design pass (orchestrator, 2026-12-20, US-73 AC18 to AC22, US-77 AC45 to AC47)

What changed and where it is decided:
- **Plain values say more.** The blood pressure card shows and says the reading before it, as the rows do
  (`CardValue.previous`). The page a calculated eGFR's row opens (creatinine's) shows the eGFR, plain: health-core names
  that page (`phonePlanRows` `egfrOnPage`, an optional field), and the page draws the row My health draws
  (`DrawnTopic.Value(egfr:opens:)`). An engine without the field shows no eGFR there; Swift keeps no rule.
- **One reading, no empty chart.** A value page with one reading day shows the headline and "A trend shows once there is
  another value." ("reading" on blood pressure's page, glossary G18; `MetricDetailView.drawsChart`, `oneReading`); the
  chart and range picker need two days.
- **Whole words, readable ink.** A plan card shows its whole description (no two-line cut that dropped a qualification);
  the description and the reason are primary ink; the Sources mark is caption, not caption 2.
- **Supplements: yours first.** health-core's `supplementLayout` (optional `myData.supplements.layout`) orders the topic:
  "What you take" with the add control, then "About supplements" over the general cards; the add reads "Add a supplement"
  until one is taken; `SupplementParts` turns it into the drawing order. The field and `egfrOnPage` are `Lenient`: one that
  does not read is nil, never failing the screen, and gives the old order and words. The web follows from the same
  function (its own change).
- **Targets.** Reference links, jump pills and the Settings and Sync icons are at least 44 points tall (icons 44 wide),
  the pills drawn as before inside a transparent target (`TopIcon`, `JumpPillStyle`).
- **Blood pressure's chart** draws diastolic dashed (`MetricChart.lineStyles`), so the two lines differ beyond two reds.
- **Generated files.** The two new fields pushed `EngineScreen.swift` past 500 lines, so the screen's document types
  (`ShelfDocuments` and what it reaches) generate into `EngineDocuments.swift` and `EngineDocuments.kt` (group `documents`
  in `contract-swift.ts`), as the library's reading did (US-77 AC34). No type changed; the bridge id did not move.

### D21 · Supplements: the engine's suggested list, ticked on the phone (owner's rulings 2026-12-21, US-80)

My health's Supplements topic draws `myData.supplements.list` (health-core `supplement-list.ts` `shownSupplements` over
`us-products.ts` `productSupplementMenu`), the list the web draws. It replaces US-61's per-card product blocks (D14).
- **The engine decides, Swift draws.** Which rows show, which are ticked, the Powder and Capsules rule (`excludedKey`),
  the "Not in the capsules" group, every product word, link, photo name and safety sentence, the ownership line and the FDA line are the
  engine's. `SuggestedSupplementsTests` replays health-core's `supplement-list-cases.json` through the bundled engine,
  so the rule is checked, never copied. Swift holds only the controls' own words (VoiceOver's "Ticked", the hints).
- **A tick is the supplement save every sheet uses.** `SuggestedSupplementsSection.edit` makes the `.form(.supplement)`
  edit: a product with its name and no dose; a general row with the add list's dose for its key; a stopped entry as
  it was, the one the engine's `stoppedKey` names, which may be one added by typing its name (US-80 AC31); an untick a soft stop. "Which one?" asks the add search's door for the typed name, so the cut is health-core's.
  One tick at a time through `SheetSave.State`, the one mode the section has; a rename holds no tick back. Both go through
  `RecordStore.apply(inTurn:)`, which works the edit out at its turn in the store's queue, a rename's search included, so
  the last change wins (US-80 AC28). Source links in an opened row leave room for the floating Close through the
  `linkRoom` environment value (US-80 AC30). The dose sheet is handed the live row, so it keeps a new name (US-80 AC29). Which
  sheet is open stays MyDataView's `Presented`; an opened row is plain view state.
- **Reuse.** A row is `SuggestionRow` (the plan card's row, now given its title and line apart from the card it
  opens, its tick as a `lead` before the title so the opened card takes the full width, and its open state held by
  the row when it has a floating Close), a product's card `SupplementProductBody` inside it, its explainers nested `SuggestionRow`s, the person's rows
  `SupplementRow` and `StoppedSupplements`, the dose today's `SupplementSheet`.
- **The storefront code, not a flag.** `AppStoreCountry` keeps StoreKit's code ("USA", "NZL") and the engine gets it as
  `screenJson`'s optional `market`, so the drink row can follow the country (AC4). A phone that saved only the earlier
  US flag reads as "USA". `isUS` is still sent, true for "USA", for an engine before US-80.
- **iPhone only (owner's rulings G1 and AC12).** Omega-3 has no link and no commission line (the engine sends none for
  `medium: 'ios'`). The FDA line sits under the disclaimer at the foot of My health, for a US adult only, because the
  engine sends `fdaLine` only then.
- **Old engines and apps.** An engine without the list leaves it nil (the field is `Lenient`), and the topic draws
  `SupplementsSection` with the plan's cards as before. The engine no longer sends `plan.usProducts`; Swift no longer reads
  it, and an app built before US-80 draws the plain sections. **Release order:** an engine release built from this change
  must carry `--min-app-build` of the first app build that draws the list, or US adults on older builds lose the product
  blocks with nothing in their place. **The rule (US-80 AC23):** the engine that stops sending the earlier product blocks
  is released only to builds that draw the list. Pass `--min-app-build N` to `ios/scripts/release-engine.mjs`, where N
  is the first uploaded build cut from a commit holding the list (the project's build number is 21 on this branch),
  and raise `ios/engine-floor.json`'s `minAppBuild` to N in the same release commit: the automatic release after a
  Deploy passes no `--min-app-build` and carries the last manifest's (11 today), so without the floor it would reach
  older builds. Builds below N then get no engine update until they install N. **Settled 2026-12-21 (owner, "Go with
  all of your recommendations"):** N is 22, and `ios/engine-floor.json` already holds 22. Build 22 is the first build
  that draws the list; builds 11 to 21 stop receiving engine updates from the first release built from this change, and
  keep the engine they hold. Once build 22 is uploaded, release once from the Mac on an up-to-date `main`:
  `npm run engine:build -- --if-changed --min-app-build 22`, then `node ios/scripts/sign-engine.mjs` (directly, never
  through npm), then commit and push `ios/engine-release` (engine-updates.md step 4). Until then the automatic release
  after a Deploy fails, since it carries the last manifest's 11. The bridge id (7f19eeb6cad4bb11) and the record schema (5) are unchanged: the
  frozen optional fields stay declared (`usProducts`, `usProduct`, `ownershipLine`), listed as retired in
  `required-answers.test.ts`.
- **Links (US-80 AC21).** A product link opens only when it is https on a listed host, the host or its `www.`, with no
  user, password or port: health-core `PRODUCT_LINK_HOSTS` (microvitamin.com and potassiumfiber.com on the iPhone). The
  engine drops any other link, and `ProductLinks.allows` checks again where the link opens; its host list is a copy
  pinned by `ios/engine/product-links.test.ts`. It replaces US-61's microvitamin.com pin in `USProduct`'s decoder.
- **Safety text and photos (US-80 AC19, AC22).** An opened product card draws its photo (the asset catalog image named
  by the stem of the engine's `image`, decorative) and then its `safety` sentences in `NoteCallout`, the library's note
  style, before anything else. Closed rows carry no mark (US-73 AC25 retired).
- **Ingredient sources (US-80 AC8, 2026-12-30).** The app shows optional `sources` below the ingredient note.
  Older engines omit them and send evidence in `points`. New engines keep that required array empty for older readers.
- **Floating Close (US-80 AC20).** Each list row is its own List row, so
  `ScrollViewReader` can scroll back to it. While an opened card's title is off the top and its foot is below
  the screen, `FloatingClose` draws a Close just above the tab bar. `OpenProducts` holds which cards are open and
  where each one's title and foot are (`SupplementPieces.swift`); MyDataView gives it the list's visible bounds.
  Chosen over a pinned section header because the list's rows share one section.

### D22 · The app switcher shows a plain cover (Brad, 2027-01-01, US-25 AC88)

`SwitcherCover` lays a plain window over the app while its scene is inactive or in the background. Three choices:

- **A window, not a SwiftUI overlay.** An overlay on the root lies under sheets. The window is above alerts and is never
  the key window, so the box being typed in keeps its text and its cursor.
- **UIScene's notifications, not `scenePhase`.** They arrive before iOS takes its picture, and the window is up as they return.
- **iOS's own pop-ups.** One the app asks for makes the scene inactive with the app still behind it. The code that asks
  wraps the request in `expectingPrompt` (notifications, the cloud sign-in) or sends `promptAsked` (the camera's first use),
  and the app stays in view until it goes to the background. A new request of this kind needs the same wrap, or the cover
  shows behind its pop-up. Sheets that iOS draws inside the app, such as the file picker, leave the scene active.

## Phases

0. **Readiness (Brad, in progress 2026-10-21):** macOS upgrade, Xcode 26, Apple Developer
   Program as the company (D-U-N-S), a test iPhone.
1. **Spike, go/no-go:** done 2026-10-21 for the engine, Dropbox sync (stubbed and
   Node-tested; the live check waits on a sign-in) and Apple Health (simulator). The
   over-the-air update path (D3) was built 2026-10-22.
2. **TestFlight:** every feature is built (2026-10-21); a real iPhone and Brad's
   accounts are owed (launch-checklist.md).
3. **Health Records labs and camera lab upload.**
4. **App Store submission.**

## Where things stand (2026-10-23)

- **Done on main (pushed, a1276698):** shared document saving (39ff03a5); per-test units
  (d1199494); clinic letters and originals on the phone (1b6d58a7); the parsed-record memo, stage 1
  (b196f32a); Drive originals filed by the record folder's id (c8c2d7cd); plan cards and dark-mode
  diagrams (4fd330bc); Lp(a)'s three units, Dropbox folder picking and the MCP de-dup (84718d47);
  stage 2, the engine on its own queue with every record change in RecordStore's chain (merged
  bfaac736 after a clean adversary and Codex pass on the merge; its AC is US-25 AC21; bridge
  bcb25cd75e262be0). Installed on Brad's iPhone the same day.
- **Not deployed:** the website's shared document save waits for a real upload checked in Safari.
- **Stage-2 merge review follow-ups, done:** the Lp(a) menu holds entry and takes its chain
  turn in the tap (R1); reports are decoded on the shared pool, off both the main thread and the
  engine's queue, for Dropbox folders, Dropbox files and Files picks (`LabFileReader.decoded`, R2);
  the correction sheet's id stays its value's when its screen moves, with a test (R3).
- **Stages 3 and 4 (2026-10-23):** nothing in the app waits on the engine; launch shows
  a launch screen while the parts build off main; an opt-in debug watchdog logs main-thread
  stalls (US-25 AC21, AC21b, AC21c; the engine model section above).
- **Not started:** the "new reports in your Dropbox, read them?" prompt (web and phone; first
  test whether a picked Google Drive folder lets `drive.file` see inside it).

## Next, in order (2026-10-22)

1. Engine work off the main thread: stages 1 to 4 done (above). Left: profile Charts' first draw
   on a real iPhone (277 ms in a debug build in the simulator, 2026-10-23, the largest stall
   under an app screen).
2. US-56: resting heart rate, sleep, VO2 max and steps from Apple Health, read live (D6).
   Built 2026-10-25 (D6), checked on seeded simulator data; AC8's bands built 2026-10-26; left: the
   side-by-side comparison on Brad's iPhone with a watch.
3. `APP_ATTEST_TEAM_ID` on the education server, so chat and lab upload work on a phone (D8).
4. The Clarity masking check on a real recording (D9).
5. Known gap: an erase arriving from another device while a sheet is open may wait for the next
   launch to bring the questions back (US-54 AC7, adversary N2, unverified).


## Open questions and risks

- **Regulatory: we don't know.** Personalised medication and screening suggestions may count
  as software as a medical device in some markets (FDA, MHRA, EU MDR, NZ). Get advice before
  submission. App Review 1.4.1 asks medical apps to disclose their method.
- **D4** confirmed by Brad 2026-10-21; the move is under way (see D4). **iCloud** (D5) awaits the guideline check.
- **Hardware:** the build Mac is Intel. macOS 26 is the last Intel release, so a later
  required Xcode may need Apple silicon.
- **Two release paths:** binary changes still go through App Review; plan for it.
- **Follow-up: the eGFR choice into the engine (simplify on PRs 402 and 421, 2026-11-01, deferred).** Today
  each surface picks lab against calculated eGFR (`withLabEgfr`) before `calculateHealthResults`, and
  `labEgfrOutdated` rides on the inputs. The altitude review asks that `calculateHealthResults` make the
  choice and return `labEgfrOutdated` as a result. Deferred: it changes the engine contract and the bridge,
  so it needs its own PR, review and engine release.
- **Follow-up: the "cannot plan" sentence (US-07 AC8, 2026-11-01).** Since the engine plans
  without sex, health-core's `PlanError` means no usable height only, but `PlanView`'s
  `.needsDetails` text still says "Add your sex and height on My data". It is left as it is
  until an app release that ships with the new engine, so a new app on an old engine never
  under-asks. Then build the sentence from the profile, naming only what is missing.
