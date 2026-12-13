# Root fixes (owner triage, 2026-11-25)

The owner triaged the open state leads on 2026-11-25 (`main` at 27544b343).
Most open leads share a cause. Each root fix below is written above the leads
it closes, as the untangle skill's decision log asks. Ranked: privacy and data
loss first. Each lead file names its fix at the start of `evidence`
("Root fix R<n> ..."). Class is in brackets; "phone" means a simulator run and
an engine release, so it cannot land on CI alone.

## Ranked

Where each fix stands, last checked 2026-12-12 against `main` at 1db858b6b, each named PR's state (`gh pr view`) and
the code. Rows R11, R15, R17 and R30 changed state then; R1, R4, R6, R8 and R16 changed what is left. Rows R4, R6, R7,
R8, R10, R11, R15 and R16 were brought up to 13 Dec at d46dd8e71 (§ Status, 13 Dec 2026). Read this
table first; the numbered list under it is the 25 Nov triage and the dated sections are history. States: done,
part done, open (can start), held (built, PR open with `hold`), blocked (waits on a decision or another PR).
`tools/untangle-ledger.test.ts` fails when a fix in the list has no row here.

| R | Fix | State | What is left | PRs | Blocked by |
|---|---|---|---|---|---|
| R1 | Reminders opt-in writer re-checks after it lands | blocked | lead H126's first route: a token first met in the erase's own conflict merge, and the writing device's re-check after its opt-in lands; not in the code. H126's second route is done (US-11 AC15, `RecordSession.eraseSeen`) | 2230 (H126's second route) | to be re-triaged: the schema it waited on is live (R9, per-token rows); the design is an owner lean, not yet a ruling |
| R2 | report_feedback's value check uses the scrub's rule | done | nothing (lead H70) | 2090 | |
| R3 | Erase side steps run after the record write lands | part done | steps 1b (the read rule), 2 (the web order), 3 (the iPhone) (lead S59a); `record-session-erase.ts` unchanged since 2 Dec | 2134 | step 1b: a design ruling (orchestrator) |
| R5 | Every store write takes its erase as an argument | done | nothing (leads H18-H24, H107, H109) | 2070, 2081, 2096, 2104, 2105, 2106, 2128 | |
| R4 | Off-file leftovers carry the erase they were written under | part done | PR 3 is split in two: its first half, every reader takes both shapes, merged (PR 2849, US-11 AC17, `stamped-storage.ts`); its second half (the writers stamp) and PR 4 (delete the per-browser key) not started (lead A23); PR 2155, whose files overlapped, closed unmerged | 2140, 2182, 2849 | |
| R6 | Every storage failure carries a typed reason | done | nothing (web: S62b, S57c, M8 done, H127 closed 2026-12-13; phone: S57d, H134, M8 done, M6 done in PR 2848: `cloudErase` answers typed `EraseReason` in `ios/engine/contract-reader-answers.ts:33-40` and `ios/engine/erase-result.ts:8-29`, read by `EraseText.refused` in `EraseText.swift:95-102`) | 2085, 2108, 2115, 2116, 2118, 2136, 2188, 2366, 2401, 2431, 2848 | |
| R7 | iPhone keeps the landed record's erase epoch apart from its drawing | done | H113 and H130 (US-25 AC71): `RecordStore.landedEpoch` (set through `MyData/LandedErase.swift`) is read by `mark`, `screen`, `readable` and `draw(view)`; Apple Health's erase stores the higher of the erase answer's epoch and the store's. H200 done: reminders follow a newer record's erase epoch (US-25 AC12b, AC16j) | 2889 (H200); 2900 (H113, H130) | |
| R8 | The unsent erase is one persisted owed state | done | nothing: H119 and H120 done (US-25 AC16i, AC34; `ios/engine/owed-erase.ts` transition, `eraseHeld` at `ios/engine/cloud.ts:390`); H121 done (US-25 AC36) | 2405, 2407 (H121), 2865 (H119, H120) | |
| R12 | Clear pending reminder notifications after an erase | done | nothing (lead S68, US-25 AC73): the erase's one reminders refresh runs right after the refused check, before the Apple Health step | 2902 (S68) | |
| R9 | Opt-in merge: a cancel beats an opt-in only for its own token | done | nothing (lead H115): per-token rows, "option B" (US-17 AC19, US-11 AC15), live on the web and in engine release 45961796099; residuals are other leads (design note §10) | 2215, 2220, 2221, 2230 | |
| R13 | One record-apply hold state | done | nothing (H14's follow-up, US-34 AC13: the form alone decides) | 2084, 2110, 2113, 2117, 2119, 2218 | |
| R14 | A malformed Observation date is refused or flagged | done | nothing (lead H35) | 2181 | |
| R22 | Value page Add fields read-only while saving | done | nothing (lead H301, US-03 AC2b) | 2060 | |
| R10 | Delete all my data and Log off from every failure screen | done | nothing: H122 done (US-25 AC68, US-52 AC27); H123a closed by the owner's ruling (retry plus one sentence, not the two buttons; PR 2894, US-25 AC69: `HealthRoadmapApp.swift:25-36` shows `EraseText.deleteTheApp` and retries on foreground via `LaunchState`; H124 closed as duplicate) | 2158 (H123, the web crash screen), 2887 (H122), 2894 (H123a) | |
| R16 | The phone reads its constants and rules from the engine | done | nothing: M1 (`HealthSyncMemory.labResultsRulesVersion` deleted, engine `labResultsRulesVersion` used) and M16's welcome demo units (`WelcomeStory.swift:12,47,57-63,260-266` reads `regionUnits`) merged in PR 2895. Done: M1 M2 M3 M4 M5 M7 M9 M11 M14 M16 U14; M11's five region cases where the clients differ await the owner (PR 2470) | 1913, 2365, 2371, 2373, 2384, 2388, 2389, 2406, 2415, 2433, 2470, 2508, 2895 | |
| R11 | After a remote erase the questions cover waits on one sheets-closed state | part done | S16 and S65 done in code, a simulator run on them still owed (lead rows). S71 done: a Disconnect that copies an erased record down restarts the questions (US-25 AC16d) | 2436, 2468, 2863 (S71) | |
| R15 | Chat history open is one state that retries | done | nothing: the iPhone half of lead A2 merged (US-15 AC108: the History list is one state, each reply one save state); the web half (US-15 AC84, AC86, AC89, AC92), C22 and C26b were done | 1643, 2078, 2372, 2375, 2383, 2395, 2875 (2151 closed unmerged) | |
| R19 | Reminders toggle is one union; the switch hold one state | blocked | the switch hold only (lead A4: `switchHoldsOldToken` and `SWITCH_CANCELLED_KEY`, `reminders.ts:130,133`); toggle done (H116, US-17 AC18) | 2058 | R1 (owner's order: R1, then the hold union, behaviour kept) |
| R21 | One page-hide path | done | nothing (lead H92) | 2095, 2097 | |
| R20 | A save failure is reported once per cause and grant | done | nothing (lead A25 closed: the iPhone sends no error reports) | 2130 | |
| R23 | Upload ticks and save-all stops from one engine rule | done | closed, superseded by the shared upload engine (U12 keeps a test gap) | 1913, 1972 | |
| R17 | Phone allow-list from the adapters; one file-kinds rule | done | nothing. M12: a generated table of the calls the phone's cloud adapter sends (`engine-routes-cases.json`, 7 routes, US-25 AC57), and `EngineRoutesTableTests` holds the hand-written `EngineHTTP.routes` equal to it both ways; orchestrator ruling 2026-12-12: the native list stays native, held to the table. M13 done (US-14 AC14) | 2204, 2732, 2736 | |
| R33 | Security track | blocked | leads C14, C19 | none | the orchestrator |
| R24 | Chat docs load as one state | done | nothing (lead T38's YouTube half, US-15 AC82) | 2124, 2184, 2187, 2210 | |
| R26 | Hosted MCP import commit gets the permanent-write pause | done | nothing (lead H58) | 2126 | |
| R18 | A stopped web page names its real cause | done | nothing (leads C30, A12, C29, C32) | 2122, 2154 | |
| R25 | Lab batch poll answers error | done | closed: PR 1846 removed the poll; no code needed (lead C18) | 1846, 2121 | |
| R27 | AppleHealthSync run state as one union | done | nothing (lead H27 closed 2026-12-02): the union landed in PR 1694; `started` is a once-per-launch install guard and `asking` a claim, neither a mode | 1694 | |
| R28 | YouTube bot lifecycle as one union; cleanup keeps skips | done | nothing (leads H49, H48) | 1866, 2087 | |
| R29 | iPhone chat: a failed thread read is one state | done | nothing (lead C24, US-52 AC17) | 2202 | |
| R30 | BP systolic auto-advance rule once in health-core | done | nothing (lead H73): both web callers call health-core `bpSysAdvance` (`useBpPair.ts:55`, `ValuePage.tsx`), the iPhone asks it through the engine (`BloodPressureSheet.swift:205`) | 2203, 2433 | |
| R31 | Confirmed-values tests get positive controls | done | nothing (lead H95) | 2123 | |
| R32 | Land the open PRs | done | nothing: A29 merged in PR 2428 (built fresh from main; replaces closed PR 1788); H108 done | 2059 merged (from closed 1778); 2428 merged (from closed 1788) | |

### Next up, independent

Open fixes that touch no file an open PR edits, in rank order. Checked 2026-12-12 at 1db858b6b against every
open PR's file list (PRs 2617, 2633, 2635, 2665, 2712, 2728, 2730, 2738 to 2740, 2742, 2743 and 2764). None edits
an iPhone erase file, `reminders.ts` or `record-session*.ts`. Open PR 2740 edits `drive-rest.ts` and PR 2738
`file-adapter.ts`. The iPhone erase fixes still open (R6 phone, R7, R12) share
`DataEraser.swift`, `CloudSync.swift`, `RecordStore` and `ios/engine/cloud.ts`: start one, not several.

1. **R4** (A23: PR 3's second half, and PR 4): `record-session.ts`, `record-session-erase.ts`, `cleared-erase.ts`, `roadmap-data.ts`,
   `roadmap-store.ts`. Web only.
2. **R11**: S71 merged 13 Dec; owes only a simulator run on S16 and S65.

Done 13 Dec: R6 (M6, PR 2848), R7 (H113, H130, H200), R8 (H119, H120), R10 (H122, H123a, PR 2894), R12 (S68), R15 (A2 iPhone half), R16 (M1, M16, PR 2895).

Closed since the last check: R30 (its web half, PR 2433, merged 2026-12-03) and R17 (M12, PR 2732, by the
orchestrator's ruling of 2026-12-12).

Not independent today: R1, R3, R19, R33 (blocked above).

### The 25 Nov triage

1. **R1** The device that writes a reminders opt-in re-checks after it lands, and cancels its own row under a newer erase. [privacy] `widget-src/standalone/reminders.ts`
   - H126
2. **R2** report_feedback's health-value check uses the Sentry scrub's rule. [privacy] `packages/health-core/src/mcp-feedback.ts`
   - H70
3. **R3** Erase side steps (chat tombstones) run only after the record write lands; design note first. [record erase] `record-session-erase.ts`
   - S59a
   - Design: docs/drafts/s59a-chat-erase-order-design.md
4. **R5** Every store write takes its erase as a required argument, then the store mark goes; pins first, then types, then delete the mark (3 PRs). Design: docs/drafts/h18-h24-erase-by-type-design.md. [record save/erase] `roadmap-store.ts`, `record-session.ts`, `standalone/reminders.ts`, upload and list-save hooks, `roadmap-data.ts`, `HealthTool.tsx`, `MatrixSavedCells.tsx`
   - H18 H18b H18c H18d H19 H20 H21 H22 H23 H24 H107 H109
5. **R4** Each off-file leftover (matrix draft, stored original, Lp(a) answer) carries the erase it was written under; a clear removes only older ones; one report per failed clear. [record erase] `record-session.ts`, `record-session-erase.ts`, `cleared-erase.ts`, `roadmap-data.ts`, `roadmap-store.ts`
   - A23
   - Design: docs/drafts/r4-leftover-stamps-design.md
   - Status: PR 1 done (US-11 AC12); PR 2, test-only pins of what each clear removes, in review (PR 2182); PRs 3 and 4 wait for R5.
6. **R6** Every storage failure carries a typed reason, set where it is raised (definite, may have landed, no answer); nothing reads words. Two halves. [record save/merge] health-core: `write-refusal.ts`, `save-state.ts`, `drive-rest-*.ts`, `sync-manager.ts`, `dropbox.ts`; phone: `ios/engine/cloud-adapters.ts`, `shim.ts`, `EngineNatives.swift`, `OAuthClient.swift`
   - health-core half: S62b S57c H127 M8 (web)
   - phone half: H134 M6 M8 (phone) S57d
   - Design: docs/drafts/r6-typed-storage-outcome-design.md
7. **R7** The iPhone stores the landed record's erase epoch apart from its drawing; an engine door reads a refused file's raw eraseEpoch. [phone, privacy] `RecordStore+*.swift`, `AppleHealthSync.swift`, `DataEraser.swift`, `ios/engine/cloud.ts`
   - H113 H130 H200
8. **R8** The unsent erase is one persisted owed state; Disconnect reads it, a landed erase clears it. [phone, privacy] `ios/engine/cloud.ts`, `CloudSync.swift`
   - H119 H120 (H121 waits on words)
9. **R12** Clear pending reminder notifications right after a non-refused erase outcome. [phone, privacy] `DataEraser.swift`
   - S68
10. **R9** Opt-in merge: a cancel beats an active opt-in only for its own token; convergence proof first. [merge, privacy; the orchestrator's call] `packages/health-core/src/merge.ts`
    - H115
11. **R13** One record-apply hold state that ends on the next edit, read by the page and the chat. [record read] `useRecordApply.ts`, `ChatEdits.tsx`, `HealthTool.tsx`
    - H14 H15 H16
    - Design: docs/drafts/r13-record-apply-hold-design.md
12. **R14** A malformed Observation meta or effectivePeriod is refused or flagged, never re-dated to issued. [FHIR import; the orchestrator's call] `health-records-fhir.ts`
    - H35
    - Design: docs/drafts/h35-malformed-observation-dates-design.md
13. **R22** The value page's Add fields are read-only while the save runs. [UI, typed text lost] `ValuePage.tsx`
    - H301
14. **R10** Delete all my data and Log off are reachable from every failure screen. [privacy] `RecordStore.swift`, `DataEraser.swift`, `HealthRoadmapApp.swift`, `standalone/app.tsx`, `ErrorBoundary.tsx`
    - H122 (H123 H124 wait on words)
15. **R16** The phone reads its constants and rules from the engine: dose limit, notification limit, 9am hour, rules version, trend windows, unit-region rule, number caps, creatinine link, VO2 text, upload rules. Several PRs. [Android share] `units.ts`, `recent-trend.ts`, `validation.ts`, `vo2max-bands.ts`, `upload-rules.ts`, `ios/engine/reminders.ts` and their Swift copies
    - M1 M2 M3 M4 M5 M7 M9 M11 M14 M16 U14
16. **R11** After a remote erase the questions cover waits on one named sheets-closed state. [phone] `RootView.swift`, `FirstRun.swift`, `CloudSync.swift`
    - S16 S65 S71
17. **R15** Chat history open is one state that retries on the next turn, never the server path while a history layer exists. [web chat] `chat-history-access.ts`, `chat-api.ts`, `useChatState`
    - A2 C26b
18. **R19** The reminders toggle is one ToggleStep union with `transition()`; the hold boolean and key become one state. [UI mode] `standalone/reminders-control.tsx`, `reminders.ts`
    - A4 H116
19. **R21** One page-hide path: every cell stages, then one flush. [record save] `HealthTool.tsx`, `MatrixSavedCells.tsx`, `roadmap-data.ts`
    - H92
    - Design: docs/drafts/r21-one-page-hide-path-design.md
20. **R20** A save failure is reported once per cause and grant, also on a closed page. [save status] `record-session.ts`, `record-host.ts`, `web-record-host.ts`, `ios/engine/cloud.ts`
    - A22 A25
21. **R23** Upload review default ticks and save-all stop causes come from one engine rule. [Android share] `review-matrix.ts`, `LabReportSave.swift`, `RecordStore.swift`
    - U10 U12
22. **R17** Generate the phone's network allow-list from the adapters; one file-kinds rule for both clients. [security] `EngineHTTP.swift`, `dropbox-rest.ts`, `drive-rest.ts`, `file-kinds.ts`, `DocumentPage.swift`
    - M12 M13
    - Status: the file-kinds half (M13) done (US-14 AC14, PR 2204); the allow-list half (M12) not started.
23. **R33** Security track, held by the orchestrator.
    - C14 C19
24. **R24** Chat docs load as one state; a missing doc refuses or reports, like the prompt. [server] `app/lib/chat.server.ts`, `chat-router.server.ts`
    - H66 T28
25. **R26** The hosted MCP import commit gets the same pause as other permanent writes. [server, agent contract] `app/lib/mcp-step.server.ts`
    - H58
26. **R18** A stopped web page names its real cause from one stop state. [web sync] `standalone/connect.ts`, `sync-control.tsx`, `pkce.ts`
    - C30 (A12 C29 C32 wait on words)
27. **R25** The lab batch poll answers error, never processing 0; the hour cancel is told. [server] `api.lab-import-v2.ts`, `lab-batches.server.ts`
    - C18
28. **R27** AppleHealthSync run state as one union. [phone mode] `AppleHealthSync.swift`
    - H27
29. **R28** YouTube bot lifecycle as one union; the cleanup keeps skips. [server] `youtube-bot.server.ts`, `supabase/rls-policies.sql`
    - H49 H48
30. **R29** iPhone chat: a failed thread read is one failed state. [phone] `ChatHistoryStore.swift`, `ChatView.swift`
    - C24
31. **R30** The BP systolic auto-advance rule lives once in health-core and the phone reads it. [Android share] `BloodPressureSheet.swift`
    - H73
32. **R31** Confirmed-values tests get positive controls. [tests]
    - H95
33. **R32** Land the open PRs. [web]
    - A29 (PR 1788), H108 (PR 1778)

## Must not run in parallel

- R1, R5 and R19 all edit `widget-src/standalone/reminders.ts`.
- R4, R5, R6 (health-core half) and R20 edit `record-session.ts`; R4 and R5 also `roadmap-store.ts` and `roadmap-data.ts`.
- R3, R4 and R6 (the M6 part) edit `record-session-erase.ts`.
- R5, R13 and R21 edit `HealthTool.tsx`; R5 and R21 also `MatrixSavedCells.tsx`.
- All iPhone erase work (R6 phone half, R7, R8, R10, R11, R12) shares `DataEraser.swift`, `CloudSync.swift`,
  `RecordStore` and `ios/engine/cloud.ts`, and one simulator: run them in series.
- Independent of all the above: R2, R14, R15, R22, R24, R25, R26, R28, R31, R32.

## Status, 26 Nov 2026

Checked against `main` at `b2548fe3d` and each PR's state.

- **R25** closed: PR 1846 removed the batch poll it named before the triage; lead C18 closed (PR 2121).
- **R24** chat docs load as one state (PR 2124); the rest (every doc, read once at server start, `createChatDocs(root)`) in PR 2184 (draft, held); lead T28 done with it.
- **R24** follow-up, lead T38: the classifier prompt joins the state (PR 2187, US-15 AC81); the YouTube prompt template waits on open PR 2183, which changes `app/lib/youtube-context.ts`.
- **R31** done (PR 2123). The erase test pins H107 and H109 are done (PR 2128).
- **R26** merged (PR 2126).
- **R20** web half merged (PR 2130); the phone half closed as not applicable 2026-12-02 (lead A25).
- **S-24** one-use sets are bounded (PR 2131).
- **H302** merged (PR 2133).
- **R3** step 1a merged (PR 2134); steps 1b, 2 and 3 are left.
- **R6** PR 5 (S57c) merged (PR 2136).
- **S-1** step 1 merged (PR 2135).
- **S-1** step 4, one assistant row builder (`answerRow`, US-15 AC88): in review (PR 2378); steps 5 and 6 wait on S-2.
- **H406** chat mirror with one writer: open (PR 2132).
- **H404** widgets follow an erase: open (PR 2127).
- **R18** the switch stop names its cause in its own words (PR 2122).

## Status, 26 Nov 2026 (second run)

Brad settled the open wording and product items ([decisions-for-brad.md](../decisions-for-brad.md), Decided,
2026-11-26). Merged: PRs 2079, 2122, 2144, 2145, 2147, 2148, 2149, 2150, 2153, 2154, 2157, 2158, 2160, 2161 and
2163. Built and held, not merged: PR 2146 (three failure lines; leads H39, H117, H128), PR 2151 (chat history
lines and the "Not saved" marker; leads A2, C22), PR 2152 (per-row refusal in an upload; lead U11) and PR 2155
(the upload clause in Settings; lead W2-17). Decided and not started: the glossary PRs (waiting on the contributor),
untracking the built storefront bundles, splitting the story file, and one workflow PR for CI tidying.

## Status, 26 Nov 2026 (third run)

Brad settled the rest of the open list ([decisions-for-brad.md](../decisions-for-brad.md), Decided, 2026-11-26).
Merged: PRs 1604 (old PSA answers), 1610 (prostate words), 1805, 1806, 1607, 2082 (per-address limits, raised
for IPv6 keys; lead S-21 partial), 2173, 2175 and 2176. Closed as superseded: PR 1601. Decided and not built: the
Apple Health malformed-date skip (next iPhone build), the prostate stop age and flag line, and the 45 to 49 card,
which waits for Brad's look.

## Status, 27 Nov 2026

- **R6** web, lead H127: the picker's switch stop reads the typed log-off reason (US-09 AC64, PR 2188, merged).
  H127's other web checks (transport silence, refused Drive grant, busy write, corrupt device copy) need a typed
  field that does not exist yet: a design first. The Drive grant check sits in files held PR 2099 edits.
  Ruled as recorded in the H127 lead row.
- **R23** closed, superseded by the shared upload engine. The two old rules are deleted (`review-matrix.ts`
  in PR 1972, `LabReportSave.swift` in PR 1913). One engine rule sets the default ticks (`upload-review.ts`),
  and the phone saves an upload in one call. Leads U10 and U12 done; U12 keeps one open line, a test gap.
- **R17** owner rulings (both as changed later that day). Lead M12, not started, built after PR 2099 lands:
  one shared route table, a plain data file in the repo, is the single source. The cloud adapters read
  their routes from it; at build time it is generated into a constant compiled into the iPhone app (later
  the Android app the same way), so no platform hand-writes a list. The native app, not the over-the-air
  engine, enforces it; a new route takes effect only with a new app build. A table change is security class
  (adversary + Codex), and a test fails when an adapter uses a route outside the table. After Brad's word
  that the clients share as much as possible: one open rule in health-core for both clients (the
  extension decides; with no extension, the stored type decides; only the existing passive viewable types),
  built as its own PR with an adversary and Codex review (lead M13, in progress).
- **R24** finished: PR 2184 merged. Its follow-up, lead T38: the classifier half merged (PR 2187); the YouTube
  half is no longer held, since PR 2183 merged; next, `app/lib/youtube-context.ts` joins `ChatDocsState`.
- **R4** PR 2 merged (PR 2182).
- **R14** merged as PR 2181 (lead H35).
- **R24** follow-up, lead T38, done: the YouTube prompt template joins `ChatDocsState` as an optional doc
  (US-15 AC82); its import-time reader in `app/lib/youtube-context.ts` is gone.
- **R28** closed, both leads done before this check: H48, the cleanup keeps skips (PR 1866, US-15 AC68:
  `cleanupSkippedRows` deletes by age; the RPC is no longer called), and H49, the lifecycle as one union
  (PR 2087, `app/lib/youtube-bot-lifecycle.ts` with its table test). The unused RPC stays in
  `supabase/rls-policies.sql` until it is dropped live.
- **R13** done: PR 2218 merged (lead H14, US-34 AC13). An out-of-range profile value holds no remote change; the
  form alone decides, and the refused phase is gone.
- **R24** done: PR 2210 merged (lead T38's YouTube half, US-15 AC82).
- **R9** design settled by the owner: per-token rows, "option B" (design note PRs 2215 and 2220, merged). The
  build merged later that day: PR 2230, which carries PR 2221, as 9b90e9aaa; Deploy 45959526193 and engine release
  45961796099 green. Live on the web and in the iPhone engine.
- **R19** blocked by R1: the owner's order was R1, then R9, then the switch hold union; R9 is done.
- **R2, R22, R28** done, as recorded above.
- **R29** built (US-52 AC17, lead C24): the iPhone's conversation read is one `ChatThreadRead` state; a failed read
  says so in the web's words and keeps Send locked.
- **R30** iPhone half built (US-02 AC12, lead H73): the rule moved to health-core `bp-advance.ts`,
  the sheet asks it through the optional door `bpSysAdvance` and holds its move as one `SystolicAdvance` state.
  Web half: PR 2433 (US-02 AC13, 2026-12-03); held PR 2146 was closed, so `ValuePage.tsx` was free.
- **R29, R30 and M13 merged** in batch PR 2249 (9d39fc7ec) with PRs 2202, 2203 and 2204. Proof on the batch:
  iPhone unit tests 1206 passed, 0 failed, in both time zones; the full UI suite 33 of 33. Not yet deployed or
  released to the engine at this check.
- **Tour** PR 2209 merged (511eb0b10). iPhone build 15 (version 0.3) was archived from it the same day; it waits
  for the owner's TestFlight upload.

## Status, 12 Dec 2026

Checked against `main` at 1db858b6b, each named PR's state and the code. Counts: done 20, part done 7, open 3,
blocked 3, held 0 (2 Dec: 18, 7, 4, 3, 1).

- **R30** done: the web half merged in PR 2433 on 2026-12-03 (lead H73).
- **R11** part done: S16 and S65 merged in PRs 2436 and 2468; a simulator run on them is still owed. S71 not started.
  PR 2679 put the backup offer's wait in the offer state and left the remote-erase wait unchanged.
- **R15** part done, no longer held: PR 2151 closed unmerged; the web half landed as four PRs (2372, 2375, 2383,
  2395). The iPhone half waits on a scope choice.
- **R17** done: PR 2732 (batch 2736) generates the table of calls the phone's cloud adapter sends and pins the
  hand-written `EngineHTTP.routes` to it both ways. Orchestrator ruling 2026-12-12: the native list stays native,
  held to the table (lead M12 done).
- **R8** H121 done (PRs 2405, 2407); H119 and H120 not started.
- **R16** M5, M11 and M16's height format merged (PRs 2415, 2470, 2508); M1 and the welcome demo's units are left.
- **R4** PR 2155, whose files overlapped, closed unmerged; nothing holds PRs 3 and 4 back on files.

## Status, 13 Dec 2026

Checked against `main` at d46dd8e71 for the PRs merged on 12 and 13 Dec. Counts: done 27, part done 3, open 0,
blocked 3, held 0.

- **R6** done: M6 merged in PR 2848 (typed `EraseReason` read by `EraseText.refused`).
- **R8** done: H119 and H120 merged in PR 2865.
- **R15** done: the iPhone half of A2 merged in PR 2875.
- **R7** done: H200 merged in PR 2889; H113 and H130 in PR 2900.
- **R10** done: H122 merged in PR 2887; H123a closed by ruling, its retry and sentence merged in PR 2894.
- **R16** done: M1 and M16's welcome demo units merged in PR 2895.
- **R11** S71 merged in PR 2863; the simulator run owed on S16 and S65 is left.
- **R4** PR 3's first half (the readers) merged in PR 2849; its second half and PR 4 are left.
