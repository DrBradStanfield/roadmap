# android/

The start of the Android app: a thin Kotlin host that runs the iPhone's own `health-engine.js` in QuickJS, and My
health over the record on this phone. The first run makes that record, About you, a test's page, "Add blood test", a screening's page, supplements, medicines and the alcohol suggestion change it, and "Delete all my data" empties it. Every build has Dropbox and Google Drive off by default.

## Run it

```bash
node ios/scripts/build-engine.mjs                                      # the engine both phones run
android/scripts/emu-run.sh -- android/gradlew -p android installDebug  # boots the shared emulator if it is off
android/scripts/shot.sh /tmp/android.png
HR_SHOT_NIGHT=yes android/scripts/shot.sh /tmp/scrolled.png "input swipe 540 1900 540 900 600"
```

The app opens the person's record, and with none starts the first run. For the iPhone's made-up `--demo-sample` record, in a
folder of its own and made fresh each time the app starts, launch a debug build with
`adb shell am start -n com.drstanfield.healthroadmap/.MainActivity --ez sample true`, as `shot.sh` does. A release build ignores the flag.

It needs Java 21 in `JAVA_HOME`, the Android SDK's path in `android/local.properties` (`sdk.dir=...`), and `npm install`.
The tests are `connectedDebugAndroidTest`, through `emu-run.sh`, and `testDebugUnitTest`. `EngineParityTest` holds every
door to the answer Node gives for the same bundle (`android/scripts/engine-answers.ts`).

## How it runs

`EngineHost` owns one thread and one QuickJS context. `engine-host.js` loads first: it keeps JavaScript's callbacks under
an id, because the library cannot pass a function to Kotlin, and turns bytes into the arrays it can pass. `EngineNatives`
answers the bridge's natives, `EngineHttp` is the iPhone's list of allowed requests without the Dropbox Inbox, and `EngineClient` types the doors.
The sample has no sender. The app’s Dropbox port refuses tokens without a matching provider on file.

## Signed engine updates

`ENGINE_UPDATES` is false. When enabled, a reminder start can use a proven download and never checks.
The resumed activity runs one `UpdateLoop` with the app’s release client. The engine sets the interval between checks, from five minutes to six hours. The default is five minutes. Failed attempts count too.
Pulling down on My health asks for a check early. After 30 seconds the automatic swap rules apply again. A staged engine waits for the list to be quiet and the phone’s record to match.
The store queue drains earlier saves. The old host freezes between calls and retires before the replacement opens the record.
If that fails, the previous source loads again. Without a cloud it swaps in place. With a cloud linked and synced, the app restarts itself instead. Both wait while another window is open.

The build packs the engine's `health-engine.json` and makes `engine-pins.json` from `ios/engine/signing-keys.json`.
`nativeCompatBuild` in `engineupdates/EngineManifest.kt` is independent of `versionCode`. Level 22
uses the 252 parity cases recorded in US-83 AC1 and the supplement list that `ios/engine-floor.json`
requires. `HealthLines` reads that list and `SupplementListTest` exercises it. Rerun those tests and
`EngineAssetsTest` with the bundled engine before relying on the level.

Once an engine on trial opens the record, it runs the same code as a proven engine, so it may save.
The trial lasts until Compose draws the first frame of My health with that engine’s screen.
At the welcome and during the opening questions the download stays a candidate. Only the store’s rewrite on opening
waits for the trial to pass. A save by the person or an open cloud session may happen sooner.

Tink 1.7.0 (Apache 2.0, 1.73 MiB jar, already in the Gradle build tools) supplies Ed25519 on
API 28 through 32 as well as later versions. OkHttp 4.12.0 (Apache 2.0, about 772 KiB jar)
gives the release client its own cookie and redirect settings and a whole-call timeout.
These are library sizes before dependencies and packaging. Run the check off the main thread.
It fetches and verifies outside the lock, then reads the ledger again under the lock before staging.
Only versions in the ledger count as staged, so a download stopped before that is fetched again.

## The record

`recordStore()` gives every screen the app's one `RecordStore`, which holds the one engine and the record's state
(`StoreState`, changed only by `transition`). Its turns run one at a time in the order asked, in the store's own scope.
A sheet keeps `OpenRecord.seen` from when it opened and hands it to `save` with its edit; the answer goes to that caller.
`RecordFile.replace` takes the text the new one was made from and refuses when the file holds another, so any other
writer can share the file without a save being lost; the cloud session's `phoneWrite` must pass the text its last
`phoneRead` gave (`CloudFiles`). An open state's `confirmed` is false from a write the disk did not confirm until the next one it does, and until then `held` writes a record that
holds an answer already over itself before it answers Saved. A record that will not open is `Closed`, and only one that did not load is read again, when the app
comes back in front. Android's saved state goes outside the app, so Compose's is kept in `RecordModel` in memory instead
(`kept`); a draft that must outlive a screen goes in a ViewModel.

## A connected cloud

With `DROPBOX_SYNC` or `GOOGLE_DRIVE_SYNC` on, My health and About you open Sync. The welcome opens Connect before making a record.
`SyncSheet` changes through its transition in `SyncPage.kt`. The page reads `sync-page.json`, generated alongside the shared constants from the iPhone and health-core.
With both flags off the app ignores browser returns and refuses to open a linked file.
Each enabled cloud has a row. Drive consent uses one result key per request. Rotation keeps the request in memory. A new process discards the old answer.
The Drive account hint stays with the link through erase and goes after unlink. The foreground windows share one network callback per store.
It calls the engine’s `cloudOnline` when the default network regains internet access. The common manifest declares `ACCESS_NETWORK_STATE` in every build. The store steps `CloudConnection` in its queue. An open runs outside the queue and hands back its answer in a turn.
A draft keeps the session it saw. A phone draft can enter the session reopened at launch with the same erase identity.
Disconnect asks through the engine. The store holds its turn through the copy down and checks the saved file before removing the provider.
The linked account owns its pending erase. Once a connection has opened a record, sync-history tells the engine to check for the same record on the next one. A phone that never finished connecting is not checked. A launch without a provider finishes removing tokens. While a linked record is closed, the store marks each phone edit under the file lock. An open session takes edits through
the engine and sends changes still waiting when the app comes back. `syncStatus` carries the engine’s latest status. Erase leaves the browser attempt. An open session runs the engine’s cloud erase.
The phone keeps the last erase identity it saw in `sync-counted`. While an erase is in doubt, the next launch waits for
the cloud before showing a record. A newer erase clears chats, reminders, cached exports and per-test units before the count moves.
An unsent erase stays with the engine’s pending mark and its account.

`CloudFiles` is the engine's port to this phone's record and to the small `sync-` files beside it (`SyncFile`): the
provider, the account, the first-connect mark, and the mark that a change waits. Each call takes `RecordFile`'s one lock and gives it back, so nothing holds it
while the engine or the network works. There must be one `CloudFiles` for a folder, because it remembers the last read. A launch reads `link` first and calls
`clearLeftovers` when no provider is on file. The rules of connecting and leaving are health-core's, stepped by `EngineClient.cloudStep`: keep each answer's
`state` as text, run its `effects` in order, and never read the state.

`cloud/` holds the network. `dropbox(app)` gives the app's one `Dropbox`. `PhoneSender` sends each request once. `DropboxSignIn` holds the one sign-in
(`SignInState`, changed only by its `transition`): `begin` gives the address, `signInTab` the browser tab for it, and `SignInReturnActivity` hands the
return to `returned`. A `Done` holds tokens that are not on the phone yet; `keep` puts them there with the account. `DropboxTokens` answers the
engine's `accessToken`. Take tokens off the phone only while nothing else writes them: `keep` and a refresh share its lock. `SealedFiles`
seals the tokens and the attempt with a Keystore key. The tests' servers need cleartext on 127.0.0.1, which only a debug build allows.

## Deleting everything

`Eraser` holds where "Delete all my data" is (`Erase`, changed only by its `transition`), one for every window, beside the store.
`EraseTurn` is the store's turn that does it: the engine makes the empty record and says when a file is not one, and the
first run's mark and the unit choices go before the file is replaced. The bytes the turn read are compared again under the file's lock.
`RecordStore.erasures` tells every model that holds something of the record to drop it, whoever erased it. A new model that
holds a page, a draft or a value must collect it. The words are `eraseWords` in `shared-constants.json`.

## Reminder rules

`ReminderMode` follows the same consent table as the iPhone. About you turns reminders on for this phone.
The store checks the engine's dates and hours against the last day posted. One private file beside the record
keeps consent, the schedule and that day. Erase removes it before replacing the record. The `asked` preference in `reminders` survives
an erase because Android remembers the notification permission decision. It lets the app offer Settings
instead of repeating a question Android may no longer show. The receiver uses the same store turn to
catch up once and replace the one inexact alarm. The debug sample does not schedule reminders.

## What a person types

`entry/` holds the one path a typed answer takes to the record. A `Turn` says where it is (`Entry`), and changes only by
its `on`. Every change to what is typed is a new `revision`: an engine answer or a Save that names another one does
nothing. `carryOut` judges the answer once more, saves it in the units its page showed, and says what came of it.
`TypedNumber` is the box's own first guard, held to health-core's table.
A class that holds what was typed extends `Unprinted`, so it never reaches a log or an error's text.

`values/` holds a test's values. A `ValueSheet` adds or corrects one (`typedEntryJson`) over `Shown`, which is frozen when
the sheet opens and changes only with a unit chosen in the sheet, never to a later erase. A blood pressure is the same sheet with a
second number, saved as one edit. `Place` says which box the person is in, and whether a key put them there: only a key moves them on
(`bpSysAdvance`). `Values` says whether Add blood test's search or a sheet is open, a removal is being asked about, or a change is under way, by its own `transition`.
The engine offers what a page can remove, in its own words, and removes it (`removeValueJson`). The sheet is drawn over the pages, in the app's own window.
`TestSearch` holds what is typed in the search and what the engine lists for it (`bloodTestSearchJson`). A test the record does not hold yet opens the same sheet with a
`NamedTest`, its units and the one picked or typed, and is saved by name (`labAddName`). An answer names the sheet's revision, so one from a sheet that an erase closed does nothing to the next.

`screenings/` holds a screening's questions and tests. `Screenings` says what the person is doing on the page: a choice being saved, a month or
number being asked, a test open, or its removal being asked about. `TestEntry` steps one test (`screening-test-sheet.ts`) and `monthsOffered` gives a month
question's choices; both are held to health-core's tables. The page, `ScreeningPage`, comes with the layout: health-core says which question stands under which test.
A question keeps the test it is about (`OpenField.about`), sends it with the answer, and closes when that test leaves the page.

`supplements/` holds what a person does with their supplements. `Supplements` says whether a tick is being saved, a page is open, or stopping is being
asked about. A `SupplementPage` is one supplement's page or the search, each with its `Turn`. The engine's `supplement` edit writes the name, dose, unit and
status together, so a `SupplementChange` says only what the person changed, and `editOf` makes the edit inside the save's own turn (`RecordStore.save(seen, edit)`)
from the entry as it then stands. What a tick saves comes with the layout.

`medicines/` holds a medicine's sheet: its status, medicine and dose, one draft saved together. `Medicines` says whether a sheet is open, and `MedicineSheet`
what is picked in it. What it opens on, what it asks and when a dose is cleared are ported from `record-medicine-sheet.ts` and held to its table;
the engine says whether Save is on and what it writes (`medicineSheetSaveJson`). The engine does not know what the sheet showed, so `editOf` compares the row
in the save's own turn and throws `RecordChanged` when it is another.

`onboarding/` holds the first run and About you. A `Question` is one page's draft (`onboardingAnswerJson`), changed only by its
`on`. `FirstRun` and `AboutYou` each hold one, and each has its own `transition`. `AboutYou` also holds the alcohol suggestion's question, which `AlcoholOver` draws over My health,
so every pick, the record's units too, takes one path to the record. The engine plans the steps (`onboardingPlanJson`).
A file named `first-run` beside the record says the questions are under way. It is written before the record and removed
after the last answer, and at launch the saved answers decide what is left to ask.

## The screens

`health/` holds what is on screen and `ui/` draws it. `RecordReader` reads one record's pages off the main thread. The engine
sends My health's layout (`health-layout.ts`): its topics, cards, lines and their words. `HealthLines` finds what each
line names and decides nothing about place. With no layout it can read, the app says it cannot show the record.
`HealthState.on(event)` is the only place the screen changes. Controls that cannot act yet are drawn grey and off.

Kotlin holds some rules, checks and words that health-core or the iPhone owns: the trend's range, the chart's ranges and which of its days and labels show, how a day is said, the digits a number box takes, the medicine sheet's rules, the latest month a birth can have,
which addresses are links, which rows are blood pressure and Lp(a), and which alcohol answers it can save. `ValueWords` holds the iPhone's words on a test's
page. `SharedWords` holds five of health-core's, the engine's for a record that changed, and the iPhone's for a record that will not open, the
welcome and About you. `SharedRulesTest` and `ChartViewTest` hold each to its source. `strings.xml` holds the app's own words: its name, the
title My health, Loading, and the sentence for when nothing can be shown. Chart colours, the words of the questions, those of Delete and
where the record is kept are read from the packed `shared-constants.json`. The symbols in `res/drawable` are Google's Material Symbols (Apache 2.0); the artery, the logo, the person, the calendar and the ruler are our own.

`ChartView.on(event)` in `ChartView.kt` is the only place a chart's range, place and marked value change. Where the grid lines stand copies what Swift Charts draws.

`figures/` draws the library's drawings from the engine's data, with no code for any one of them. `FigureScene` reads a scene, and refuses one
with anything it does not know; `FigurePainter` paints it at a moment; `FigurePlayback.on(event)` is the only place a loop changes. `ui/FigureStage`
runs the clock, which only the drawing reads, so a frame recomposes nothing. health-core's `library/figures/` owns the format, and
`FigureTablesTest` and `FigureDrawingTest` hold Kotlin to its tables.

`HealthSpeedTest`, `ChartSpeedTest` and `FigureSpeedTest` log their times under `HealthSpeed`.

## What is generated

`bridge/generated/` is written by `npx tsx ios/scripts/gen-contract.ts` from
`ios/engine/contract.ts`, through the neutral `ios/engine/contract.schema.json` that the Swift
generator reads too (`ios/engine/contract-kotlin.ts` beside `contract-swift.ts`). Never edit it by
hand: `ios/engine/contract-kotlin.test.ts` fails in CI when it differs from what the contract
generates.

- `EngineContract.kt`: the bridge id, the contract hash, the doors the engine must have, the
  natives the host supplies, the events and values the engine publishes, and a
  kotlinx.serialization type for each edit, failure and conversion.
- `EngineScreen.kt`, `EngineDocuments.kt`, `EngineAnswers.kt`, `EngineMoveTest.kt`,
  `EngineAppleHealthDays.kt`, `EngineLibraryReading.kt`, `EngineOptionalAnswers.kt`,
  `EngineSupplements.kt`, `EngineInbox.kt` and `EngineUpload.kt` hold the remaining answer types.
- `EngineDoors.kt`: every door by name, with its kind (sync, promise, settle), whether it is
  optional, whether it answers the failure envelope, its arguments and its typed answer.

Decode answers with `Json { ignoreUnknownKeys = true }`. An optional field is nullable with a null
default, so an older engine that leaves it out still decodes; an open list of reasons is a string
value class, so a reason a later engine adds still decodes.

CI compiles this Kotlin on a pull request that changes it (`android-compile`, which warns and holds no merge)
and runs none of its tests.
The contract types 54 of 68 door answers (25 of 32 required and 29 of 36 optional).
The client reads the other 14 as JSON text.

## How an Android client shares a rule

`ios/architecture.md` ("Sharing a state machine with the native clients", 2026-12-02) sets three
forms, and an Android client follows the same three:

1. **Stepped through an optional door.** A flow that waits on the engine anyway (the upload) keeps
   its state in health-core and steps it through an optional `*Json` door, off the main thread.
2. **Native port held to a generated table.** A union that claims a tap keeps a hand port in Kotlin,
   replayed against the committed `packages/health-core/src/__fixtures__/<flow>-cases.json` that
   the health-core `transition` generates.
3. **Native constants pinned by fixture.** Limits and words both clients hold are read from one
   committed fixture, never typed twice.

What Android still needs: a reader for each untyped door answer, and the screen that adds files.

## Chat

Every build leaves `BuildConfig.CHAT_ENABLED` off. When enabled, `ChatTabs` shows My health and Chat after the first run.
`ChatPlace` holds the selected tab, menu or history. `Sharing` gates the conversation on consent. `chat/` holds the turn, conversation read and follow rules, checked against the same tables as the iPhone.
Only a question sent after agreement reaches `ChatLine`. `ChatFiles` keeps consent and the signing counter
in the no-backup folder. The process shares one queue, including registration. OkHttp provides cancellable, one-shot
POSTs that follow no redirect and are never sent twice. The shared chat table beside `shared-constants.json` holds the request
limits, allowed fields and words. Only a returned `ChatReply.Done` can finish an exchange. `ChatModel` holds the draft and transcript in memory.
`StoredChats` queues history turns with record writes. A pending chat erase blocks history until `RecordFile` finishes it on restart or retry.
