# Chat-Retrieval Learnings — append-only

Durable, non-obvious learnings about how the chatbot's retrieval actually
behaves and how to improve it. Maintained by the retrieval loop (see
[LOOP.md](LOOP.md)) and by build sessions. Dated, tagged, newest at the bottom.
Read before appending — no duplicates.

Tags: `[retrieval] [classifier] [latency] [content] [loop]`

- **2026-08-07 [retrieval]** The 08-07 experiments are the charter's Ground
  truth 1–5 (one string per entry; keywords unread, and appended to the index
  the worst arm, its 224-char term dump burying the discriminating sentence;
  ~150 chars optimal; blanket rewrites regress, targeted fixes
  win; uniform style). Detail the charter omits: stripping the boilerplate from
  ALL 709 pathways scored the same 96.3%, and truncating a 269-char body-derived
  summary at 150 beats purpose-writing 150 chars (pruned 2026-10-03). W46, Sonnet 5.5 router: 36
  mixed summary changes (21 masters, 8 re-sourced, 7 guides) tied the old ones, 298/322 each on a paired arm.
- **2026-08-07 [retrieval]** The router systematically emits `guideline-diet`
  for the handle `diet` — concatenating the bracketed TYPE label onto handles
  that are single generic words. The allowlist silently dropped these, so
  correct routing looked identical to "no relevant content". `repairHandle()`
  now strips a leading `<type>-` when the remainder is a real handle. This was
  the entire cause of the supplement category's protein failures.
- **2026-08-07 [classifier]** Router Rule 6 said "the user's own lab values"
  should return empty, but the classifier had no label for them — so every
  "What is my BMI?" fired a ~1.6s router call that came back empty. That was
  the single largest empty-handle bucket (35%). Added a `MEASUREMENT` label,
  scoped narrowly to read-back and correction; interpretation ("is my Lp(a) a
  concern?") deliberately still routes, because that is exactly the question
  the reference content exists to answer.
- **2026-08-07 [loop]** Corroboration count is not evidence: a stale estimate in four places outvoted
  the measured figure in two (a "250–400 ms" router measured 1,615 ms). Prefer one measurement.
- **2026-08-07 [loop]** Four separate production/harness divergences were found
  in one day: the harness didn't truncate summaries, didn't substitute
  `{{ENTRY_COUNT}}`, kept its own copy of the valid classifier labels, and kept
  its own handle validation. Each one silently produced wrong pass rates. When a
  harness result surprises you, first check the harness mirrors production.
  Fifth instance 2026-08-30: routeQuery silently scored any non-OK API
  response as ∅ — an API-400 brownout mid-session read as a 92.8%→19%
  "regression" (and ∅ scores as PASS on expected-empty fixtures). Fixed:
  errors now print, count, and fail the exit code. A sudden collapse across
  unrelated categories at once is the API, not your edit. Sixth, 2026-10-11:
  a router reply that failed JSON.parse scored as a silent ∅ (fixed 10-12, US-15 AC28: now an error).
- **2026-08-07 [content]** Drug-centric queries miss condition-centric
  summaries. "Which statin has the mildest side effects" failed against
  `hyperlipidaemia` whose summary described the *condition*; the answer was in
  the body all along. When a query names a drug, check whether the owning
  document's summary names it too.
- **2026-08-10 [retrieval]** A router reply with >3 handles once failed Zod's
  `.max(3)` whole (3 of 27 W33 empties); `sanitizeRawHandles` now slices to 3.
  W41 (Sonnet 5.5): a reply of two JSON objects with "Wait, correction"
  between them failed `extractJsonObject` (first `{` to last `}`); real
  handles in both. Replays: 0 of 16 as typed, but 1 of 6 on a long
  list-shaped paraphrase (harness L3), scored a silent ∅. Fixed 10-12 (US-15 AC28,
  `app/lib/router-reply.ts`): router and harness take the last object that parses and holds a `handles` list.
  W43: a third shape, prose reasoning ("per rule 7 …") that hit the 200-token cap
  before any JSON; replay 10/10 clean. Parsing the last object does not save it.
- **2026-08-10 [retrieval]** YouTube empty-handles are structurally different
  from web ones: the bot pre-loads the video's companion blog into the reply
  context (`findBlogByVideoId`), so an empty router result on an on-topic
  comment is usually CORRECT — the router's only job there is cross-content.
  The router gets no video context (a follow-up gets its parent comment from 11-25,
  H415), so oblique comments ("could it cause blindness?") are unroutable.
  Categorise YT empties against the companion blog before calling them misses.
  On YouTube a GREETING or (from 10-29, US-15 AC41) SPAM label means NO reply
  (`SILENT_ON_YOUTUBE`), and the classifier labels many
  comments GREETING (W41: 35 of 55 events; 16 substantive health claims and
  one direct question among them, the rest reactions, thanks and spam).
  First-person vendor spam read as a health claim (W43: 19-comment burst, ROUTE
  14, three replies); SPAM label from 10-29T22:01Z (AC41). Check commit times
  before reading a label count: W44's book-promo trio came 10 h before it. From
  11-02 a company speaking as itself is SPAM too. W45: empties tripled (19 → 55) when
  the per-video cap rose 10 → 30 at an unchanged 24% YouTube empty rate: read the rate. Dedupe YouTube turns on `followUpCommentId || commentId`: `commentId` is the thread's (W47: 22 false repeats).
- **2026-08-10 [retrieval]** Term presence in the visible summary is necessary
  but NOT sufficient: before any summary edit, check what the router picked
  INSTEAD. On the Haiku router, steals (a theme neighbour beating the named
  entry) were immune to summary edits from both sides, and one summary line
  could flip distant fixtures: attribute those only with paired full-suite arms. W49, Haiku 5.5:
  two one-line edits each cost 2–3 distant fixtures 4/4 vs 0/4 over interleaved category arms, while
  Sonnet rose (2026-W49.md); one Haiku arm cannot tell that from noise. A known-fail that passes
  after an index change is not fixed until a pinned-index arm agrees. **W40, Sonnet 5.5 router (v2, 09-29): PCSK9,
  ApoB derivation, liver hypodensities, statin-cognition, tirzepatide
  company, natto and K2 disagreement pass on both full arms.** Still failing:
  Lp(a)-diet on one arm (never stolen), D3-in-product ∅ on both, a
  child-anxiety population hit on one, own-data asks ∅ 6/6. Model, rule 7,
  12 fixtures and the harness changed together: not attributable.
  W42: index growth makes fixtures stale (W46: cancer-screening took a FIT ask and 2 sex-bleeding symptoms). 40 refresh entries won 4 fixtures
  whose `expected` predates them (anxiety, GORD, dysphagia); an arm on the
  pre-change index (`git show 2abe071^:docs/blog/index.json`) attributes it.
  History: [notes/router-steals-and-shapes-2026.md](notes/router-steals-and-shapes-2026.md).
- **2026-08-10 [loop]** Baseline a production failure in the harness BEFORE
  editing anything: the 08-05 MSM miss already passed at baseline (the 08-07
  fix wave had fixed it). Production failures predating the last fix wave may
  be stale — or pure sampling noise: confirmed again 2026-08-22, when the ECA
  routing miss (production empty that same morning) passed 3/3 at baseline
  with no edit. One production empty is one router sample, not a defect.
  W38: baseline the text AS TYPED — one word flips a fixture ("my" for "the" made
  a ∅ 3/3 liver "shape"; W45 "my renin" ∅ 3/3 vs "my renin result" a guide 3/3;
  "Bombyx mori" ∅ vs "silkworm extract" 3/3), so paraphrase fixtures close to as
  typed and re-run them; one 3-run arm is weak evidence either way.
- **2026-08-22 [retrieval]** Router-prompt rules work by POSITION: carve-outs
  buried in rule 7's empty-list bullets were inert; a top-level "practical
  questions route" rule fixed all five refused shapes (08-30, suite 89.3% →
  91.7%). The 09-24 second pass added a selection rule; four of nine drafts
  regressed CLINICAL routing, caught only by numbers or the adversary.
  Rules: selection guidance sits BELOW rules 1 and 2 and never empties a
  match; score like-for-like on ONE fixture file; one 3-run arm is weak
  (the same prompt flips 1–3% of fixtures per arm; W40 A vs A2: 297 vs 295).
  Trail: [notes/router-second-pass-2026-09.md](notes/router-second-pass-2026-09.md)
  and [notes/router-steals-and-shapes-2026.md](notes/router-steals-and-shapes-2026.md).
- **2026-09-05 [loop]** The cloud runner is uid 0 (root): chmod-based tests
  can't fail writes, so health-core's US-31 AC8 (`file-adapter.test.ts`)
  fails in this env on a CLEAN tree — verify on clean tree before blaming
  your changes. Same class: `npm install` here strips `"dev": true` flags in
  package-lock.json (npm-version artifact) — revert it, don't commit it. No node_modules (W49):
  ONE worker installs before any other starts; two parallel `npm ci` runs broke each other.
- **2026-09-05 [content]** The YouTube bot persists its skip decision as a
  literal `SKIP_NO_REPLY` 1-word assistant row (W36 3, W37 20/45, W39 8/41) —
  exclude them from reply-length stats or the median reads low (W37: 66 words
  without, 52 with); proposal filed W36. Replies carried an AI tag
  (`[written by Brad AI for testing]`, then `[by Brad AI]` from 10-19) until US-15
  AC43 removed it on 10-30: raw and stripped counts converge from W45. Strip URLs
  but KEEP the punctuation after them before splitting sentences: W43's worker read
  13/29 replies as >5 sentences (4), W44's 29/36 as having a >25-word one (3).
- **2026-09-19 [latency]** The cache-hit rate is an inter-arrival metric, not
  a router property: on the 5-minute TTL every W36–W38 hit fell within 300 s
  of the previous router call (13/13, 10/13, 2/2) and none beyond (0/28,
  0/34, 0/16). Its rise and fall is traffic burstiness; W33's "mix-shift"
  and three later "watch" notes chased that. W40 confirmed the 1-hour TTL on
  v2: measured to the previous SAME-version call, every v2 miss came >3,600 s
  after it; 2 of 13 hits had no v2 call in the hour before (an unlogged
  caller on the production key, unverified; W42 again: a hit 46,695 s after
  the previous logged call). A v1 call cannot warm v2.
- **2026-10-03 [latency]** The Sonnet 5.5 router is slower in production than
  the Haiku one it replaced: W40 v2 median 2,234 ms, p90 3,469 ms (n=24) vs
  v1 1,225 / 1,666 ms (n=19); v2 cache misses median 2,826 ms vs hits 1,340.
  The harness reads p50 ~1,260 ms on a warm cache, so harness latency
  understates production. W41 (all v2, n=39): median 1,627, p90 2,989 ms. W48: YouTube
  back on Haiku 5.5 from 11-26 (AC78; first Haiku reply row 09:08Z; no per-row router model) ran
  median 617 ms (n=31) vs 1,637 on Sonnet, hit 35% vs 67%: own cache. Never act on one week.
- **2026-09-19 [loop]** Production brownout signature (09-11 04:45–06:18Z):
  5 router timeouts at 11,006–11,013 ms — the router's 5 s call + 1 s backoff
  + 5 s retry (`ROUTER_TIMEOUT_MS` in `chat-router.server.ts`, `RETRY_MAX_ATTEMPTS`
  2) — with 5 classifier `ERROR` labels in the same window, all one YouTube
  thread, recovered by 06:45Z. The timeouts ARE the week's p90 — report p90
  with and without error rows (nearest-rank from W37 on). Classifier ERROR
  fails open to the router by design; router failures reach Sentry only as
  `warning`-level events (`reportRouterFailure`), so a burst raises no alert.
  10-26 (W44): our own spend limit made every call 400 for 8 h (Brad raised it;
  sentry-fix ledger): check the cap first. 212 ERROR rows at ~130 ms.
  They collapse the all-rows median to 134.5 ms: report latency and cache hit on
  non-error rows. YouTube retries each failed comment every tick (64 → 209 rows).
- **2026-09-29 [content]** Weekly knowledge lint (US-43): steps, rules, schemas, cost and baseline in [notes/weekly-lint.md](notes/weekly-lint.md).
- **2026-10-03 [loop]** A non-miss bucket needs a run against rule 7, not a judgment: W40 called a
  lab paste "no defensible handle" and "search again" "unjudgeable"; both were misses (W48 again: an
  own-data ask in a new bucket, AFib called a gap). Widget rows drop `first`/`recent`; a conversation_id
  join recovers them. Replay through real `routeQuery` in scratch: it reads `ANTHROPIC_API_KEY_<PURPOSE>`
  first, so set `ANTHROPIC_API_KEY_CHAT` (or `_YOUTUBE`) from `ANTHROPIC_TEST_API_KEY` and unset
  `ANTHROPIC_API_KEY` for that command (`env -u`); if the test key is empty, stop and report a data gap (charter). A YouTube
  follow-up's message row is ~1 s older than its event: filter it out of history (W48: 3/3 became 1/3).
- **2026-10-18 [loop]** Own-data X3 ("can you analyze my data") failed upstream until US-15 AC36
  (production sent '{}'); it now sends saved values and `missingInputs`, so a miss is real. Partner
  fixture `us-15-ac36-2026-10-18` checks the answer asks for height; neither measured yet.
- **2026-10-18 [classifier]** A classifier model swap moves labels with no
  prompt change. Replayed with thread context, Haiku 5.5 labelled six
  mid-thread value corrections ROUTE 30/30; Haiku 4.5 said MEASUREMENT 12/12.
  `test-classifier.ts` sends no prior turns, so it cannot see this. Replays:
  production classifies the RAW text (`classifyTurn`, `chat-router-stage.server.ts`); widget rows store
  digits as `#` (US-15 AC33), so substitute values (a masked replay flipped
  1 label in 11). No column records the classifier model per turn.
- **2026-10-25 [retrieval]** Router v4 (pathways removed, US-15 AC39, 10-22):
  symptom questions drift to TREATMENT entries against rule 1 (heartburn →
  alginates, constipation → psyllium, nerve pain → alpha-lipoic acid, chemo
  nausea → ginger): 8 of 18 fails on the first v4 arm (250/268). Rule 1 was
  rewritten in the same change, so the cause is unattributed. Pre-v4 arms are not comparable: 42 fixtures were deleted and 146
  re-pointed to ∅ on 10-22. Baseline any v4 change against a v4 arm.
  **Brad 11-01: no interim router fix.** The replacement landed as US-70's 11 condition guides.
  Re-pointing these fixtures to them is now due: report the count and propose the re-point each run until it is done.
- **2026-11-03 [loop]** YouTube assistant rows are not all replies: from US-15 AC52 a fallback or refusal stores its unposted line, and SKIP_NO_REPLY was always stored; filter them out of reply metrics (Gather step).
