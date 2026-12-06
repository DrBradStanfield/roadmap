# Sharing scorecard, 7 Dec 2026: web, iPhone, and what Android would inherit

Counts read at 447cc8a46; these three facts updated to 01a79bf06.

Read-only audit of `origin/main` at `447cc8a46`, unpacked with `git archive`; nothing tracked changed. The counts
came from throwaway scripts (a line-count heuristic and a flag grep) and can be redone.

## Verdict

- The rules are mostly shared: 25,134 lines of health-core plus engine against 17,489 lines of Swift.
- The flows are mostly not: 28 pure transitions in web code and 19 in Swift, but only 4 live in health-core,
  and only the upload flow is one machine that both clients step.
- An Android client today inherits every engine door for free, but must rewrite about 6,700 lines of Swift
  flow code, 1,500 of platform services and 8,000 of views. The twelve moves in H take about 1,400 Swift lines out first.
- The Swift side of the bridge is generated; a Kotlin side is designed for (`contract.schema.json`) but not built.
- Untangle: 18 of 33 root fixes done, 7 part done, 4 open, 3 blocked, 1 held.

## A. Production code by layer

Code lines only (`loc.mjs`; blank, `//` and `/* */` lines out). Excluded: `*.test.*`, `__fixtures__`, `__snapshots__`, `testing/`, `*-cases.json`, `fixtures*`, `golden*`, `*.d.ts`, `Engine/Generated/` (656 raw lines of generated Swift), `HealthRoadmapTests`, `HealthRoadmapUITests`, JSON, CSS.

| Layer | Code lines | Files | Note |
|---|---:|---:|---|
| `packages/health-core/src` | 21,715 | 189 | 12,708 lines in the 93 files the engine imports directly; 2,337 in `mcp-*` (server and agents) |
| `ios/engine` | 3,419 | 25 | doors, contract, cloud session, shim |
| `widget-src/src` | 18,690 | 235 | components 8,348 · lib 5,082 · storage 2,098 · hooks 2,001 · widgets 951 · root 210 |
| `widget-src/standalone` | 2,122 | 26 | sync control, backend picker, reminders, account switch, crash screen |
| `ios/HealthRoadmap` (Swift) | 17,489 | 165 | views 8,015 · stores and flows 6,746 · engine bridge 1,267 · platform services 1,461 |
| `app/` (server) | 13,326 | 140 | chat, lab import, MCP, events, bots, cron |

Swift split (`swift-class.tsv`): bridge = `Engine/`, `EngineUpdates/`; platform = HealthKit, App Attest, OAuth, tokens,
notifications, zip, file reader, scanner, analytics, HTTP; view = other files with `some View`; the rest is flows.
By folder: MyData 4,962, LabUpload 2,147, AppleHealthMetrics 1,799, Sync 1,577, App 1,569, Onboarding 1,415, Chat 1,153.

## B. Features: where rules and flows live

"Logic" lines are rough: flow and store files, not drawing. Android cost: free = engine door; thin = a view over
engine answers plus native glue; rewrite = decisions held only in Swift or web.

| Feature | Rules | Flow | Swift logic | Web logic | Android cost | Files |
|---|---|---|---:|---:|---|---|
| Onboarding, about you | shared (`input-form.ts`) | both, separate | ~765 | ~390 | rewrite | `OnboardingFlow/Steps/View+Flow.swift`, `TourState.swift`, `FirstRun.swift`; `useOnboarding.ts` |
| Vitals, blood pressure | shared (`blood-pressure.ts` door, `bp-advance.ts`) | both, separate | ~150 | ~400 | thin | `SystolicAdvance.swift`, `SheetSave.swift`; `widgets/blood-pressure.ts`, `useLongitudinalSave.ts` |
| Labs and history | shared (`my-data.ts` door, `lab-catalog.ts`) | both, separate | ~620 | ~640 | thin | `MyData.swift`, `TopicPlan.swift`, `MetricRead.swift`; `value-cell-state.ts`, `useMatrixDraft.ts` |
| Lab upload and review | shared (`upload-*.ts`, 7 optional doors) | shared (`upload-flow.ts` transition) | ~1,090 | ~840 | thin | `UploadRunner.swift`, `UploadSession.swift`, `LabReadSender.swift`; `useUploadFlow.ts`, `upload-effects.ts` |
| PDF reading | web only (layout) / both duplicated (limits) | both, separate | ~250 | ~320 | rewrite | `LabFileReader.swift`, `ZipReader.swift`; `pdf-extract.ts`, `pdf-read-rules.ts`, `docx-extract.ts` |
| Chat and chat edits | shared (`chat-edits.ts`, `chat-context.ts`, `chat-session.ts`) | web in health-core (`chat-turn.ts`); Swift own | ~600 | ~1,100 | thin for edits, rewrite for the turn | `ChatView.swift`, `ChatEdits.swift`; `useChatState.ts`, `chat-api.ts` |
| Screening questions | shared (`screening-rules.ts`, `input-form.ts` via `sectionsJson`) | none | ~210 | ~100 | free | `FormModels.swift`, `FormFieldRow.swift` |
| Plan and suggestions | shared (`run-roadmap.ts`, `plan-rows.ts`) | none | ~300 | ~100 | thin, plus hand-copied order and copy | `Plan.swift`, `TopicPlan.swift`, `PlanCardView.swift` |
| Reminders | shared (`reminder-schedule.ts` via `remindersJson`) | both, separate | ~220 | ~600 | thin (native notifications) | `ReminderScheduler.swift`, `ReminderMode.swift`; `standalone/reminders*.ts` |
| Cloud connect and sync | shared (`sync-manager.ts`, `record-session.ts`, `*-rest.ts` via cloud doors) | both, separate | ~1,030 | ~2,860 | thin for sync, rewrite for sign-in | `CloudSync.swift`, `CloudConnection.swift`, `OAuthClient.swift`; `storage/*`, `sync-control.tsx` |
| Erase | shared (`erase.ts` door) | both duplicated | ~300 | ~330 | rewrite | `DataEraser.swift`, `EraseText.swift`; `erase-machine.ts`, `erase-copy.ts` |
| Account switch | shared (`cloud-identity.ts`) | both duplicated | ~150 | ~180 | rewrite | `SwitchCloudRow.swift`, `CloudConnection.swift`; `standalone/switch-flow.ts` |
| Documents and originals | shared (`document-save.ts`, `documentOriginal` door) | both, separate | ~100 | ~80 | thin | `DocumentPage.swift`; `DocumentLightbox.tsx` |
| Settings, units | shared (`units.ts`, `phoneUnitSystem` door) | both, separate | ~150 | ~200 | thin | `UnitChoices.swift`, `RecordStore+Units.swift`; `units-machine.ts`, `useUnits.ts` |
| MCP, agent access | shared (`mcp-*.ts`, `file-adapter.ts`) | server | 0 | 0 | free | `app/routes/mcp.$.tsx` |
| Apple Health (not asked, but large) | Swift only | Swift only | ~2,700 | 0 | rewrite (Health Connect) | `Health/`, `AppleHealthMetrics/` |

## C. Logic Android would rewrite today

Ranked by lines times risk (risk 3 = erase or record writes, 2 = user-visible rule, 1 = presentation).

| Rank | Swift file or type | Lines | Risk | Could it move to the engine? |
|---:|---|---:|---:|---|
| 1 | `Sync/CloudSync.swift` + `CloudConnection.swift` | 620 | 3 | Partly: the connection union could become a health-core table with a native port; sign-in stays native |
| 2 | `MyData/RecordStore.swift` (+ 8 extensions) | ~690 | 3 | Partly: the write order is engine; the read chain and redraw stamps are platform |
| 3 | `MyData/DataEraser.swift` + `EraseText.swift` | 237 | 3 | Yes: one erase machine and one word table in health-core, ported by table |
| 4 | `Onboarding/OnboardingFlow.swift`, `OnboardingSteps.swift`, `View+Flow` | 421 | 2 | Yes: the step rule is pure already (lead I-8) |
| 5 | `LabUpload/LabFileReader.swift` + `UploadRules.swift` | 220 | 2 | Limits and text threshold yes; the PDF layout rule yes (see below); rendering no |
| 6 | `MyData/TopicPlan.swift` + `PlanCardView` copy | ~250 | 2 | Yes (leads M15, M22); clinical class, owner's call |
| 7 | `Chat/ChatView.swift` turn handling | ~80 | 2 | Port of `chat-turn.ts` by table |
| 9 | `Reminders/ReminderScheduler.swift` | 127 | 2 | Diffing what is due is engine; scheduling is native |
| 8 | `Health/AppleHealthSync.swift` | 308 | 2 | No: HealthKit-specific; Android writes its own for Health Connect |

Web-only logic the iPhone re-implements or lacks:

| Web file | Lines | iPhone | Gap |
|---|---:|---|---|
| `lib/pdf-extract.ts` + health-core `pdf-layout.ts` | 74 + 91 | `LabFileReader.swift:147` reads PDFKit `page.string` | The phone does not run the row and column layout the web runs |
| `lib/docx-extract.ts` | 186 | none found (`grep -rli docx ios/HealthRoadmap`: no hit) | The phone cannot read Word files |
| `lib/erase-machine.ts` | 179 | `DataEraser.swift` own `Phase` | Two machines for one flow |
| `standalone/switch-flow.ts` | 111 | `SwitchCloudRow.swift` | Two machines |
| `components/MoveTestPanel.tsx` (move a test to another day) | ~150 | no counterpart found | Feature gap (I may have missed one) |

## D. Engine boundary

Source: `ios/engine/contract.ts` (one source), generated `bridge-contract.json`, `bridge-optional.json`,
`contract.schema.json` (1,437 lines), `HealthRoadmap/Engine/Generated/EngineContract.swift` (391 raw lines) and
`EngineDoors.swift` (265). Counted with `node -e` over the two JSON files.

| Measure | Count |
|---|---:|
| Required doors (hashed) | 29: 18 sync, 6 promise, 5 settle |
| Optional doors (keep the bridge id) | 13 (labSearch, bpSysAdvance, documentOriginal, 8 upload doors, cloudOnline, cloudEraseHeld, phoneUnitSystem) |
| Answer the failure envelope | 41 of 42 (`cloudErase` joined in PR 2570) |
| Do not | 1: `settledJson` (lead I-10 done; `door-envelope.test.ts` lists it alone outside) |
| Required doors with a typed answer | 3 of 29; the rest are opaque JSON text the native side decodes by hand |
| Natives the host must supply | 12 (http, cancelHttp, timers, utf8, accessToken, ...) |
| Bridge id | `3b90ccc3e0a1b1ec` (first 16 hex of SHA-256 of `bridge-contract.json`; matches `contract.schema.json`) |

For Android: `contract-swift.ts` (195 lines) already writes the neutral `contract.schema.json` "that a Kotlin generator
can read later" (its line 2). A Kotlin emitter of the same shape looks like 200 to 300 lines plus a drift test.
The larger job is not generation: Android needs a JavaScript host (no JavaScriptCore), the 12 natives over it, and
hand decoders for the 26 untyped answers unless they get typed first (I-2). `ios/architecture.md` (2 Dec) already sets
Android's three forms: step through an optional door, a native port held to a generated table, or engine-only.

## E. Implicit state

**One named state, pure transition, test (52).** Grep: `export function \w*[tT]ransition`, `static func transition`.

| Where | Flows |
|---|---|
| health-core (shared) | `save-state.ts`, `chat-turn.ts`, `chat-save.ts`, `upload-flow.ts`; tables: `*-cases.json` for chat-thread-read, document-blocks, document-key, engine-failure, plan-rows, trend-range, typed-number |
| ios/engine | `cloud-adapters.ts` refresh |
| web `lib/` | erase-machine, history-read, plan-print-machine, value-cell-state, remote-replay, upload-list-draft, value-view-machine, supplement-add, lpa-check-machine, value-add-machine, chat-history-access, storage health-writes |
| web `hooks/`, `components/`, `widgets/`, `storage/` | useHighlights, useOnboarding, units-machine, chatBusy, FeedbackForm, AddLabTest, DocumentLightbox (2), HeightField, blood-pressure saves, sign-in-state |
| web `standalone/` | reminders-erase-cancel, reminders-toggle-machine, reminders-turn-off, switch-flow, crash-screen |
| Swift | Analytics, ChatThreadRead, FirstRun (cover, offer), MetricRead, AppleHealthRun, SheetSave, DataEraser, SystolicAdvance, SyncView disconnect ask, RecordStore source, LiveAccess, CloudConnection, ReminderMode, TourState, OnboardingFlow, LabUploadFlow, UploadRunner (2) |

Each has a test file beside it (`ls | grep <name>.*test`, `HealthRoadmapTests/*Tests.swift`); `chat-history-access.ts`
is tested through storage tests. Swift replays health-core tables for chat-thread-read, document-key, engine-failure,
typed-number and shared constants; no Swift flow replays a web flow's table.

**Modes still held beside or instead of one state.** Found with `flags.mjs` (boolean and nullable state, refs, timers,
`Task` handles per file), then the top 30 per side read by hand. Plain view toggles and claim refs left out.

| # | File | Flags | Why it reads as a mode | One transition in health-core? |
|---:|---|---|---|---|
| 1 | `Chat/ChatView.swift` | `turn: Task?`, `sending = turn != nil`, `showingHistory` | Sending is a task handle, not a state; web steps `chat-turn.ts` | Yes, port `chat-turn` by table |
| 2 | `LabUpload/LabUploadSheet.swift` | `importing`, `scanning`, `picking` beside `step`, `work: Task?` | Three pick sources beside the sheet's one state | Swift-side (pickers are native), fold into `LabUploadFlow.Step` |
| 3 | `MyData/MyDataView.swift` | `entry`, `showSync`, `showSettings`, `addingLabs`, `addingTest`, `refusal`, `picking`; `sheetUp` ORs six | Which sheet is up is one fact in seven fields | No (presentation), but one `Sheet` enum per client |
| 4 | `hooks/useLongitudinalSave.ts` | `savesRunning`, `savesRef`, `psaDate`, `psaCommittedRef` | Saving and the PSA commit are a save mode in a counter and a ref | Partly, a save queue state |
| 5 | `components/ValuePage.tsx` | `correcting`, `typedSys`, `typedDia`, `seen`, `typedIn` | A correction form's open, typed and seen phases | Yes, phone has the same sheet (`ValueEntrySheet.swift`) |
| 6 | `components/ChatEdits.tsx` | `medUndo`, `profileProposal`, `notice` | One banner at a time in three nullables | Yes, `ChatEdits.swift` holds the same rule |
| 7 | `components/MoveTestPanel.tsx` | `picked`, `asked`, `answers`, `saving`, `error` | Pick, ask, save, fail | Web only today |
| 8 | `components/InputPanel.tsx` | `draftedVitals`, `draftedBlood`, refs `weightShown`, `weightTyped`, `yearShown` | Draft and prefill phases in flags | Partly |
| 9 | `standalone/sync-control.tsx` | `refused`, `error`, `picker`, `ctaSeen` | Connect refused, failed, picking | Yes, with H move 5 (sync words) |
| 10 | `App/WelcomeView.swift` | `shown`, `choosingCloud`, `connectMessage` | A connect flow in a Bool and a message | Yes, with the web connect flow |
| 11 | `MyData/DocumentPage.swift` | `reading: Task?`, `preview`, `problem` | Opening an original; web has `originalTransition` | Yes, move `DocumentLightbox` transitions |
| 12 | `MyData/FormFieldRow.swift` | `asking`, `refusal`, `answering` beside `SheetSave.State` | A Bool mode beside a union | Swift-side |
| 13 | `MyData/MetricDetailView.swift` | `editing`, `lpaRefusal` beside `MetricRead` | Lp(a) check; web has `lpa-check-machine.ts` | Yes |
| 14 | `AppleHealthMetrics/SleepPage.swift` | `read`, `opening`, `readFor` | A read phase while other pages use `MetricRead` | Swift-side (reuse `MetricRead`) |
| 15 | `components/HealthTool.tsx` | `showUploadModal`, `floatingChatOpen`, `settingsOpen` | Overlays that exclude each other (borderline) | No |

## F. Untangle ledger

`docs/untangle/ROOT-FIXES.md` ranked table (`grep -E '^\| R[0-9]'`): 33 root fixes. Done 18, part done 7, open 4,
blocked 3, held 1. Lead files (`audit/leads.mjs` over the CSVs): `leads/` 139 items (95 done, 7 closed, 21 partial,
16 not started); `state-leads/` 435 (271 done, 118 closed, 10 partial, 28 not started, 4 decided, 2 await the owner,
1 in progress, 1 cannot tell). Parked for the owner: 28 not-done items flagged `needs_brad` yes, plus 2 open items in
`docs/decisions-for-brad.md` (one clinical, one product).

Root fixes not done (neutral titles; detail stays in the lead files):

| R | Fix | State | Size |
|---|---|---|---|
| R1 | Reminders opt-in writer re-checks after it lands | blocked (design) | M |
| R3 | Erase side steps after the record write lands | part done | M |
| R4 | Off-file leftovers carry their erase | part done | M |
| R6 | Every storage failure carries a typed reason | part done | M |
| R7 | iPhone keeps the landed erase epoch apart from drawing | open | M |
| R8 | The unsent erase is one persisted owed state | open | M |
| R10 | Delete and Log off from every failure screen | part done | S |
| R11 | Questions cover waits on one sheets-closed state | open (PR 2436) | S |
| R12 | Clear pending reminders after an erase | open | S |
| R15 | Chat history open is one state that retries | held | M |
| R16 | The phone reads constants and rules from the engine | part done | L |
| R17 | Phone allow-list from the adapters | part done | M |
| R19 | Reminders switch hold as one state | blocked on R1 | S |
| R30 | BP auto-advance rule once in health-core | part done (PR 2433) | S |
| R33 | Security track | blocked (orchestrator) | ? |

R16 and R17 matter most for Android (leads M1-M3, M5, M7, M11, M12, M15, M16, M21, M22, U14). Copies already pinned
to a generated table (birth year, height, Lp(a) units, BP pause, typed number) are lower risk.

## G. The same rule twice

| # | Rule | Copy 1 | Copy 2 | Pinned? |
|---:|---|---|---|---|
| 1 | Lab file limits (20 PDF pages, 100,000 chars, 10 MB, folder caps) | health-core `import-hints.ts:25` `IMPORT_LIMITS` (web) | `LabFileReader.swift:52-111` literals | No (`shared-constants.json` has none of them) |
| 2 | PDF text page threshold (50) and render side (2000) | `pdf-extract.ts:16,18` | `LabFileReader.swift:56,177` | No |
| 3 | PDF text layout (rows, columns) | health-core `pdf-layout.ts` (web only) | absent on phone (`page.string`) | n/a, a divergence |
| 4 | Erase flow | `erase-machine.ts:260` | `DataEraser.swift:39` | No |
| 5 | Erase words | `erase-copy.ts:10` `ERASE_CONFIRM` | `EraseText.swift:8-11` | No (lead S58a decided) |
| 6 | Sync status words ("Not synced yet.", Saving, Synced) | `sync-control.tsx:109-110` | `SyncStatusText.swift:10-16` | No |
| 7 | Account switch flow | `switch-flow.ts:67` | `SwitchCloudRow.swift`, `CloudConnection.swift` | No |
| 8 | Network routes the engine may call | health-core `drive-rest.ts`, `dropbox-rest.ts` | `EngineHTTP.swift:30-34` route list | No (lead M12) |
| 9 | Plan topic order, titles, card copy | health-core plan topics | `TopicPlan.swift:6-43`, `PlanCardView.swift` | No (M15 awaits the owner, M22) |
| 10 | A screening answer's range: one stated bound, read in two places; an owner decision is open (clinical) | | | |

## H. Before Android: ranked moves

| # | Move | Lines out | Android gets | Risk | Size |
|---:|---|---|---|---|---|
| 1 | Kotlin emitter from `contract.schema.json`, and type the 26 opaque door answers (I-2) | Swift ~300 hand decoders | Every door typed, drift-tested | none | M |
| 2 | Lab file reading rules to health-core: limits, threshold, render size, and the PDF layout through a door that takes positioned text runs | Swift ~90 | Same PDF reading as web on day one | none | M |
| 3 | Erase and account-switch machines to health-core with `*-cases.json`; Swift ports held to the table | Web 290 moved; Swift ~150 | The riskiest flows as a table, not a rewrite | merge-FHIR | L |
| 4 | Port `chat-turn.ts` to Swift by table; drop `ChatView`'s task-handle mode | Swift ~60 | Chat send, stop, retry as a table | none | S |
| 5 | Sync status and erase words in one health-core table (S58a) | Swift ~120, web ~40 | Words for free | none | S |
| 6 | Onboarding step rule to health-core (I-8) | Swift ~250, web ~80 | Onboarding order free | none | M |
| 7 | Plan topic order and card copy from the engine (M15, M22) | Swift ~200 | Plan page free | clinical | M |
| 8 | Route allow-list generated from the adapters (M12) | Swift ~30 | Allow-list free | security | M |
| 9 | Done (PR 2570): one envelope for `cloudErase` and `settledJson` (I-10) | Swift ~40 | One error path | none | S |
| 10 | Document original open and delete transitions to health-core | Swift ~40 | Table port | none | S |
| 11 | Correction form and chat-edit banner as health-core states (E 5, 6) | web ~150, Swift ~100 | Shared form rules | none | M |
| 12 | Units choice machine (`units-machine.ts`) to health-core | web 84 moved, Swift ~50 | Table port | none | S |

Why the first three: item 1 decides whether Android costs weeks or months, since every shared rule reaches the
client through it. Item 2 is live work on the PDF branch and a real divergence: two readers of the same lab report
may send different text. Item 3 holds the most open root fixes (R3, R7, R8, R12) and the highest risk; building the
same erase a third time in Kotlin is the worst outcome on the list.

## I. Limits of this audit

- Line counts are a heuristic: lines inside `/* */` that start mid-line count as code; Swift view files hold some
  logic, and flow files some drawing. Per-feature lines are rounded estimates from file names, not a trace.
- Imports were counted directly, not transitively; the engine reaches more of health-core than 93 files.
- The mode hunt is pattern counting then reading the top 30 files on each side; smaller files may hide modes.
- I did not run code, tests, the simulator or a build. "No counterpart found" means a grep missed it, not proof.
- `origin/main` was not fetched (no network) and open PRs are not counted. The Android costs assume an Android
  JavaScript host behaves like the iPhone one; untested.
