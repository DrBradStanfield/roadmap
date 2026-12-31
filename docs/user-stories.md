# User Stories — Health by Dr Brad

The user-perspective spec for every journey in the tool. Written 2026-08-07, grounded in the first usage audit ([usage-audit-2026-08.md](usage-audit-2026-08.md)); the architecture reference is [architecture-v2.md](architecture-v2.md). Each story carries acceptance criteria (AC), the **usage evidence** we have, and the **test status** against the current suites.

- [The product constitution](stories/_constitution.md)

---

## Epic A — Entering health data

- [US-01 · Progressive first fill (guest)](stories/US-01.md)

- [US-02 · Vitals entry incl. blood-pressure pair](stories/US-02.md)

- [US-03 · Blood-test matrix entry & backfill](stories/US-03.md)

- [US-04 · Correcting a saved value (FHIR)](stories/US-04.md)

- [US-05 · Unit switching](stories/US-05.md)

- [US-06 · Medications, supplements & screenings](stories/US-06.md)

## Epic B — Getting the plan

- [US-07 · Personalized suggestions with evidence](stories/US-07.md)

- [US-08 · Print / save my plan](stories/US-08.md)

- [US-79 · My health on the web and my doctor-visit summary](stories/US-79.md)

## Epic C — Owning my data (local-first)

- [US-09 · Choosing where my data lives](stories/US-09.md)

- [US-10 · Cross-device convergence](stories/US-10.md)

- [US-11 · Deleting my data](stories/US-11.md)

- [US-29 · My AI agent reads and writes my record file directly](stories/US-29.md)

- [US-30 · My agent computes my actual plan, offline](stories/US-30.md)

- [US-31 · My agent adds and corrects values in my record](stories/US-31.md)

- [US-32 · My AI assistant connects to my record](stories/US-32.md)

- [US-33 · I follow the command-line guide and it works](stories/US-33.md)

- [US-34 · The record on screen keeps up](stories/US-34.md)

- [US-35 · My assistant imports my lab files](stories/US-35.md)

- [US-36 · My assistant reads my files and my record stays structured](stories/US-36.md)

- [US-37 · My assistant notices the files I dropped in my folder](stories/US-37.md)

- [US-38 · The tool tells me it is open source and what that lets me do](stories/US-38.md)

- [US-39 · The public repo answers](stories/US-39.md)

- [US-40 · A second model reviews my work before it ships](stories/US-40.md)

- [US-46 · Approved agent PRs ship without a manual nudge](stories/US-46.md)

- [US-47 · Documentation Artifacts built from Markdown keep their links working](stories/US-47.md)

- [US-48 · Our dependencies carry no known vulnerability, and upgrading the tooling never hollows out a test](stories/US-48.md)

- [US-49 · Production errors stay readable: scanner probes never flood Sentry](stories/US-49.md)

- [US-41 · My assistant searches Dr Brad's knowledge base, offline](stories/US-41.md)

- [US-42 · Knowledge refresh: source-faithful re-authoring of pathways and references in reviewed batches (**added 2026-09-29**, plan: claude_business docs/roadmap-chat/knowledge-refresh-plan-2026-09-29.md, Phase 0 step 5)](stories/US-42.md)

## Epic D — Lab uploads & documents

(Epics D–G were deleted from this file by commit `2285724` on 2026-09-01 — a session's truncated read written back whole — and restored verbatim from `bedc71b0` on 2026-09-06, with the dated notes below bringing them up to that day. `build-user-stories-html.ts` now refuses a source that references an undefined story, and CI refuses one that drops a story its base defines (US-64 AC11).)

- [US-12 · Upload lab reports](stories/US-12.md)

- [US-13 · Review before save](stories/US-13.md)

- [US-14 · Document archive](stories/US-14.md)

- [US-72 · A US, UK or Canadian iPhone user's blood tests come in from Health Records](stories/US-72.md)

- [US-78 · I see all my medicines from Health Records and choose what goes into my plan](stories/US-78.md)

- [US-82 · I choose which results to add from my Dropbox Inbox · **added 2026-12-23**](stories/US-82.md)

## Epic E — Chat

- [US-15 · Ask about my plan](stories/US-15.md)
- [US-16 · Chat can fill my form](stories/US-16.md)

- [US-59 · A signed-in customer can pause, skip or cancel a subscription in the microvitamin.com chat](stories/US-59.md)

- [US-50 · Topic masters: one current page per supplement, and the chatbot loads it instead of old posts (**added 2026-10-20**, plan: claude_business docs/roadmap-chat/chat-topic-masters-plan-2026-10-20.md, Brad decisions D1–D20)](stories/US-50.md)

- [US-43 · The chatbot's knowledge base stays consistent (weekly lint)](stories/US-43.md)

- [US-45 · The chatbot answers Potassium Fiber questions from the signed label](stories/US-45.md)

## Epic F — Staying engaged

- [US-17 · Email reminders](stories/US-17.md)

- [US-18 · Generate my plan as a downloadable PDF (guest capture button)](stories/US-18.md)

- [US-44 · Funnel page: Save as PDF without the email box](stories/US-44.md)

- [US-22 · Plan-ready email + address validation](stories/US-22.md)

- [US-19 · Sending feedback](stories/US-19.md)

- [US-20 · Mobile](stories/US-20.md)

- [US-21 · Additional blood tests on the main matrix](stories/US-21.md)

---

- [US-23 · Typed-email reminders](stories/US-23.md)

- [US-24 · Add my check-ups to my calendar](stories/US-24.md)

- [US-25 · The mobile app](stories/US-25.md)
- [US-52 · Chat and lab upload in the iPhone app, with no sign-in](stories/US-52.md)

- [US-53 · The YouTube bot skips a comment it cannot reply to, and never reports that as an error](stories/US-53.md)

- [US-54 · A new iPhone user reaches their plan in under a minute](stories/US-54.md)

- [US-55 · Resting heart rate, VO2 max, steps and sleep come in from Apple Health](stories/US-55.md)

- [US-56 · Resting heart rate, sleep, VO2 max and steps from Apple Health, shown in the app and never in the record (heart rate dropped, US-73, 2026-11-05)](stories/US-56.md)

- [US-57 · After onboarding, a short tour shows a new iPhone user how to read My plan](stories/US-57.md)

- [US-58 · A metric page and each medicine question explain the measure, as Apple Health does](stories/US-58.md)

- [US-60 · A person who does not drink can dismiss "Reduce alcohol intake"](stories/US-60.md)

- [US-61 · A US adult sees Brad's own products on the plan's supplement cards](stories/US-61.md)

- [US-80 · I tick the supplements I take from a suggested list, and a US adult sees Dr Brad's products there](stories/US-80.md)
- [US-81 · Apple Health days in the person's own cloud, shown on the web](stories/US-81.md)
- [US-83 · The Android app shows the same health record as the iPhone, from the same engine](stories/US-83.md)
- [US-84 · I can ask a question from the native Android app](stories/US-84.md)

- [US-62 · The web app looks and works like the iPhone app](stories/US-62.md)

- [US-26 · Action links](stories/US-26.md)

## Epic G — Operational bots (non-avatar: Brad is the user; ops-safety specs only)

- [US-27 · YouTube bot posting caps hold when the data layer fails](stories/US-27.md)

- [US-28 · Daily crons survive transient lock errors](stories/US-28.md)

- [US-51 · Brad's embedded-admin buttons run their action](stories/US-51.md)

- [US-76 · Brad sees which feature spends Anthropic money](stories/US-76.md)

- [US-63 · A Claude Code session talks with Hermes in one Discord channel, safely](stories/US-63.md)

- [US-64 · Every session's work lands through its own worktree and PR](stories/US-64.md)
- [US-65 · A record with entries this version cannot read still opens](stories/US-65.md)

- [US-66 · Every blood test lives in one table, and the plan reads it from there](stories/US-66.md)

- [US-68 · I note a change I made and see it on my charts, grouped with my medicines](stories/US-68.md)

- [US-69 · My iPhone notices when I start walking more, or less](stories/US-69.md)
- [US-67 · The iPhone chat saves what I tell it, after I confirm](stories/US-67.md)

- [US-70 · Condition guides: the chatbot answers condition questions from our own pages](stories/US-70.md)

- [US-71 · Local test:all runs one at a time on this Mac](stories/US-71.md)

- [US-73 · My health: one iPhone tab for my numbers and my plan](stories/US-73.md)

- [US-74 · Waist-to-height ratio and BMI: one measurement on its own page](stories/US-74.md)

- [US-75 · Blood pressure: two readings, their average and its stage, on their own page](stories/US-75.md)

- [US-77 · A record-first plan on the iPhone](stories/US-77.md)

## Coverage priorities — 2026-08-07 pass: DONE

1. ✅ US-10/US-04/US-11/US-13 — RoadmapStore + SyncManager suites landed (16 tests) and **immediately caught the eraseEpoch-resurrection defect** (see US-11), fixed same day.
2. ✅ US-03 — date-defaulting semantics pinned.
3. ✅ US-07 — LDL-without-total already covered; verified.
4. ✅ US-02 — BP dead-click + tooltip fixes shipped (collapsed-row value click, matrix shell focus, click-toggleable InfoTooltip, mobile fixed-bar clearance).

**2026-08-07 later passes:** US-12 pure-pipeline tests landed (incl. the real `health.zip` local fixture); store gaps closed (deleteLabValue, documents, screenings, reminder prefs — which caught and fixed the US-17 opt-out revert bug); input hardening (US-02 AC4–6) shipped and live-verified; US-21 catalogue scaffold (`lab-catalog.ts`) created.

Still consciously deferred, each needing infra or a product decision first: cloud adapter unit tests (OAuth mocking heavy), chat UI + upload modal state machines + canvas/pdf.js rendering (need browser-mode test infra — jsdom/Playwright component testing), print (manual/live verify), HealthTool hydration gate (UI-level), reminders opt-in UX path (pending the keep-or-kill decision).
