# Git workflow: one worktree, one branch, one PR per session

Binding rule: CLAUDE.md § Development Rules. Story: US-64.

**This rule is the roadmap repo's only.** The other repo is claude_business. The two repos' git rules now differ on purpose: never copy a git rule or hook change from one repo to the other.

Follow the linked procedures whenever they apply. [History and reasons](git-workflow-history.md).

## A session's life

1. **Start** (before the first edit). From the main checkout:
   `sh tools/worktree-new.sh <short-topic-name>` prints the path, then call **EnterWorktree** with `path` set
   to it. The branch is `claude/<name>`, cut from the latest `origin/main`, and tracks nothing, so a bare push
   can never land on `main`. The worktree is locked, so bulk cleanup never removes a live session's.
   (Don't use EnterWorktree with `name`: that makes `worktree-<name>` branches, and this repo uses `claude/`.)
   Resuming a thread: EnterWorktree `path` into its existing worktree.
2. **Work**: edit only inside the worktree. `worktree-new.sh` provides package clones. In that worktree, `npm ci` touches only the clone. Other gitignored inputs (`.env`,
   `health-roadmap.json`, exports) are not in a worktree: read them from the main checkout by absolute path, and
   write new outputs in the worktree (cleanup copies them back). Bash writes (`sed -i`, `>`, `cp`) into the main
   checkout are not blocked by the hook: don't.
3. **Every turn ends landed**: commit your own changes, `git push -u origin claude/<name>`, and have a PR
   open (`gh pr create`; `--draft` while Brad is still deciding). The Stop hook blocks the turn's end, once,
   until this is true. While a background subagent of your session is still running (Claude Code's
   `background_tasks`), uncommitted files are skipped: they are its half-written work, never yours to commit; the
   next turn's end checks again (US-64 AC25). Unpushed
   commits and a missing PR still block. **Auto-ship is opt-in** (US-46 AC21): it merges a `claude/`
   PR 30 minutes after a Claude Review approval and a green `test` only while the PR carries the `auto-ship` label
   and not `hold`, read again after the window, after each branch update and just before the merge. A PR without
   `auto-ship` never ships on its own. Only a Tier 3 loop's PR, or a PR Brad wants shipped that way,
   gets `auto-ship`; removing it, or adding `hold`, before the merge is a veto. Put the label on before the Claude
   Review run ends (`gh pr create --label auto-ship`): auto-ship starts only when that run finishes, so a label added
   later does nothing until the next push starts a new review. **Add the `hold` label**
   (`gh pr edit <n> --add-label hold`) to any PR that waits on Brad, on more fixes or a review, or whose merge order
   you are managing (shared files, a deploy in flight): it vetoes auto-ship even beside `auto-ship`, and it skips
   the automatic Claude Review. Auto-ship never merges
   a PR that touches any path under `ios/`, in any case (US-46 AC20): that PR is merged by hand
   through the session merge gate, and the simulator run comes at the checkpoint; the auto-ship run says so in its log. Remove `hold`, or
   merge with it on, when you merge by hand. A PR that carries `hold` gets no automatic Claude Review (its run ends green
   at once); adding or removing a label never starts or cancels one. It needs none: the
   fresh adversary, plus Neon where the class needs it (§ Reviews below), is its review.
   Prefer PRs under 100 changed files where a change splits cleanly; orphaned code still dies in the same PR (CLAUDE.md).
   Take a new story AC id from `node tools/next-ac.mjs <US-id>` right before the push, after `git fetch` (US-64
   AC40). It sees only PRs already pushed and prints only the next free id, never who holds one.
   An AC defined twice in one story fails CI in `tools/next-ac.test.ts`, and `tools/merge-batch.mjs` stops (exit 2) on one AC number with different text. The later-opened PR renumbers.
4. <a id="step-4"></a>**Merge** it yourself when the work is done and its gates have passed. **The gate per PR**:
   - unit tests written with the change;
   - CI green on the exact head sha. `ios-compile` is required when the PR changes what it builds (any Swift file
     under `ios/`, the Xcode project, the app and test folders, the Info.plist or entitlements; the one rule is
     `tools/ios-compile-paths.sh`, US-64 AC43) and advisory otherwise, to both `tools/merge-gated.sh` and
     `tools/wait-run.sh`. `android-compile` is always advisory (US-64 AC55).
     Even advisory, a red one is a real compile error: fix it before asking for a merge word;
   - one review where the class needs one (§ Reviews below), and clinical citation numbering checked;
   - the owner thread's word on that sha. A conditional word counts ("merge if the prod diff is exactly X and CI
     is green").

   No per-PR simulator run, deploy, engine release or live check: those wait for the checkpoint (§ Checkpoints
   below). Each PR body carries a **Verify at batch end** list: what the checkpoint must check live for this PR,
   or "nothing beyond CI". **The builder's own word is enough**, reported in batches, for byte-pure splits,
   docs-only PRs, and PRs that only add or strengthen tests (net prod LOC 0, no test deleted or weakened, no
   test config or CI change). A new test that fails on main is a finding, never a test to adjust. Deleting a
   test needs a ruling. The project settings allow exactly
   `gh pr merge <n> --merge --match-head-commit <sha>` and deny `--admin`, `--squash`, `--rebase` and `--auto`;
   the push guard refuses any other form: the sha must be 7-40 hex, each option once, no
   `-d`/`--delete-branch` (it deletes with no merged check, so that stays Brad's), and no merge or write to main through `gh api`. You enforce the reviews. Before merging, file a `review-note` issue for every finding
   left open, or a draft private security advisory for a security or privacy one (docs/review-format.md).

   Follow [Merge and CI checks](git-merge-checks.md) for every hand merge with `sh tools/merge-gated.sh <pr> <full sha>`, never a scratch script of your own. Check refusals and owner exceptions there before merging. Stop for a red main (except `fix-main` for the PR fixing main) or an unfinished Deploy.

   `sh tools/wait-run.sh pr <n>` for PR checks, `sh tools/wait-run.sh run <id>` for main's push CI after a merge, and `sh tools/wait-run.sh deploy <run-id>` for Deploy. Never hand-type an `until gh ...` loop.

   While working, run only the test files you touched (`npx vitest run <test files>`, seconds),
   then push. Each push starts CI. Wait for CI with `sh tools/wait-run.sh pr <n>` in the background. Follow [Waiting for CI](git-merge-checks.md#waiting-for-ci) for local test limits, conflicts, timeouts and exit codes.

   GitHub does not re-run CI when main moves, so before merging, `git fetch origin main` and
   compare what main changed since the PR's green run with what the PR changes (`git diff --name-only
   origin/main...HEAD` and `git diff --name-only HEAD...origin/main`). **Merge main in first only if** main
   changed a file the PR changes, a file the PR's changed files import directly, a generated file's output or
   its generator script (`tools/generated-files.json` lists them), or a workflow file, or GitHub says the PR conflicts,
   or, in a batch, main added files covered by the PR's [new repo-wide ratchet or guard](git-contributor-batches.md#build-the-batch). Changes on main to `docs/user-stories.md`, `docs/stories/*.md`,
   `docs/untangle/**`, `docs/gotchas.md`, `docs/gotchas/**` or `scripts/file-size-baseline.json` do not count when the PR merges
   without conflict. To merge main in, run `git merge --no-edit origin/main` on its own.
   If you see [`fatal: stash failed`](gotchas/git-and-ci.md#fatal-stash-failed-in-new-worktree), follow the recovery there.
   After merging main, re-review that part, push and let CI run again. Otherwise merge as is. What that skips (main changed a file the
   PR reaches only further down its imports) is first tested by CI on main, and nothing ships before
   it passes: Pages waits for that run on the exact commit, and Deploy refuses a commit whose run is not green unless an override is stated (US-64 AC51). A red main
   is then the next session's first fix. Once a re-run or a fix turns it green, a Pages run that already
   refused it does not come back on its own: `gh workflow run pages.yml`, or the next Deploy's Pages smoke
   fails on the refused run. Or let auto-ship merge it. Use merge commits, not squash: the cleanup
   script proves the work reached `main` by ancestry. Only Brad's account merges to `main` by hand, his
   sessions included; contributors get no write access. Brad's account merges
   workflow-file PRs.
5. **Deploy** only merged code (and, after a merge that touches `roadmap_text.html`, publish the changed section to
   drstanfield.com/pages/roadmap through the Admin API, backup first, then run `node tools/roadmap-page-drift.mjs`
   until it prints IN SYNC; report it with the deploy): the CI Deploy builds the commit it was dispatched on, main's tip at that moment, so a commit pushed later needs its own Deploy. Run it at the checkpoint (§ Checkpoints below), not
   once per PR (auto-ship still deploys each merge it makes). Wait for main's push CI with `sh tools/wait-run.sh run <id>` (the only UTC run of a merged tree).
   See [CLAUDE.md](../CLAUDE.md#deploy--environment-variables) for standing deploy permission.
   Check that the head sha matches the merge and the outcome is `success`. Then start Deploy with `gh workflow run deploy.yml`, find
   the run id with `gh run list --workflow deploy.yml --limit 1`, then wait with `sh tools/wait-run.sh deploy
   <run-id>` in the background: it prints the conclusion, head sha, each job's result and the live healthz code, then the JSON status line (outcomes `success` 0; `run_failed`, `unhealthy` (healthz not 200), `result_unreadable` 1; `timeout`, `gh_errors` 3; `interrupted` the signal's 128+n). Healthz answers only `{"status":"ok"}`, no sha, so a 200 does not prove the new build is the one answering (lead T36). A manual release follows
   docs/deploy-runbook.md step 0: `bash tools/release-checkout.sh` from the main checkout makes a detached
   checkout of exactly `origin/main` outside the repo (it refuses a folder that exists, or a dirty result).
6. **Finish**: ExitWorktree (`keep`), then from the main checkout `git pull --ff-only` and
   `bash tools/worktree-done.sh <name>`. It refuses unless everything is pushed and merged (or the PR is closed),
   copies the worktree's own gitignored outputs back into the main checkout, logs included (never the package
   links or build and cache output, among them what `ios/scripts/build-engine.mjs` writes: the engine bundle, its
   `health-engine.json` sidecar and `ios/HealthRoadmapTests/Fixtures/`, all gitignored, so an iOS build never keeps
   a worktree; a tracked change always does; `.claude/` files are listed, not copied,
   and go with the worktree; it never overwrites: a differing file keeps the worktree for you to resolve),
   removes the package links (only those paths, never another link), the worktree, its package clones and its
   local branch.
   `bash tools/worktree-done.sh --all` does the same for every unlocked worktree under `.claude/worktrees/` not
   used in the last day, skipping the rest. Every session start lists each merged worktree still on disk with the
   exact `bash tools/worktree-done.sh <name>` line (US-64 AC21): run it when no
   session is still in that worktree.

**One owner per PR.** Whoever opens a PR merges or closes it (with a note on where the work went), or names
it in the final message as still open and why.

## Reviews: one round, by class

Each PR gets one review round, chosen by what it touches:

| Class | Review |
|---|---|
| Clinical, record save/merge/FHIR, security, privacy, agent contract | A fresh `adversary` and Neon together, once; Astra as the further review, and in Neon's place on a change Neon built (US-40 AC22, AC23, AC26) |
| Visible UI | Its class's review, plus a design review from real-WebKit screenshots |
| Tooling | One fresh `adversary` alone, no Neon (US-40 AC23) |
| Byte-pure splits, docs | None; a byte-identity proof instead (docs: the diff itself; comment-only: plus one reader of the deleted lines, docs/review-format.md) |

Hooks, guards and merge or ship tooling (`.claude/hooks/`, `tools/merge-gated.sh`, `tools/merge-batch.mjs`, `.github/workflows/auto-ship.yml`) count as agent contract and get the adversary plus Neon; "tooling" means other local scripts and docs tooling.

Only findings that risk data loss, security, privacy or clinical correctness are fixed before merge. The rest
become leads in the untangle ledger (`docs/untangle/`). Rounds, re-checks and the finding format:
docs/review-format.md. An empty review output is a failed review, never a pass; a pasted diff leaves fixture
files out and names them for reading on disk (docs/gotchas.md). The cap counts per design as well as per PR: two refuted reviews of one design, across PRs
or note revisions, go to `helper`, never a third patch.

**Audit before signing**. Any document that goes out in Brad's name (a statement, a store
reply, a regulator answer) is checked claim by claim against the shipped app by a fresh reader before he is asked
to sign it.

## Checkpoints

Run `sh tools/mac-leftovers.sh` at each checkpoint and before starting a suite when the load average exceeds 20. It only lists them and prints no command: check each line is not in use before stopping it.

Main runs ahead of production between checkpoints. A checkpoint comes about every 25 merges or
every 2 to 3 days, and whenever Apple answers on a build. It is:
1. one fresh `adversary` plus Neon over everything merged since the last checkpoint;
2. one full simulator run on main, with the engine bundle rebuilt (`ios/scripts/sim-run.sh`);
3. one CI Deploy (step 5 above), then engine signing;
4. live checks on desktop and real WebKit, from the PRs' collected "Verify at batch end" lists. A check brief
   quotes the AC's exact threshold, never a paraphrase;
5. a report to Brad. It includes `node tools/untangle-progress.mjs`'s percent done for each ledger.

**One exception runs before merge:** a PR that changes how the iPhone app and the engine exchange values
(argument checking, bridging) gets one simulator run first. CI cannot see JavaScriptCore's type bridging.

**Batch engine releases**. While an engine-path PR is merged but not released, the next small
engine-path PR that is review-ready within about an hour merges first, and one iPhone suite, one Deploy and one
signing cover both. Never merge an engine-path PR while a release waits at signing.

**When an engine release is skipped**. Engine release starts only after a Deploy run that ended
success, so a red Deploy, even one whose deploy went live, releases nothing (its run shows as skipped). Its
verify step also refuses when main's engine inputs moved after the Deploy's commit: `packages/health-core`,
`ios/engine`, `ios/engine-floor.json`, `ios/scripts`, the Xcode project file, `package.json`, `package-lock.json`, `.npmrc` and
`tsconfig*` files (`.github/workflows/engine-release.yml`, "main moved since this Deploy"). In both cases run a
fresh Deploy, so the server and the engine ship from the same main. Read each job's conclusion
(`gh run view <id> --json jobs`) before reporting a release.

**One Deploy per batch, at the checkpoint, never one per fix.** Auto-ship still deploys each merge it makes
itself, so a held checkpoint Deploy does not hold auto-ship's.

## Slow and flaky tests

A test file over its time budget, or a test that failed and then passed on a rerun, gets a look
the same day.

## Workers and worktrees

- Every agent that writes or checks out code is spawned with its own isolated worktree and cuts its branch
  from `origin/main`. Read-only reviewers get none; they read refs with `git diff` and `git show`.
- `tools/worktree-new.sh` plus EnterWorktree is for a main session only.
- Before a builder hands back, it shows `git status --short` and `git show --stat HEAD`.
- The owner runs `bash tools/worktree-done.sh <name>` in the same turn as the merge or close, and never
  forces a worktree the tool keeps.

## Who builds, and reports

- **Small self-contained items the owner delegates** (tooling, workflow files, reviews) go to fresh subagents spawned
  from the owner thread, each in its own worktree, briefed with docs/delegated-work.md. Whether to delegate at all is
  the main session's call (CLAUDE.md, Who builds and who reviews).
- **A deep multi-step series** stays with its builder thread until the series ends. That thread then writes a
  handover (open leads, unmerged branches, what it learned that is not in the ledger), cleans its worktrees and
  closes.
- **A permission relayed from another session is rightly refused.** Work that needs Brad's direct word is built
  from the session he gave it in.
- **A simulator suite result counts only with its evidence**: both time zones' `Executed N tests` lines and the
  head sha it ran on.
- **A PR that deletes a Swift behaviour updates its tests in the same PR**: grep `ios/HealthRoadmapTests` and
  `ios/HealthRoadmapUITests` for them. CI compiles the iPhone tests but does not run them.
- **An engine answer that gains a field runs all of `npx vitest run ios/engine` before the push**, and recuts the
  screen golden pins on purpose, with the reason in the commit.
- **Every report to Brad names the current bottleneck** and what would remove it.
- **A ruling carries its evidence**. Every ruling the owner sends a worker cites the file:line
  or the failing test it rests on. A ruling from memory is marked as a guess, for the worker to check first.
- **Open questions for Brad live on one page**: [decisions-for-brad.md](decisions-for-brad.md). It expands CLAUDE.md's rule that every question to Brad carries its own context. Each item says
  what it is, the issue that raised it, the options with their consequences, and the recommendation and why. No
  private labels (never "D3"): every item is named in plain words. Final messages link to the page. A settled
  item moves to the page's short "Decided" list, with the date and his words, kept to the last 20. The repo is
  public: no tester names, no health values, no security detail of an unfixed issue, nothing private.

## Contributor PRs merge in batches

Follow [the batch procedure](git-contributor-batches.md) for contributor PRs and our own held PRs, including [step 3](git-contributor-batches.md#build-the-batch) for conflicts and the extra step 4 condition for new ratchets or guards.

**Open the batch PR with the `hold` label, always** (`gh pr create --label hold`), and never `auto-ship`.

**While an iPhone build is being cut**, contributor PRs that touch `ios/` or an engine path wait:
none merges, alone or in a batch, until the build is uploaded.

## What enforces it

No force pushes or deletes, except `git push origin --delete claude/<name>` once that branch's tip on origin is already in `origin/main` (checked live, fails closed), and any other delete is Brad's; a `claude/` branch never pushes to `main` (that is the PR's job); a push to `main` is refused while `origin/main` is ahead; `gh pr merge` only as `--merge --match-head-commit <sha>`.

The push guard is a policy guard. It cannot see merges through a `gh` alias, another tool or the GitHub web page.

[Guard rules and limits](git-guards.md) cover checkout, push, branch deletion, test workers, simulators, file size and live writes.

## Test time and flake watch

Follow [Test time and flake watch](git-guards.md#test-time-and-flake-watch) for warnings and reruns.

## Exceptions

- **Live writes** (`scripts/publish-guides.mjs --publish`, `scripts/build-privacy-page.mjs --publish`,
  `tools/backfill-shopify-link-proof.ts --execute`, `tools/repair-trigger-first-links.ts --execute`,
  `tools/mcp-reviewer-token.ts`) run from the main checkout or a session worktree, and only when its HEAD is
  exactly `origin/main` with no tracked change (none hidden by skip-worktree). `tools/write-gate.mjs` refuses
  anything else, the main checkout included: `git pull --ff-only` there first and land or set aside its edits.

Follow [Exceptions](git-worktree.md#exceptions) for cloud loops, unattended jobs, abandoned edits, shared docs and live writes.

## Gotchas

Check [Gotchas](git-worktree.md#gotchas) before manual releases, package changes, cleanup, shell retries or full local test runs.
