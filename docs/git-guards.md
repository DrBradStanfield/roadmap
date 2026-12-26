# Git guards and test warnings

## What enforces it

| Check | Where | What it does |
|---|---|---|
| Main-checkout edit block | `.claude/hooks/worktree-guard.cjs` (PreToolUse Edit/Write/NotebookEdit) | Denies edits to the main checkout's tracked or new files whatever the session's cwd (symlink- and case-proof; the hook finds the main checkout from its own place); untracked gitignored outputs are allowed, never under `.claude/`; Bash writes are not covered |
| Package clones | same script (PreToolUse Bash, SessionStart) | In a worktree under `.claude/worktrees/`, links each `node_modules` folder to the worktree's own clone outside the repo; replaces an old link into the main checkout (the link only); SessionStart deletes clones whose worktree is gone. `node .claude/hooks/worktree-guard.cjs --pkg-cache-dir <worktree>` prints a worktree's clone folder |
| Turn-end landing check | same script (Stop) | Blocks once while the worktree has uncommitted, unpushed, or un-PR'd work; fails open if `gh` is missing |
| Session-start audit | same script (SessionStart) | Lists local worktrees with unlanded work and uncommitted files in the main checkout, then merged worktrees not yet removed, each with its `worktree-done` line, or marked in use (no line) when changed in the last day |
| Push guard | `.claude/hooks/git-push-guard.cjs` | No force pushes or deletes, except `git push origin --delete claude/<name>` once that branch's tip on origin is already in `origin/main` (checked live, fails closed), and any other delete is Brad's; a `claude/` branch never pushes to `main` (that is the PR's job); a push to `main` is refused while `origin/main` is ahead; `gh pr merge` only as `--merge --match-head-commit <sha>` |
| GitHub ruleset on `main` | Settings → Rules → Rulesets, "main: no force-push, no deletion" (id 26809362) | GitHub refuses a non-fast-forward push to the default branch and deleting it, from anyone, with no bypass. Ordinary pushes and merges are unaffected (`engine-release.yml` pushes to `main` fast-forward). To rewrite `main` on purpose, Brad turns the ruleset off, pushes, and turns it back on |
| Merge permissions | `.claude/settings.json` `permissions` | Allows the one merge form, denies `--admin`/`--squash`/`--rebase`/`--auto` (without the allow rule, auto mode blocks every merge) |
| Stranded-branch watch | `.github/workflows/stranded-branch-watch.yml` | One refreshed issue listing the branches with unmerged commits, no PR, idle 20h+, daily (US-46 AC24) |
| Stale-PR watch | `.github/workflows/stale-pr-watch.yml` | One refreshed issue listing open PRs idle 48h+ (drafts 7 days+), daily. These two watches are the only exception to Brad's Claude-app-only notification rule |
| Test worker cap | both `vitest.config.ts` (`scripts/test-workers.mjs`) | Every local vitest run, targeted ones too, takes max(2, cpus/4) workers unless a `--maxWorkers` flag says otherwise; CI unchanged (US-71 AC5) |
| Simulator guard | `.claude/hooks/simulator-guard.cjs` (PreToolUse Bash) | Refuses `xcodebuild test` without `-parallel-testing-enabled NO`, a simulator boot, create or clone while 2 are booted (fails open if that check errors), and any other simulator use outside `ios/scripts/sim-run.sh`, which lends two shared devices, one run each (`ALLOW_EXTRA_SIMULATOR=other-device` lifts the last two, for a demo device only); best effort (US-71 AC6, AC7) |
| Broad-test guard | `.claude/hooks/broad-test-guard.cjs` (PreToolUse Bash) | Refuses `npm test`, `npm run test:all` and the other whole-suite scripts, `vitest related`, and vitest with no file argument; run only the test files you touched, CI runs the rest. `ALLOW_BROAD_TESTS=<reason>` lets one through; off in CI and outside macOS (cloud sessions); best effort, the simulator guard's parser (US-71 AC10) |
| File-size ratchet | `scripts/file-size-ratchet.test.ts`, `scripts/file-size-baseline.json` | A production file over 500 lines never grows; a new one starts at 500 or under; only growth fails, so a file that shrinks passes with its entry unchanged, and `node scripts/file-size-baseline.mjs --write` tightens the baseline by hand; raising a number by hand is caught only by review (US-64 AC23) |
| Live-write gate | `tools/write-gate.mjs` | Live writes only from the main checkout or a session worktree, at exactly `origin/main` with no tracked change |
| Deploy | `deploy.yml` (CI, the commit on `main` it was dispatched on); `tools/release-checkout.sh` (manual, docs/deploy-runbook.md step 0) | Only merged code ships |

Tests: `tests/worktree-guard.test.ts`, `tests/git-push-guard.test.ts` (runs `.claude/hooks/git-push-guard.test.sh`),
`tests/write-gate.test.ts`, `tests/release-checkout.test.ts` and `tests/stale-prs.test.ts`, all in `test:all`.

## Test time and flake watch

Two CI outputs warn before a slow or flaky test turns main red (US-64 AC36). Neither fails a job.

- **Test time.** Each `unit` shard's "Test time budget" step prints its ten slowest files, with seconds and
  test count; the run's summary page shows every shard's table. A file's time is vitest's module duration: its
  tests and hooks, not import or collect time. A yellow warning names a file over 40 s, or a test past half its
  own timeout ("took 45.6 s of its 60.0 s timeout (76%)"). The second kind is the one to act on: speed the test
  up, or give it a stated timeout, before a loaded runner pushes it over. GitHub shows at most 10 warning
  annotations per step; the job summary lists them all. Change `FILE_BUDGET_MS` in `tools/test-time-budget.mjs` once a few weeks of tables show where the
  line belongs.
- **Flake watch.** When someone reruns a red run on main and it goes green, a `flake-watch` job runs at the end.
  Its summary lists each job that failed on an earlier attempt (not the `test` gate, which only follows them),
  the attempt, and the failed test files; each also shows as a warning on the run. In CI the files come only
  from the failed attempt's annotations: the workflow's read-only token can read those, but not the job log. A
  job with no file says "a job failed then passed, no test file found"; open its log by hand. The job may fail
  without failing the run (`continue-on-error`), and every request gives up after 20 s. To check any run by hand, with your `gh` token (which can
  also read the log): `node tools/flake-watch.mjs <run id> --repo DrBradStanfield/roadmap`.
