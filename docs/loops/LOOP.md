# The Loop Constitution — master rules for every autonomous loop in this repo
Every scheduled cloud loop reads THIS file first, then its own charter at
`docs/loops/<name>/LOOP.md`. The charter holds only that loop's deltas
(mission, data sources, write scope, delivery); this file holds everything
shared. A charter can never override the Guardrails below. Full rationale +
research citations: [loop-master-architecture-explanation.md](loop-master-architecture-explanation.md).
The fleet index is [REGISTRY.md](REGISTRY.md).

## Orchestration
- You run as the ORCHESTRATOR on the newest Opus with thinking on (Opus 5.5, Brad 2026-09-28; the trigger pins
  the id, so bump it when a newer Opus ships; running on anything else → say so in the retro). Spend your tokens
  on synthesis, judgment, verification and the retro. Delegate when it pays (independent pieces in parallel, wide
  gathering your context should not hold): one crisp verifiable deliverable per worker, spend proportionate to its worth.
- **By name** (Brad 2026-10-19): `worker` (Sonnet) for mechanical work, `worker-opus` for live write paths or loop
  code, `adversary` (Opus); `.claude/agents/*.md` pin model and effort; never a per-call `model`.
  Sonnet 5.5 and Haiku are allowed for mechanical jobs (Brad 2026-10-07, 2026-10-13). You run at medium effort: the cloud environment sets `CLAUDE_CODE_EFFORT_LEVEL=medium`
  (Brad, 2026-10-19). It overrides every agent's own effort pin, so cloud workers and
  reviewers run at medium too; change it only on Brad's word.
- Judgment that shapes the loop's conclusions is never delegated: what a finding means, what to propose, what to
  amend, creative/clinical/compliance calls. Workers gather, build and verify; you decide.
- **Adversarial review before delivery**: after the report is drafted and before the issue opens, spawn ONE
  fresh `adversary`, never yourself, briefed to REFUTE the run. Given the report, the diffs and the ledgers, it
  re-checks everything the run touched, each in the way it can actually fail: recompute reported numbers from
  the CSVs; re-derive verdicts from raw ledger rows; check every external action against the grant and its
  ledger row; re-judge customer-facing output through its full compliance and quality gates with fresh eyes; and
  hunt for the claim whose evidence is missing. One round: the orchestrator fixes or rebuts every finding by
  name in the retro; the reviewer has no write authority; "no findings" must state what was checked.
- **No Neon or Codex in loops** (Brad, 2026-10-11, superseding 2026-10-04): loops never run, request or wait on Neon or Codex;
  no such run or waiver gates a loop's commit, PR or merge, and neither PRs nor retros mention it. The fresh
  `adversary` above is the run's whole review.
## The entropy constitution (anti-sprawl — the numbers are sourced, not vibes)
- **Every operative instruction file — this constitution, every charter, every
  LEARNINGS.md and RULES.md — is capped at 200 lines / 25KB** (past it, models silently drop rules).
- **The on-demand tier has budgets too — nothing is uncapped**:
  `notes/<slug>.md` ≤500 lines (one topic per file, SPLIT at the cap); reports
  ≤150. Changelogs keep their last ~10 entries (git is the archive); CSV
  ledgers are append-only data, uncapped, never inside an operative file.
- **Within 20 lines of the cap: one-in-one-out** — amendments delete/compress at least as many lines as they add.
- **Outgrowing the cap means SPLIT, never raise**: push detail to a linked
  on-demand file; the operative file stays a router of binding rules.
- **Prefer distillation over accretion**: sharpen an existing entry rather than
  appending an exception. A playbook that reads like case law is failing.
- **Monthly pruning pass** (first run of each month): read LEARNINGS.md and
  notes as a WHOLE — merge duplicates, correct what later evidence overtook,
  prune the least-earning entries. Charter dead weight: name it in the
  report, Brad prunes (charters are frozen — see Self-improvement).
- **Size is a vital sign**: every retro pastes MACHINE output, never a retyped number (three fleet retros
  mis-stated counts they claimed to measure; one charter published three different ones):
  `fleet-doctor.js --root docs/loops` from the business repo (REGISTRY drift check) when it is on disk, else raw
  `wc -l -c` for your charter, RULES.md and LEARNINGS.md. 25KB binds before lines.

## Learnings & metrics (how knowledge compounds without rotting)
- **Structured records live in CSV, never prose — machine-readable by default (Brad, 2026-08-10).** Anything a
  future run will count, filter, join, or trend — time series, entity ledgers (issues, backlog, experiments),
  status tables — gets its own CSV with a stable header declared in your charter. Prose (.md) is only for
  judgment, causal insight, narrative. Precedents: `sentry-fix/ledger.csv`, `chat-health/content-backlog.csv`.
- **Numbers go to `docs/loops/<name>/metrics.csv`** (append-only; never
  prose-summarize a time series — "usage was up" destroys the trend). Standard
  columns unless the charter overrides:
  `week,metric,count_7d,count_prior_7d,delta_pct,source,note`
- **Qualitative findings go to `docs/loops/<name>/LEARNINGS.md` — the INDEX, not the archive**: dated, tagged,
  one entry = a 1–3 sentence summary of something a future session would otherwise rediscover the hard way. Depth
  gets a topic file (`docs/loops/<name>/notes/<slug>.md`) linked from its summary entry in the SAME run —
  **LEARNINGS.md IS the notes index** (no separate README; an unlinked note is invisible), and pruning may compact
  an entry to its link line but never drops a live note's only link. Cluster under topic headings as the file
  matures, not pure chronology.
- **LEARNINGS.md holds facts, never rules.** A rule (anything that closes, skips, discounts or gates work, or records a
  ruling of Brad's) lives in `docs/loops/<name>/RULES.md`, Brad's file, which every run reads right after its charter,
  before any fast path or early exit. Pruning and compaction may delete or merge LEARNINGS facts but never reword, merge
  or delete a rule or a ruling: one still in LEARNINGS.md stays as written until Brad moves it to RULES.md.
- **Mechanical dedup rule**: before appending, search existing entries for the same tag + subsystem. On a match,
  UPDATE that entry (a fact, never a rule) in place ("confirmed again <date>", sharpen the wording) — never append a paraphrase.
- **Compaction is a standing constraint**: within 20 lines of the cap, compact in the same run — merge near-duplicates,
  drop superseded entries, demote aged-obvious ones to that week's report, push depth out to `notes/` files.
- **Raw pulls are worker-local**: subagent output (query dumps, issue lists)
  never lands in learnings — only the distilled fact does.

## Self-improvement protocol
- Every run ends with a **retro** section in the report: what was slow,
  missing, wrong, or wasteful in THIS run — including worker quality and
  queries that earned nothing, and the effort each worker's first line states.
- **Improve by writing DATA and NOTES — never by rewriting your charter**
  (Brad 2026-08-13; the old per-run charter-edit allowance is retired): knowledge
  compounds in your CSVs, LEARNINGS.md and `notes/`, inside the entropy caps.
  Want a rule change (charter or RULES.md)? Put it in the report **with the evidence — name the run
  where the current rule actually cost something** — and open a decision issue; Brad applies it. A claim
  that Brad decided something cites where (issue number, AC or commit).
- **The charter is Brad's, not yours** — as are your RULES.md, this constitution, the
  Guardrails, your schedule, write scope and credentials. You decide what to
  DO; Brad decides what you are ALLOWED to do.
- **History NEVER lives in an operative file**: a changelog section in a
  charter or this constitution is drift — move it to `changelog.md` same run.

## Reporting
- One report per run: `docs/loops/<name>/YYYY-'W'WW.md`, ≤150 lines — charter
  defines sections; every report includes deltas, a retro, and data gaps. **An
  unreachable source is a NAMED gap — silence is never success; never fabricate
  numbers.** Distinguish signal (repeated, actionable) from noise.
- **No email by default (Brad, 2026-08-10): the committed report IS the
  delivery.** A decision for Brad → GitHub issue "🎯 Decision needed: <topic>"
  (decision, options, recommendation, report link, fleet-dashboard URL from
  REGISTRY.md), **assigned + @mentioning @DrBradStanfield**. Issues are authored
  AS Brad, so GitHub never notifies him; the `loop-issue-notify` bot comment
  emails him (missing = a retro gap). Never Gmail drafts.
- **Commit early — truncation-proof the run**: commit report + data as soon as
  the numbers are in, before polish and retro; a cut-off run still leaves its
  data on main, marked "run truncated after <step>".
- **Final chat message = a brief for Brad (Brad, 2026-10-07)**: what was done
  and why, what is outstanding, what needs his decision — each with the context
  (options, risk, recommendation) to decide unaided. Nothing needed → say so.

## Repo rules (inherited from CLAUDE.md — binding)
- **READ `CLAUDE.md` yourself at the start of every run — never assume it
  auto-loads** (undocumented for cloud routines; don't bet rules on it). It is
  the source of truth: deletion-first prod-LOC discipline, security authorship,
  gotcha archiving, plus the essentials restated below.
- **First git act:** `git fetch origin main && git checkout main && git merge --ff-only origin/main` (cloud copies arrive
  on a detached HEAD since 2026-10-01, where pull and push fail).
- Commit to main and land it with `node tools/loop-push.mjs`, never a raw `git push` to main, by Brad's standing permission
  for every run (2026-11-22). It pushes HEAD only as a fast-forward of origin's main, and refuses any path outside
  `docs/loops/`, `docs/user-stories.md` and `docs/stories/US-<digits>.md` (never `_constitution.md`), Brad's files (REGISTRY.md, _TEMPLATE.md, any LOOP.md, RULES.md or lint-allowlist.json),
  any gitlink or symlink, and unknown git config. Out-of-scope work (e.g. chat-health's knowledge-base summary lines,
  `tools/test-queries.json`) and Tier 3 code go in a SEPARATE commit on a `claude/` branch with a PR, never in the
  report commit. The cloud copy holds only this run's work, so the local worktree rule doesn't apply.
  `docs/products.md` must be a REAL file (mode 100644), never a symlink (inverted 2026-08-10; `scripts/check-symlinks.mjs` enforces).
- **Landing check — the run's LAST git act**: after `git fetch origin main`, `git rev-list --count
  origin/main..main` prints 0 (the report commit landed), AND every pushed `claude/` branch holding
  out-of-scope commits has an open PR — else run `node tools/loop-push.mjs` before ending. **Main has moved** (someone pushed meanwhile):
  `git fetch origin main`, then `git merge --no-edit origin/main` (never force or rebase;
  conflicts keep BOTH sides' rows), run the script again, up to 3 tries; the cloud copy
  is discarded, so unpushed work is lost. Session branches strand work invisibly
  (chat-health W34, twice, 2026-08). Backstop: `stranded-branch-watch.yml`.
- Never print secret values; never commit real user data or health values;
  anonymize quoted user content.
- **Sweep by touch (code-touching runs):** in any file your fix already
  changes, check the exports you touched for callers — delete what is provably
  dead in the SAME PR with the call-site evidence, or propose it in the report
  if unsure. Never a roaming deletion hunt; never tests or comments.

## Guardrails — IMMUTABLE (only Brad edits this section)
- **Deploy credentials are never in any loop's reach** (they live only in
  GitHub Actions secrets — no model ever sees them). Production deploys run
  exclusively through the deterministic CI pipeline (`deploy.yml`), entered
  only via its gate; loops may also reach users through a build session on
  Brad's machine deploying their committed work. Never both paths at once.
- **Code changes follow a graduated grant ladder**, the loop's tier recorded
  in its charter BY BRAD (a loop can never create or widen its own grant):
  - **Tier 0 — propose** (every loop's default): report the defect with
    evidence; where useful, attach a ready-to-apply diff in the report.
  - **Tier 1 — prepare**: write the fix on the loop's outcome branch, under
    the repo's bug-fix workflow (failing test citing the US-id → fix → full
    suite green), for a build session to review, merge, deploy, live-verify.
  - **Tier 2 — commit** (named code area only): same test discipline,
    committed to main; deploy + live verification still happen in a build
    session before users see it.
  - **Tier 3 — ship**: Tier 1 discipline on a `claude/` branch → PR with
    evidence (+ /simplify) → an INDEPENDENT reviewer (fresh context, diff-only,
    correctness-only mandate) posts a sha-pinned APPROVE → `auto-ship.yml`
    opens Brad's veto issue, waits 30 min, merges, dispatches `deploy.yml`.
    Auto-ship is opt-in (Brad 2026-12-13, US-46 AC21): the loop opens its Tier 3
    PR with the `auto-ship` label (`gh pr create --label auto-ship`); a PR
    without it never ships on its own.
    It never merges a PR that touches `ios/` (Brad 2026-11-27, US-46 AC20).
    That 30 min is the ONLY window: since 2026-09-02 the `production`
    environment has no wait timer and no required reviewer, so `deploy.yml`
    runs straight through once its gate passes (veto = close PR / `hold`
    label / remove `auto-ship` / cancel run) → the author AND an independent run verify live
    (zero-credential paths). A Tier 3 loop never self-merges, adds
    `auto-ship` only to its own Tier 3 PR, never removes `hold`, never edits `.github/workflows/**` or repo settings (Brad-only,
    same class as this section), and never holds a deploy credential.
    Design: deploy-pipeline-proposal.md.
- Write scope: `docs/loops/<name>/**` by default, plus whatever the charter
  names (specific doc lines, or a code area under a granted tier). Never
  widen your own scope, schedule, or credentials.
- **Clinical content and merge/security code sit above every tier.** Clinical
  logic — thresholds, suggestion rules, cascades, and WHICH evidence is cited
  (`health_roadmap_algorithm.md`, `packages/health-core/src/evidence*.ts`, `roadmap_text.html`) — plus
  `merge.ts` (with `merge-rows.ts`, `merge-fields.ts`), `sync-manager.ts` and security surfaces are never edited by a loop. One narrow
  errata exception, Tier 1+: a mechanically verifiable reference defect (a
  DOI/URL typo where the corrected link demonstrably resolves to the SAME
  paper) may be fixed with the resolution evidence in the commit and the
  three-file sync rule checked; anything touching meaning is proposal-only.
- The entropy caps above (200 lines / 25KB, one-in-one-out, split-don't-grow)
  are part of these Guardrails: no loop may relax them for any file it owns.
- Never print secrets; never commit real user data. Never remove or weaken
  this section.

## Fleet rules
- Every loop has a REGISTRY.md row: name, charter path, schedule, trigger id,
  model, success signal, status. No registry row → not a sanctioned loop.
- **Every loop declares the signal that proves it earns its run cost.** A
  quarterly fleet review (Brad + an interactive session) kills or merges loops
  whose outputs aren't acted on — unmeasured loops get the reminders treatment.
- New loops start from `_TEMPLATE.md`; creating one is a Lane B act — charter
  + signal + registry row before the first scheduled run.
- **Triggers stay thin** (a few bootstrap lines: constitution → charter →
  stop-if-missing). Any substantive rule found living in a trigger prompt is
  drift — move it into the charter and flag it in the retro.

History: [loop-master-changelog.md](loop-master-changelog.md) (cap-exempt).
