# Sharing scorecard, 12 Dec 2026: web, iPhone, and what Android would inherit

Counts read at `main` 1db858b6b, against the 7 Dec scorecard ([sharing-scorecard-2026-12-07.md](sharing-scorecard-2026-12-07.md),
447cc8a46). Both commits were unpacked with `git archive` and counted by the same throwaway scripts, so each
change below is like for like. Nothing tracked changed except the ledger.

## Verdict

- More rules and flows are shared: health-core grew 2,578 code lines, and it now holds 13 pure transitions (4 on
  7 Dec) and 22 generated case tables (7). The iPhone replays 17 of them (6).
- The Swift app grew too: 19,289 code lines, up 1,800 (10%). Most of that is new screens (record-first My health,
  US-77, and the Library), not copied rules. The state ports added about 420 lines in new files.
- The web shrank slightly (widget-src 75 lines, standalone 41) as pure parts moved to health-core.
- `android/bridge/generated/` now exists: a Kotlin side generated from `contract.schema.json` (PR 2655). There is
  still no Android app and no JavaScript host for one.
- Of the twelve moves in H: 5 done, 5 part done, 2 closed after a twin check found two flows, not one.
- Untangle: 20 of 33 root fixes done, 7 part done, 3 open, 3 blocked, 0 held.
- What remains separate between the clients is mostly interaction design, not duplicated rules (Twin checks, below).

## A. Production code by layer

How counted: `loc.mjs` (scratch) counts code lines in `.ts`, `.tsx`, `.js`, `.mjs`, `.swift` and `.kt` files;
blank, `//` and `/* */` lines out. Excluded: `*.test.*`, `*.test-helpers.*`, `*.fixtures.*`, `golden`,
`__fixtures__`, `__snapshots__`, `testing/`, `*.d.ts`, `Engine/Generated/`, `HealthRoadmapTests`,
`HealthRoadmapUITests`, JSON, CSS. Rerun on 447cc8a46 it gives the 7 Dec numbers exactly for five layers;
health-core comes out 110 lines lower (21,605 against 21,715), so its change is measured against 21,605.

| Layer | 7 Dec | 12 Dec | Change | Files | Note |
|---|---:|---:|---:|---:|---|
| `packages/health-core/src` | 21,605 | 24,183 | +2,578 | 243 | new: record and screening rules (US-77), `library/`, evidence split by family, 9 moved or new flow modules; `mcp-*` 2,362 |
| `ios/engine` | 3,419 | 3,649 | +230 | 30 | Kotlin emitter (`contract-kotlin.ts`), record tiles, Library doors |
| `widget-src/src` | 18,690 | 18,615 | -75 | 237 | components 8,380 · lib 5,000 · storage 2,098 · hooks 1,926 · widgets 1,001 · root 210 |
| `widget-src/standalone` | 2,122 | 2,081 | -41 | 26 | `switch-flow.ts` 111 to 63 |
| `ios/HealthRoadmap` (Swift) | 17,489 | 19,289 | **+1,800** | 183 | see below |
| `app/` (server) | 13,327 | 13,650 | +323 | 144 | mostly the YouTube bot's new modules |
| `android/bridge/generated` (Kotlin) | 0 | 376 | +376 | 2 | generated; excluded from "Android rewrite" costs, as `Engine/Generated/` is |

**Where the Swift grew** (per-file diff of the two counts, 61 files changed): new or larger record-first files
(`MedicationsSection`, `QuestionCard*`, `RecordScreeningTestView`, `Screening*`, demo record) +1,216; the Library
(`Library/`) +290; new state-port files (`ChatTurn`, `DocumentOriginal`, `AlcoholDismissFlow`, `FormFieldAsk`,
`LiveRead`, `MyDataView+Presented`, `WelcomeSheet`, `HealthConnectCard`) +423, partly code moved out of views;
the rest net -129 (`GuideSections` and `FormSectionsList` deleted, `TopicPlan` and `FormFieldRow` smaller).

Swift split, by a rule written for this count (bridge = `Engine/`, `EngineUpdates/`; platform = HealthKit, App
Attest, OAuth, tokens, notifications, zip, file reader, scanner, analytics, HTTP by file name; view = other files
with `some View`; the rest flows). It does not reproduce the 7 Dec split, so both commits are shown by it:

| Class | 7 Dec | 12 Dec |
|---|---:|---:|
| bridge | 1,267 | 1,269 |
| platform | 1,564 | 1,567 |
| view | 7,702 | 8,633 |
| flows and stores | 6,956 | 7,820 |

By folder: MyData 6,029, LabUpload 2,163, AppleHealthMetrics 1,916, App 1,734, Sync 1,577, Onboarding 1,431, Chat 1,209.

## B. Features: where rules and flows live

Unchanged from 7 Dec except these rows. Not recounted per feature.

| Feature | 7 Dec flow | 12 Dec |
|---|---|---|
| Onboarding | both, separate | step rule shared as a table (`onboarding-steps.ts`), iPhone replays it; the view still decides each step's edit (lead I-8) |
| Chat | web in health-core; Swift own | `chat-turn` ported to Swift by table (`ChatTurn.swift`, PR 2669) |
| Erase | both duplicated | web pure part in health-core with a 315-case table (PR 2691); the iPhone keeps its own `Phase` |
| Account switch | both duplicated | web pure part in health-core with a 190-case table (PR 2692); the iPhone keeps its own, a different flow (twin check) |
| Documents and originals | both, separate | open and delete transitions in health-core, iPhone replays them (PRs 2660, 2680) |
| Settings, units | both, separate | units machine in health-core (PR 2659); the iPhone's is a different flow (twin check) |
| Record-first plan (US-77) | new | screening history, record screening and medicine rules in health-core; the screening test sheet and medicine sheet replayed by Swift tables |

## C. Logic Android would rewrite today

Changes to the 7 Dec ranking only:

- Rank 3, `DataEraser.swift` + `EraseText.swift`: still Swift's own machine; the web's is now a health-core table
  ready for a port.
- Rank 4, onboarding: the step rule is a table both clients answer to; `change(for:)` is left in the view.
- Rank 7, chat turn: ported by table; no longer a rewrite.
- `MoveTestPanel` is now one state in health-core (`move-test-flow.ts`, PR 2689); still web only.

## D. Engine boundary

Counted with `node` over `bridge-contract.json` and `bridge-optional.json` (`doors[*].wire`).

| Measure | 7 Dec | 12 Dec |
|---|---:|---:|
| Required doors (hashed) | 29 | 32: 21 sync, 6 promise, 5 settle (the Library's three added) |
| Optional doors | 13 | 13, same names |
| Required doors that answer the failure envelope | 27 of 29 | 31 of 32 (`settledJson` alone outside) |
| Required doors with a typed result | 3 of 29 | 3 of 32 |
| Natives the host supplies | 12 | 12 |
| Bridge id | `3b90ccc3e0a1b1ec` | `7f19eeb6cad4bb11` (first 16 hex of the SHA-256 of `bridge-contract.json`) |
| Generated sides | Swift | Swift (`EngineContract.swift` 419 raw lines, `EngineDoors.swift` 280) and Kotlin (`EngineContract.kt` 371, `EngineDoors.kt` 72) |

The 7 Dec row counted the envelope over required and optional doors together (41 of 42); this one counts the
required doors only. Android still needs a JavaScript host, the 12 natives over it, and decoders for 29 untyped answers.

## E. Implicit state

**One named state, pure transition (grep `export function \w*[tT]ransition`, `static func transition`, test files out).**

| Where | 7 Dec | 12 Dec | New since 7 Dec |
|---|---:|---:|---|
| health-core | 4 | 13 (12 files) | erase-machine, switch-flow, document-original (2), move-test-flow, units-machine, value-entry-draft, form-places, screening-test-sheet |
| ios/engine | 1 | 1 | |
| web `widget-src/src` | 25 | 24 | widget-save-state, longitudinal-save-machine, bp-entry in; erase-machine, units-machine and DocumentLightbox's two out to health-core |
| web `standalone/` | 5 | 5 | sync-control picker in; switch-flow out to health-core |
| Swift | 19 | 29 | ChatTurn, DocumentOriginal, FormFieldAsk, LiveRead, MyDataView+Presented, WelcomeSheet, AlcoholDismissFlow, HealthConnectCard, RecordScreeningTestView, LabUploadSheet pick |

The 7 Dec text gave 28 for the web; this grep finds 30 at 447cc8a46 (one file holds two), so 30 is the baseline here.

**Shared case tables:** 22 `*-cases.json` in health-core `__fixtures__` (7 on 7 Dec; `plan-rows-cases.json` is gone).
**Swift tests that replay a table:** 17 (6 on 7 Dec): 15 `*TableTests.swift` that load a `*-cases.json`, plus
`DocumentBlocksPinTests` and `MyDataLayoutTests` (trend range). `SharedConstantsTableTests` reads
`shared-constants.json` besides. Tables with no Swift replay: erase-machine, switch-flow, form-places,
move-test-flow, value-entry-draft.

**Modes held beside or instead of one state** (the 7 Dec list, each file read again): 12 done, 1 closed, 2 open.

| # | File | 12 Dec |
|---:|---|---|
| 1 | `Chat/ChatView.swift` | done: `ChatTurn` (PR 2669); `request: Task?` kept only for Stop; `showingHistory` is a view toggle |
| 2 | `LabUpload/LabUploadSheet.swift` | done: one pick state, `Pick` (PR 2670) |
| 3 | `MyData/MyDataView.swift` | done: one presented sheet (PR 2656); `picking` still a Bool beside it |
| 4 | `hooks/useLongitudinalSave.ts` | done: saving one state (PR 2686); PSA commit holds value and day (PR 2699) |
| 5 | `components/ValuePage.tsx` | done: `ValueEntryDraft` in health-core (PR 2690) |
| 6 | `components/ChatEdits.tsx` | closed: `medUndo`, `profileProposal` and `notice` are three independent banners, not one mode (twin check); `ChatEdits.swift` keeps the same three |
| 7 | `components/MoveTestPanel.tsx` | done: `move-test-flow.ts` in health-core (PR 2689) |
| 8 | `components/InputPanel.tsx` | done: drafts and prefill one state (PR 2696) |
| 9 | `standalone/sync-control.tsx` | done: the picker is one state, `PickerState` (PR 2693) |
| 10 | `App/WelcomeView.swift` | done: `WelcomeConnect.Sheet` (`WelcomeSheet.swift`, PR 2707) |
| 11 | `MyData/DocumentPage.swift` | done: `DocumentOriginal`, replayed from health-core (PR 2680) |
| 12 | `MyData/FormFieldRow.swift` | done: asking is part of the save state (PR 2681) |
| 13 | `MyData/MetricDetailView.swift` | open: `lpaRefusal` beside `MetricRead` |
| 14 | `AppleHealthMetrics/SleepPage.swift` | done: `LiveRead`, one read state for the live pages (PR 2678) |
| 15 | `components/HealthTool.tsx` | open: three overlay flags (borderline, as on 7 Dec) |

## F. Untangle ledger

`ROOT-FIXES.md` ranked table (`grep -E '^\| R[0-9]'`): 33 root fixes. Done 20, part done 7, open 3, blocked 3,
held 0 (7 Dec: 18, 7, 4, 3, 1). Changed state: R30 done (PR 2433); R17 done (PR 2732, orchestrator ruling
2026-12-12: the native list stays native, held to the table); R11 part done (PRs 2436, 2468); R15 part done
(PR 2151 closed, the web half landed in four PRs). Lead files (a status count over the CSVs): `leads/` 142 (97 done,
7 closed, 21 partial, 17 not started); `state-leads/` 439 (275 done, 118 closed, 11 partial, 27 not started,
4 decided, 2 await the owner, 1 in progress, 1 cannot tell). Not done and flagged `needs_brad` yes: 24.

| R | Fix | State | Size |
|---|---|---|---|
| R1 | Reminders opt-in writer re-checks after it lands | blocked (design) | M |
| R3 | Erase side steps after the record write lands | part done | M |
| R4 | Off-file leftovers carry their erase | part done | M |
| R6 | Every storage failure carries a typed reason | part done | M |
| R7 | iPhone keeps the landed erase epoch apart from drawing | open | M |
| R8 | The unsent erase is one persisted owed state | open | M |
| R10 | Delete and Log off from every failure screen | part done | S |
| R11 | Questions cover waits on one sheets-closed state | part done (S71 left) | S |
| R12 | Clear pending reminders after an erase | open | S |
| R15 | Chat history open is one state that retries | part done (iPhone half) | M |
| R16 | The phone reads constants and rules from the engine | part done (M1, M16 left) | S |
| R19 | Reminders switch hold as one state | blocked on R1 | S |
| R33 | Security track | blocked (orchestrator) | ? |

## G. The same rule twice

| # | Rule | Copy 1 | Copy 2 | 12 Dec |
|---:|---|---|---|---|
| 1 | Lab file limits | health-core `UPLOAD_LIMITS` (engine sends them, US-52 AC19) | `LabFileReader.swift:52-54,112` literals | Swift literals are the older-engine fallback and the ceiling; no test pins them to health-core (none found) |
| 2 | PDF text page threshold (50), render side (2000) | threshold: `UPLOAD_LIMITS.textPageThreshold` (PR 2676); render: `pdf-extract.ts:17` | `LabFileReader.swift:57` fallback, `:178` | threshold shared with a fallback; render side still twice, not pinned |
| 3 | PDF text layout | health-core `pdf-layout.ts` (PR 2577) | PDFKit `page.string` | Move 2b closed 2026-12-17 |
| 4 | Erase flow | health-core `erase-machine.ts` + table | `DataEraser.swift:39` | not pinned: Swift does not replay the table |
| 5 | Erase words | `erase-copy.ts` | `EraseText.swift` | the chat-deleted line pinned (`shared-constants.json`, PR 2668); the rest not (S58a) |
| 6 | Sync status words | `sync-control.tsx` | `SyncStatusText.swift` | pinned per provider (`syncWords`, PR 2668) |
| 7 | Account switch flow | health-core `switch-flow.ts` + table | `SwitchCloudRow.swift`, `CloudConnection.swift` | not one flow: the iPhone asks first (twin check) |
| 8 | Network routes | adapters, as recorded in `engine-routes-cases.json` | `EngineHTTP.swift:29` | pinned both ways (PR 2732); the native list stays native, held to the table (ruling 2026-12-12) |
| 9 | Plan topic order, titles, card copy | health-core plan topics | `TopicPlan.swift`, `PlanCardView.swift` | topic order and lipid rows pinned (PR 2668); card copy not (M22; M15 awaits the owner) |
| 10 | A screening answer's range | | | not rechecked; the owner decision noted on 7 Dec is not traced here |

## H. Before Android: the twelve moves

| # | Move | 12 Dec | Evidence | Left |
|---:|---|---|---|---|
| 1 | Kotlin emitter; type the opaque door answers (I-2) | part done | PR 2655, `android/bridge/generated/` | 29 of 32 required answers untyped |
| 2 | Lab file reading rules to health-core | part done | PR 2676 (threshold), PR 2577 (web layout in health-core) | render size; Swift fallbacks unpinned |
| 3 | Erase and account-switch machines to health-core, Swift held to tables | part done | PRs 2691, 2692 (moves and tables) | the erase port replaying its table; the switch half closed (twin check) |
| 4 | Port `chat-turn.ts` to Swift by table | done | PR 2669, `ChatTurnTableTests` (44 cases) | |
| 5 | Sync status and erase words in one table (S58a) | part done | PR 2668 pins sync words and one chat line | one source for the erase words (S58a decided, not started) |
| 6 | Onboarding step rule to health-core (I-8) | done | PRs 2661, 2711 (67 phone rows replayed) | `change(for:)` in the view (I-8 partial) |
| 7 | Plan topic order and card copy from the engine (M15, M22) | part done | PR 2668 pins order and lipid rows | card copy (M22); M15 awaits the owner |
| 8 | Route allow-list from the adapters (M12) | done | PR 2732, `EngineRoutesTableTests` | nothing: orchestrator ruling 2026-12-12 |
| 9 | One envelope for `cloudErase` and `settledJson` (I-10) | done | PR 2570 | |
| 10 | Document original transitions to health-core | done | PRs 2660, 2680 | |
| 11 | Correction form and chat-edit banner as health-core states | closed | PR 2690 (`value-entry-draft.ts`, web), PR 2722 (BP correction table replayed on the phone) | nothing: two flows, not one (twin check) |
| 12 | Units choice machine to health-core | closed | PR 2659 (29933043d, pure move) | nothing: two flows, not one (twin check) |

**Move 2b (iPhone PDF layout) closed 2026-12-17** on the owner’s word. The iPhone keeps sending page text. The web keeps the shared layout. Reopen if the iPhone misreads a real report.

Move 3's erase half still matters most: it holds the open erase fixes (R3, R7, R8, R12), and the web half is now a table a
Swift or Kotlin port can replay.

## Twin checks, 12 Dec

Tonight each pair below was read side by side before any edit. Each was found to be two flows, not one, so no
shared table was built and its lead is closed.

| Pair | Why it is not one flow |
|---|---|
| Units choice | the shared move landed (29933043d); the iPhone refuses at save, the web holds while typing |
| Account switch | the iPhone asks first; 28 of the table's 190 rows compare |
| Onboarding progression | only "finishes once" is common; the step rule is already shared |
| Supplements add, dose, stop | the web saves as typed; the iPhone uses a sheet with Save and a stop confirmation |
| Value sheet save and value-entry draft | the web corrects directly and stays open; the iPhone asks before replacing and closes |
| Chat proposed edits | the web writes in the same call; the iPhone saves asynchronously; the three banners are independent |

Re-read and already one named state, so their mode rows are done: `LabUploadSheet.swift` (`Pick`), `SleepPage.swift`
(`LiveRead`), `WelcomeView` and `WelcomeSheet` (`WelcomeConnect.Sheet`), `SupplementSheet.swift` and
`MedicationsSection.swift` (`SheetSave.State`; the rest is form values), `PlanPdf.tsx` (`GuestEmailState`, beside
the print state) and `sync-control.tsx` (`PickerState`). `ChatEdits.swift` keeps three independent banners.

What remains separate between the clients is interaction design, not duplicated rules. Further sharing means
engine-stepped flows (a bridge change) or matching the two designs (an owner decision).

## I. Limits of this audit

- Line counts are a heuristic (as on 7 Dec). The health-core baseline is 110 lines off the 7 Dec figure; every
  change here is measured by one script on both commits.
- The Swift split rule is mine and differs from the 7 Dec one; only its own two columns compare.
- The mode table rechecks only the 7 Dec fifteen; no new hunt for modes was run.
- I did not run the iPhone tests, the simulator or a build; "replays a table" means the test file loads it.
- Section B, the per-feature lines and the Android costs were not recounted.

## Update, 17 Dec 2026

- **I-2 closed.** The contract generates the Swift bridge. `contract-drift.test.ts` checks the generated files.
- **S58a done.** The iPhone reads the engine's shared erase refusal text in `EraseText.refused`.
- **I-8 done.** `OnboardingSteps.change` now chooses the edit for each answer.
- **M22 done.** `plan-card-words.test.ts` checks the iPhone's question and priority labels against the web's words.
- **33 of 52 answers are typed** (21 of 32 required, 12 of 20 optional). I counted each entry in
  `android/bridge/generated/EngineDoors.kt` with a non-null final argument (`result`) and grouped by `optional`.
- **Move 3 done (erase half), 17 Dec.** The iPhone keeps its own erase machine; `EraseMachineTableTests.swift`
  replays the shared table's 75 `own-start`, `own-end` and `own-failed` rows of 315 against `DataEraser.transition`,
  by phase and said outcome only. The other 240 rows are work the iPhone does outside that machine (the test lists
  where); the web's other state fields and its read effects are not compared. Section G row 4 is now pinned for that lifecycle only.
