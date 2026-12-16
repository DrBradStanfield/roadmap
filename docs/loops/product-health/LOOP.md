# Product-health loop — charter
Inherits everything in [../LOOP.md](../LOOP.md) (the constitution). This file
holds only this loop's deltas. Schedule: Sundays ~8:47am NZ (cron `47 20 * * 6`
UTC — the fleet runs at the weekend so its plan usage falls outside Brad's
working week; Brad ruling 2026-08-12). Registry: [../REGISTRY.md](../REGISTRY.md).

## Mission
Compound knowledge about how real people use the Health Roadmap tool: each
week the data gets richer, the documentation truer, the backlog sharper. You
REPORT and PROPOSE; build-sessions (Brad + interactive Claude) decide and ship.

## Success signal (what proves this loop earns its cost)
Proposed backlog items that get picked up by build sessions, and funnel
regressions caught before Brad notices them himself. If reports go unread and
unacted for a quarter, say so in the retro and propose the fleet review.

## Orient (read yourself, not via workers)
1. `docs/user-stories.md` — follow story links if present. Anchor every finding to a US-id
   (no covering story = a spec hole = itself a finding). From the repo root, count stories with
   `node --input-type=module -e "import {loadStories} from './tools/stories.mjs'; console.log(loadStories().match(/^### US-/gm)?.length ?? 0)"`.
   Compare with last week's report: a story that vanished is a CRITICAL
   finding (2026-09-01: 17 stories lost to a truncated read written back
   whole, invisible for 4 days). The build gate
   (`scripts/build-user-stories-html.ts --check-against`) refuses such a source in CI now.
2. The two most recent reports here + `RULES.md` + `LEARNINGS.md` + `metrics.csv`.
3. `docs/usage-audit-2026-08.md` §6 — the baseline backlog.
4. The week's sibling-loop reports (`docs/loops/*/` files changed in the last
   8 days, sentry-fix and chat-health first): they often already hold the
   week's platform facts (W39: sentry-fix had recorded the GitHub account flag
   on 09-20; this loop learned it from Gmail a week later).

## Gather (fan out workers; every unreachable source is a NAMED gap)
- **Clinical mutation check**: follow [mutation-check.md](mutation-check.md) (US-48 AC7).
- **GitHub account status, before any GitHub read**: zero Actions runs in 8
  days, a 404 fleet dashboard, or empty repo search is an account or platform
  question (check Gmail for a GitHub Support thread) before it is a quiet week
  — a flag silently removes Actions, Pages and the `loop-issue-notify` relay
  at once (W39). While the relay is down, a decision issue is the durable
  record, not the delivery: say so in the report. Then list Actions runs PER
  WORKFLOW, scheduled ones included: a cron workflow (Workflow Integrity,
  Stranded branch watch) with no `schedule` run in its last 2 days is dark,
  even while push runs flow (W41: both dark 22 days after the flag lifted).
- **Feedback emails** (Gmail MCP): `subject:"Health Roadmap Feedback" newer_than:8d`, AND replies
  to our own emails, read first: `newer_than:8d -from:me (subject:"Health Roadmap" OR
  subject:"Health Plan" OR subject:reminder)` (plan-ready, reminder, Klaviyo follow-up).
  W42's worst report (urine creatinine read as serum) came as a reply; so did W40's Drive one.
- **Supabase** (env: `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
  `SUPABASE_PRODUCT_HEALTH_KEY` — a READ-ONLY role, SELECT-only on the 8
  operational tables, expires 2027-08; you never get the service key. REST
  calls: `apikey: $SUPABASE_ANON_KEY` + `Authorization: Bearer
  $SUPABASE_PRODUCT_HEALTH_KEY`. Check presence with `env | grep -c SUPABASE`,
  never print values): 7d vs prior-7d `chat_match_events` (one row per
  answered turn on every surface; split by `router_context->>'platform'`,
  REST filter `router_context->>platform=eq.widget`, no quotes —
  the widget stores no `chat_messages` since 2026-09-10, US-15 AC7); new
  `feedback_submissions`; `product_events` by `event_name` — the funnel:
  results_viewed → upload_started/saved/extract_failed (started and saved fire once per TAB) →
  upload_outcome (one per RUN, US-12 AC10: sum its integer keys `picked`, `withValues`,
  `documentOnly`, `noValues`, `openFailed`, `tooLarge`, `truncated`, `serverError`, `limitError` (the daily
  limit, and since US-12 AC17 also files past the 200-file cap of one upload),
  `refused`, `tooLong`, `valuesDropped`, `docx`, `picturesOnly` (US-12 AC13; `docx` overlaps the
  others), `undatedPrevious` (US-12 AC14: values from an undated previous column, not files); a key not sent is 0 (zero counts are omitted); an unpaired start is located by its outcome row) →
  cloud_connect_started/success → chat_opened → correction_made →
  lab_rows_viewed/lab_row_added → measurement_refused (US-35 AC17: a refused blood test
  value at the upload save, split by `refusal`, and by `metric` for `invalid-value` only: an
  `out-of-range` row names no metric, so it never says whose value is past a bound; never a
  value. It fires once per tab per (metric, refusal) pair, so it counts kinds of refusal, not
  refused values; for `out-of-range` the metric keys that throttle in the browser and is never
  sent, so two tests past their bounds in one tab are two rows with no metric) →
  medication_history_viewed →
  reminder_optin/optout → report_email_* →
  reminder_sent (server; cross-check against `reminder_optin_v2.last_sent`
  stamps) → reminder_email_clicked (server; the reminder button, counted
  apart from the plan-ready `report_email_clicked`) → email_landing_empty
  (browser: an email arrival that found no plan in that browser; recovery
  is the same `visitor_id` then firing results_viewed or
  cloud_connect_success) → the connector family, whose OAuth funnel runs
  `mcp_authorize_shown` → `mcp_authorize_refused` (split by `reason`: a
  refused vendor shows here and nowhere else) → `mcp_consent_posted` →
  `mcp_connect` / `mcp_connect_failed` (whose `reason` now covers `/token`
  too: a `token-*` word means a client that reached the last door and still
  got no token; exclude `mcp_connect` rows whose `metadata.via` is
  `reviewer` from connect counts, since those are app-store reviewers
  (OpenAI, Anthropic) on the invented account, US-32 AC38, AC49), then `mcp_tool_call` /
  `mcp_import` / `remote_change_applied` (metadata breakdown by tool, client,
  route, reason, and `backend` local|cloud, since a guest's second tab counts
  too; value-free by design — while n is tiny these are Brad's own
  verification, not adoption); `guide_opened` split by `placement`
  (header|footer|plan_footer), read against `results_viewed`; the web
  redesign's (US-62 AC1, once the widget sends them; **`results_viewed` was
  redefined 2026-11-01, live from that deploy (US-62 AC5): plan on screen, no
  longer plan mounted, so phone counts before it run high; never trend across
  it**): phone `tool_opened` →
  `results_viewed` share is its primary metric (`device` phone|desktop),
  `onboarding_step` by `step`, `onboarding_done`, `signin_opened` by
  `placement` (top_bar|plan_panel); `lpa_unit_selected`
  split by `unit` and `from` (the Lp(a) control's three units, labels only,
  US-05 AC2), read against `results_viewed`; `lpa_check_answered` split
  by `answer` (the Lp(a) check's mg/dL, nmol/L, mg/L or keep, the first
  three a correction written; keep = Neither, or any answer that would
  save the stored value; labels only, US-05 AC3). It is
  sent once per tab, so the split counts each tab's first answer only;
  `chat_run_roadmap` (server: the chat ran the plan on values typed into
  it; `count` used and `rejected` stated values, counts only, read against
  `chat_opened`, US-15 AC33); `chat_profile_edit` split by `field` (sex|heightCm) and
  `choice` (shown|saved|declined): the saved/shown ratio is the chat-proposed profile save's
  adoption, names only, never a value (US-16 AC2); `subscription_action_confirmed` (server, name only: a customer
  confirmed a subscription change card in the microvitamin.com chat, US-59 subscriptions; a zero
  is by design while `CHAT_SUBSCRIPTION_ACTIONS` is off); `reminder_optin_v2` total by `provider`. Read `mcp_authorize_shown` with a
  clock: more than two rows a second from one client, with no
  `mcp_consent_posted` following, is a probe scanning the door, not people
  trying to connect — count it as traffic and say so, never as demand.
- **Sentry** (`SENTRY_AUTH_TOKEN`): issues first-seen last 7d + big movers,
  project `dr-brad-inc/javascript-remix`, `statsPeriod=14d`.
- **Workflow integrity** (out-of-band backstop for the CI tripwire):
  `git log --since="8 days ago" --format='%an|%ae|%h|%s' -- .github/workflows/` — any
  commit not from Brad (his machine or his merges) is a CRITICAL finding:
  lead the report with it AND open a "🎯 Decision needed" issue.
- **Clarity** (`CLARITY_API_TOKEN` = drstanfield, `_MICROVITAMIN` = commerce):
  `https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=3`,
  Bearer auth. Its window is ~1–3 days: a sample, not the week — trends come
  from metrics.csv, not any single pull.
- **GitHub** (MCP, repo-scoped): issues labelled `from-connector` — the
  connector files a user's bug report as a public issue (US-32 AC9, live
  2026-09-03); organic ones are feedback, Brad's own path tests are not.
- **PR cycle time** (read-only `gh`; a cloud run feeds `--file` a JSON of merged PRs):
  `node tools/pr-cycle-time.mjs` prints this week's `prs_merged`, `pr_cycle_time_median_h`
  and `_p90_h` rows (PR opened to merged); append them to metrics.csv every week.
- **External inbound** (US-39; Brad 2026-10-14, in place of a scheduled
  repo-health loop): once per run, do repo-health's triage pass exactly as
  `docs/loops/repo-health/LOOP.md` defines it: origins, classes, its Public
  speech rules (at most two disclosed comments, each reviewed before it is
  posted), escalations and security handling. Its schedule and report file do
  not apply. Log in its `ledger.csv`, `metrics.csv` and `feature-backlog.csv`;
  the report gets one line, and drafted replies for Brad go in it verbatim.
- **Newer-Sonnet check** (audit `claude_business docs/roadmap-chat/chat-audit-2026-09-29.md` §4.3, US-15
  AC18). Run `npx tsx tools/check-newer-model.ts` (needs
  `ANTHROPIC_TEST_API_KEY`). Exit 0 = nothing newer; 1 = a named gap. On exit
  10, run the answer-hop commands it prints (`--answer-model … --answer-check`,
  `test-tool-edits.ts --model …`) against the candidate AND the pinned model,
  same day; the router and classifier lines only if the PR also changes those
  pins. Then open a `claude/` PR that bumps `CHAT_MODEL` in
  `packages/health-core/src/models.ts` (this run's one Tier 3 PR). **It ships
  automatically** through the Tier 3 pipeline (Brad, 2026-10-14: "B: fully
  automatic") when every harness ran and the candidate scored at least the
  pinned model on each: open it with the `auto-ship` label (US-46 AC21; a PR
  without it never ships on its own). Anything less (a lower score, a failure, a harness that
  could not run, the test workspace's spend limit included) opens the PR
  labelled `hold` and not `auto-ship`, for Brad. The PR body gives both models' numbers and says the
  harness cannot catch a fabricated citation, so the veto issue tells Brad what
  he accepts by waiting. The next run compares live chat (misses, fallbacks)
  with the prior week; a regression is a revert PR through the same pipeline.
  That comparison filters out `platform=youtube`: those rows run on Haiku since US-15 AC78.
  Never edit the pin on main directly. Signal: a newer Sonnet is qualified or
  rejected within one week of release, evidenced by the PR.

Conventions: the report/metrics week label is the COMPLETED ISO data week (the
7d window ending at run time). Any funnel event reporting 0 must be classified
dead-instrumentation vs. true-zero (inspect its emit site) before it enters the
report — a zero row without that classification is a fabricated conclusion.
A metrics.csv series, once started, gets a row every week — zeros included;
folding a zero into another row's note breaks the trend (W36 review catch).

## Report sections (file: `2026-'W'WW.md` here, ≤150 lines)
TL;DR (3 bullets) · What changed per source · Funnel table w/ deltas (also
append rows to metrics.csv) · New errors · New feedback · Proposed backlog
(3–5 items: US-id, evidence, effort guess) · Data gaps · Retro (incl. charter
+ LEARNINGS line counts).

## Write scope (beyond the default `docs/loops/product-health/**`)
- Usage-evidence lines ONLY in `docs/user-stories.md` or the linked `docs/stories/US-NN.md` (never ACs or test
  status — those belong to build sessions). Never commit the .html: Pages
  builds it (US-64 AC11).
- `docs/loops/repo-health/{ledger,metrics,feature-backlog}.csv`, and comments
  or spam closes on external issues and PRs, for the inbound pass only.

## Code grant — Tier 3 "ship" (recorded by Brad, 2026-08-10)
Named area: `widget-src/**` and `packages/health-core/src/**` — MINUS the
constitution's standing exclusions (clinical: `packages/health-core/src/evidence*.ts` + the three-file sync
set; merge.ts, merge-rows.ts, merge-fields.ts; sync-manager.ts; security surfaces), which sit above every tier. Process is the
constitution's Tier 3 verbatim: `claude/` branch, failing test citing the
US-id, /simplify, PR with evidence, opened with the `auto-ship` label (US-46
AC21: auto-ship is opt-in); the pipeline (claude-review.yml →
auto-ship.yml 30-min veto window → deploy.yml) does the rest — fully
zero-click (Brad, 2026-08-10). Never self-merge or remove `hold`; never touch
`.github/workflows/**`; at most ONE Tier 3 PR per run — a weekly report that
also ships a fix is a good run, a run that ships three fixes and no report is
a failed one.

## Delivery
Commit `product-health: weekly report YYYY-Www` to main — the report is the
delivery (constitution: no email by default). Open a "🎯 Decision needed"
issue ONLY for items requiring Brad's call (keep-or-kill, spend, scope).

Charter history: [changelog.md](changelog.md): history, exempt from the cap; never inside this charter.
