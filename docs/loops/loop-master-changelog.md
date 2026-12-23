# Constitution changelog — history of docs/loops/LOOP.md

History file (exempt from the 200-line operative cap, like reports and
ledgers). Every Brad-applied constitution change gets a dated entry, newest
first. The one-in-one-out rule applies to the constitution itself, never to
this record.

- **2026-12-22 (Brad-directed: loops on Sonnet 5.6):** Brad: "I also want all of the cloud loops to start
  using Sonnet 5.6". Orchestration, the registry and the live triggers move from `claude-opus-5-5` to
  `claude-sonnet-5-6`. The `adversary` agent stays on Opus.
- **2026-11-22, later (Brad-directed: reversed, loops write to main):** Brad: "no, reverse this. you can write to
  main to log your findings, save your work in the ledger, etc." The by-PR landing rule (PR #2016) is undone: Repo
  rules, landing check, commit-early and the three charter delivery lines are back to main. The commit-to-main line
  now names Brad's standing permission, so a cloud session's permission check can see it. Lines back to 196.
- **2026-11-22 (Brad-directed: cloud loops land by PR):** The cloud runner refused pushes to main in chat-health
  W46 and W47, so both runs sat on a session branch with no PR. Brad: "do it" to "(a) a build session opens a PR
  from the branch and merges it; (b) change the landing rule so cloud loops land by PR". Repo rules now: commit on
  the session's `claude/` branch, push, open ONE PR per run; the loop never merges it. The landing check needs the
  branch pushed AND an open PR. Commit-early now says the data survives on the pushed branch. Charter delivery
  lines (chat-health, product-health, repo-health) say "by PR". Lines 196 → 194.
- **2026-10-19 (Brad-directed: loop effort medium):** Brad: "change the loop default model to medium effort
  rather than high effort." Orchestration now says the cloud environment sets `CLAUDE_CODE_EFFORT_LEVEL=medium`
  (was high, 2026-09-28) and that it overrides the agents' high pins, so cloud workers and reviewers run at
  medium too. The environment variable itself is changed by Brad in claude.ai environment settings. Line count unchanged.
- **2026-10-13 (Brad-directed: Haiku allowed in loops):** Brad agreed to remove "never Haiku" here too, matching
  claude_business's constitution (changed 2026-10-12: "haiku 5.5 is not too bad"). Orchestration's model
  bullet now allows Sonnet 5.5 and the newest Haiku for mechanical routines; the Opus pins on `worker` and
  `adversary` are unchanged. Line count unchanged.
- **2026-10-11 (Brad-directed: no Codex in loops):** Brad: "we aren't doing codex reviews in these loops
  anymore. fix this, so that future loops don't try and run it". The sentry-fix run of 10-07 had still asked
  him for a Codex run or waiver on PR #134, because CLAUDE.md made a cloud session's security-class change wait
  for one. Orchestration's Codex bullet now says loops never run, request or wait on Codex, and nothing
  mentions it; CLAUDE.md, the codex-review skill and US-40 AC10 say the same. Net -2 lines (196).
- **2026-10-07 (Brad-directed: final brief):** Brad, live in the sentry-fix
  run: "you need to give me a brief summary of what was done, why, and what's
  outstanding (with context so that I can make informed decisions) for your
  final message". Reporting gains that rule. Net 0 lines: the email and
  commit-early bullets were compressed to make room (195 lines).
- **2026-10-04 (Brad-directed: no Codex in cloud loops):** Brad: "run Codex only on your Mac, and let
  the cloud loops rely on the Claude adversary alone." Codex signs in only with his ChatGPT
  subscription on his Mac; he does not want API credits spent. Orchestration's "Codex beside the
  adversary" bullet (API-key login, 2026-09-28) became "No Codex in cloud loops": the fresh adversary
  is the whole review and the retro names it in one line, not as a gap. CLAUDE.md, the codex-review
  skill and US-40 AC10 changed in the same commit (the AC8 drift test passes). Supersedes 2026-09-28.
- **2026-09-28 (Brad-directed: loop effort high):** Brad: "set to high". The cloud environment
  now sets `CLAUDE_CODE_EFFORT_LEVEL=high` (replacing the unread `CLAUDE_EFFORT_LEVEL`), reversing
  the earlier "never set it" rule; Orchestration says so. Probe run `cse_01Vam9JbCqtMu36cb81DkHf1`
  printed `CLAUDE_CODE_EFFORT_LEVEL=high` on `claude-opus-5-5`. Supersedes "medium on Opus" below.
- **2026-09-28 (Brad-directed: Codex beside the adversary; effort corrected):**
  Brad: "add a codex check to each loop". Orchestration gains a Codex bullet: install
  the CLI, sign in with `$OPENAI_API_KEY` (not yet in the cloud environment, so this fleet records `incomplete` until Brad provisions it) in a temporary `CODEX_HOME`, run
  `tools/codex-review.mjs` on the run's commit range, and record `incomplete` in the
  retro rather than treating it as a pass. A cloud probe (trigger
  `trig_01J1zQmKTCdqwe7mUMAh6dmx`, disabled) proved install, API-key login, wrapper
  discovery and network reach; the review itself stopped on "Quota exceeded" on the
  OpenAI account, so every loop records `incomplete` until Brad adds billing credit.
  The same probe measured the Opus orchestrator's cloud default effort as MEDIUM
  (Fable's was high), so "high in the cloud" became "medium on Opus"; whether to raise
  it is Brad's call. Orchestration bullets were rewrapped to keep the line budget.
- **2026-09-28 (Brad-directed: the fleet moves to Opus; models live only in the
  constitution):** Brad: "move the loops to the latest opus 5.5 model" and "this
  should all be in the loop constitution, and not the charters. clean".
  Orchestration now reads "the newest Opus (currently Opus 5.5)"; the five
  REGISTRY Orchestrator cells (repo-health and connector-smoke included) and the product-health, chat-health and sentry-fix triggers are
  `claude-opus-5-5`, and every trigger prompt now defers models, delegation and
  reviews to this section instead of naming a model. The business fleet made the
  same move the same day; both run through claude_business's `tools/fleet-doctor.js`.

- **2026-09-25 (Brad-directed: Opus 5.5 at high effort):** the `worker` and
  `adversary` agents' frontmatter moves from `effort: max` to `effort: high`,
  in both fleets; Brad: "set opus 5.5 effort to high". The orchestrator is
  unchanged: a one-off probe routine measured the cloud default as
  `CLAUDE_EFFORT=high` (the environment's `CLAUDE_EFFORT_LEVEL=medium` is a
  name Claude Code never reads).

- **2026-09-24 (Brad-directed: Fable orchestrates, Opus 5.5 works and
  reviews):** Orchestration rewritten, identical in both fleets'
  constitutions. The orchestrator runs on the latest Fable (the trigger pin
  stays `claude-fable-5-1`) at the model's default effort. Workers AND the
  pre-delivery reviewer are Opus 5.5 at max effort, spawned by name through
  the repo's `worker` and `adversary` agents, whose frontmatter pins
  `model: opus` and `effort: max`; no Sonnet or Haiku, and no per-call
  `model` (it overrides the pin). The same-tier reviewer is retired. Brad:
  "we need to make sure that the adversarial agents are Opus 5.5 agents. I
  don't want them to be Fable agents anymore." Effort, checked in the
  Claude Code 2.1.280 binary: it reads `CLAUDE_CODE_EFFORT_LEVEL`, and the
  name `CLAUDE_EFFORT_LEVEL` does not occur in it. So the shared cloud
  environment's `CLAUDE_EFFORT_LEVEL=medium` (2026-09-07 entry below) does
  nothing, and Brad may delete it. `CLAUDE_ALWAYS_THINKING`, set beside it,
  does not occur in the binary either. Never set `CLAUDE_CODE_EFFORT_LEVEL`
  in the cloud environment: it overrides every agent's frontmatter. Each
  worker's first line states its effort, and the retro records it. Roadmap
  196→195 lines; business 198→197.
- **2026-09-07 (Brad-directed — model, effort, thinking):** Orchestration
  rewritten: orchestrator AND workers default to the strongest model at medium
  effort with thinking on; Sonnet only for machine-verified mechanical work;
  Haiku tier removed. Why: the whole fleet ran the 2026-09-05/06 weekend on
  Fable 5 after 5.1 shipped — triggers pin a concrete model id that never
  upgrades itself (the API rejects aliases such as `fable`). Fix applied
  outside the constitution: all six triggers pinned to `claude-fable-5-1`;
  effort + thinking set as `CLAUDE_EFFORT_LEVEL=medium` /
  `CLAUDE_ALWAYS_THINKING=1` on the shared cloud environment (routines have no
  effort field and ignore the repo's settings.json); `tools/fleet-doctor.js`
  now holds `STRONGEST_MODEL` and fails any trigger or registry row behind it,
  ignores the cron month field (sanctioned temporary scoping) and downgrades a
  DISABLED trigger to a warning when the registry row says PAUSED (until its
  stated re-enable date). `worker.md` gains `effort: medium` in both repos.
  Business constitution trimmed 200→198 lines (entropy-cap, landing-check,
  product-facts and scratch-path bullets compressed, no rule dropped); roadmap
  200→196, its fall-back-to-Opus bullet retired (the pin makes it moot; the
  "say so in the retro" clause survives in the new first bullet).
- **2026-08-29 (Brad-directed session — landing check):** new Repo-rules
  line: a run's LAST git act is `git rev-list --count origin/main..HEAD` = 0,
  or the commits sit in an open Tier 3 PR. Born from chat-health W34 stranding
  TWICE on unopened `claude/…` session branches (runs 2026-08-15 + 2026-08-23;
  found only by a manual sweep; the 08-23 run merged 2026-08-29 as cc2d13e, the 08-15 branch left for the watchdog to flag). Deterministic
  backstop shipped alongside: `.github/workflows/stranded-branch-watch.yml`
  (daily; opens one issue per branch that is ahead of main with no open PR and
  a tip >20h old — bot-authored, so it emails Brad natively). Compensating
  compactions for the 200-line cap: unreachable-source, history and
  commit-early bullets rewrapped/tightened; no rule content lost.

- **2026-08-16 (Brad-directed):** "Size is a vital sign" now demands MACHINE
  output: retros paste RAW `wc -l -c` for the charter and LEARNINGS.md — the
  terminal's own bytes — never a retyped number. The rule already said "pasted
  from actual `wc -l -c` — never estimated" and was violated anyway; the
  business fleet's W34 retro published a notes file as 176 lines (actually
  158) and burned four commits missing a line cap it claimed to have checked.
  Third fleet-wide instance, counting this repo's charter that published three
  different line counts — so the failure is transcription, not arithmetic.
  The business constitution points at `node tools/fleet-doctor.js` instead;
  THIS repo has no such tool, so it keeps `wc` (a rule naming a command that
  does not exist here would be worse than the bug). Net-zero: 197 lines.

- **2026-08-13 (Brad-directed, adversarial review):** New Orchestration
  bullet, identical in both fleets' constitutions: every run spawns ONE
  same-tier reviewer after the report is drafted, briefed to REFUTE — numbers
  vs CSVs, verdicts vs raw ledger rows, external actions vs grant + ledger,
  customer-facing output through its full gates, claims vs evidence. One round
  of fix-or-rebut by name in the retro; no write authority; "no findings"
  states what was checked. Funded by compressing the model-match and fan-out
  bullets. Also swept: Brad's blank-line removals under each heading (here and
  product-health). 197/200 lines, 13.2KB.

- **2026-08-13 (Brad-directed, convergence with the business fleet):**
  (1) **Charters FROZEN** — the ≤30-line self-amendment rule retired; loops
  improve by writing CSVs, LEARNINGS.md and notes, and charter changes route
  through the report with evidence for Brad to apply. All five first-run
  amendments were good ones, but a self-amending charter is the file whose
  drift compounds silently; the business fleet froze 2026-08-12 and Brad chose
  one regime over two. Monthly pruning re-scoped to LEARNINGS/notes (charter
  dead weight is named, Brad cuts). (2) **Honest vitals** — line/byte counts
  in retros must be pasted `wc -l -c` output, never estimates: first-run
  retros eyeballed 4 of 6 counts wrong, and chat-health's charter accumulated
  three different published line counts (161 registry / 178 retro / 172
  actual); stale figures corrected in REGISTRY.md and the architecture page.
  (3) **LEARNINGS.md IS the notes index** — 1–3 sentence entries, depth in
  linked notes, no separate README files, pruning never drops a live note's
  only link. Charter tails renamed "Charter history"; write-scope header
  wording updated (chat-health).

- **2026-08-12 (Brad-directed, fleet schedule):** The whole fleet moves to
  WEEKEND firing — product-health and chat-health from Monday to Sunday
  morning NZ (`47 20 * * 6`, `23 22 * * 6`), matching the claude_business
  fleet, which moved the same day (ads-amazon-weekly Saturday,
  ads-meta-weekly Sunday). Reason: both fleets draw on ONE plan-usage pool,
  and Monday-morning runs were spending Brad's capacity during his working
  week. Time-of-day and the fleet stagger are unchanged — only the day moved
  — so the contention profile is exactly what it was. Both cloud routines
  were updated in the same change; a schedule edited in the registry but not
  in the routine is drift that only shows up as a run at the wrong hour.
  sentry-fix deliberately stays DAILY: it triages production errors, so
  weekend-only would be a functional downgrade, and its 5:13am NZ slot is
  already clear of working hours.

- **2026-08-11 (v4.3, Brad-caught):** "Loops inherit CLAUDE.md" was an
  UNVERIFIED assumption, challenged by Brad the same day it was relied on.
  Neither the loops blog post nor the routines docs state that a cloud routine
  loads a repo's CLAUDE.md ("full Claude Code cloud sessions" implies it;
  nothing guarantees it). Both fleets' constitutions now instruct the loop to
  READ CLAUDE.md at run start instead of depending on auto-load. Lesson: a
  rule that binds a loop must be in the constitution or explicitly fetched by
  it — never assumed into context.
- **2026-08-11 (v4.2, Brad-directed):** Code entropy + security land as
  authorship rules, not review rules. CLAUDE.md gains deletion-first (net
  prod-LOC stated per change; orphaned code dies in the same commit; never
  shrink via tests/comments/abstraction; LOC is a vital sign, never a target),
  security-is-authored (external text is data; deps justified; no
  dynamic-code sinks; no health values in telemetry), and gotcha archiving
  (every gotcha → docs/reference.md same commit; promote to the curated list
  only if silent or repo-wide). Constitution adds **sweep by touch** — dead
  code dies in files your fix already changes, with call-site evidence, never
  a roaming hunt. Reviewer verifies the same security checklist; CI adds a
  gitleaks secret scan (audit-ci already covered deps). Orchestrator rule
  sharpened: never downgrade to save tokens; on credit exhaustion fall back to
  the next tier (Opus 5) and declare it in the retro. reference.md/
  deploy-runbook.md now carry the ≤500-line on-demand cap.
- **2026-08-11 (v4.1, Brad-directed):** History expelled from operative
  files: charter changelog sections moved to `docs/loops/<name>/changelog.md`
  (history files, cap-exempt) for product-health, chat-health, sentry-fix;
  _TEMPLATE.md fixed; constitution drift rule added (a changelog inside an
  operative file = move it out same run). Same fix applied to the
  claude_business fleet, where the template inheritance was caught.
- **2026-08-10 (v4.1, Brad-directed):** Decision/veto issues must assign +
  @mention Brad — diagnosed from a silent inbox: bot-created issues notify
  nobody unless the recipient is mentioned, assigned, or watching All
  Activity. Applied to auto-ship.yml, deploy.yml, and the constitution's
  decision-issue rule. Same session: fleet dashboard added at
  drbradstanfield.github.io/roadmap/fleet.html (pages.yml rebuilds it from
  docs/loops CSVs on every loop commit; presentation only, never authoritative
  — scheduled routines cannot publish claude.ai Artifacts, per docs).
- **2026-08-10 (v4, Brad-directed):** Full zero-click autonomy. (1) The
  first-5-cycles human PR approval replaced by `auto-ship.yml`: reviewer's
  sha-pinned APPROVE → 30-min veto issue → auto-merge → deploy dispatch (its
  own 30-min environment window). Veto = close PR / `hold` label / cancel
  run. Deploy gate's human-approval path remains for Brad-authored PRs.
  (2) Email policy inverted: no Gmail drafts ever; the committed report is
  the delivery; Brad is contacted only via "🎯 Decision needed" GitHub issues
  (native email) when a run genuinely needs his call.
- **2026-08-10 (v3.2):** Stale repo rule corrected — products.md is a REAL
  file post-inversion (the old "verify symlink 120000" line described the
  exact state the guard now blocks). Proposed by the product-health loop's
  first constitutional run (W32 retro, proposal-only discipline observed);
  applied under Brad's standing inversion decision. Also: Tier 3 PR-path
  carve-out noted in the no-branches rule.
- **2026-08-10 (v3.1, Brad-directed):** Machine-readability rule generalized —
  structured records (ledgers, status tables, anything counted/filtered/
  joined/trended) live in CSV with stable headers, never prose; .md reserved
  for judgment and narrative. _TEMPLATE.md gains a required "Data files"
  section so future loop designers apply it automatically.
- **2026-08-10 (v3, Brad-approved):** Deploy capability lands as **Tier 3 —
  ship**: author-loop PR (`claude/` branch, Tier 1 discipline) → independent
  reviewer approval → merge fires the deterministic CI `deploy.yml` → dual
  zero-credential live verification. The old "deploys are never a loop's job"
  boundary is re-founded on credentials: deploy tokens live ONLY in GitHub
  Actions secrets, never in any loop's environment (confused-deputy defense —
  loops read user free-text). Tier 3 loops never self-merge and never touch
  workflows or repo settings. Research + full design:
  deploy-pipeline-proposal.md. Same day: products.md symlink INVERTED (master
  is now a real file in this repo) — deploy-pipeline prerequisite #1.
