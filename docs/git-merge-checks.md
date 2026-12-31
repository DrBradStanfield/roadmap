# Merge and CI checks

## Hand merges

**Merge by hand with `sh tools/merge-gated.sh <pr> <full sha>`**, never a scratch script of your own (US-64
   AC32): in one run it checks the sha is 40 hex, the PR is open at exactly that head, the newest `ci.yml` run on
   that sha ended success, every rollup check finished green with a `test` check SUCCESS (except an advisory
   `ios-compile` or `android-compile`, which only prints a note; on a PR that changes what it builds it must be
   there, finished and green, or the merge is refused, US-64 AC43; if it never started, re-run or dispatch it as
   the refusal says; a PR that changes `.github/workflows/ios-compile.yml` always refuses (19): the owner merges
   it by hand), no generated file is out of step with main (below),
   main's own CI is not red (below) and no Deploy run is unfinished, then runs the one allowed merge form in [step 4](git-workflow.md#a-sessions-life). Add `--commit-checks` only when CI
   was started by workflow_dispatch (its runs never reach the PR's rollup): it skips the rollup and keeps the
   `ci.yml` run check, plus the newest `ios-compile.yml` run on the sha when the PR changes what it builds. Generated files (US-64 AC34): when the PR touches a file listed in
   `tools/generated-files.json`, as an output or an input, and main has changed that output or its generator
   script since the PR's merge base, it refuses (9): merge main into the PR, let CI run, then merge. An input
   change on main alone does not refuse: main's CI already keeps main's output fresh. The PR's paths come from
   git with renames split, so moving an input away still counts; a failed fetch refuses every merge (4): fix the network or the remote
   and run it again.
   Stop the line (US-64 AC35): when the newest completed `ci.yml` run on main (a push, nightly or manual run)
   ended failure, timed_out or startup_failure, it refuses (18), naming the run: main must be fixed first. A
   re-run created at or after that run still counts as red while it runs (GitHub keeps a re-run's start time, so
   a re-run of an older run can sit under newer ones), and a cancelled run is passed over, so the run
   before it is judged; a skipped run does not stop the line. Fork pull_request runs on a branch named main
   cannot crowd main's own runs out: it also reads the newest push, nightly and manual runs separately. The nightly shuffled run (`ci-shuffle.yml`, TA-X03)
   is its own workflow, so its red run never stops the line: read its seed and fix the order-dependent test. So is
   the nightly iOS UI run (`ios-ui-nightly.yml`, US-64 AC50): a failure opens or updates one issue, "iOS UI tests
   nightly failed", naming the tests; repeat one with `ios/scripts/ui-test.sh <Class/test>`. `fix-main` is only for the PR that fixes main:
   that PR merges on a red main, and the script posts one comment on it naming the run's id and whether it was
   red or re-running. When main has
   moved since the PR's merge base, it prints one note with how many commits; it never refuses for that, but
   read the note: CI may have tested an older main.
   A PR that changes a gate file (`tools/merge-gated.sh`, `tools/generated-files.json`,
   `tools/ios-compile-paths.sh` or `.github/workflows/ci.yml`) needs nothing different from you: the script fetches main and lets main's copies
   judge it, and refuses (16) when main has no copy, so the owner merges that PR by hand. A `ci.yml` PR also prints
   a note: its own CI ran the PR's workflow, so read that diff before merging. Every gh call and the fetch are
   killed after 60 s; a merge cut off that way has an unknown outcome, so check the PR. Each kind of refusal has
   its own exit code, listed in the script's header, except that 9 covers both a red check and a generated file
   out of step with main. Waiting first:
   `sh tools/wait-run.sh pr <n>` for PR checks, `sh tools/wait-run.sh run <id>` for main's push CI after a merge, and `sh tools/wait-run.sh deploy <run-id>` for Deploy.

## Waiting for CI

**The merge gate is CI green on the PR's head** (US-64 AC9). While working, run only the test files you touched (`npx vitest run <test files>`, seconds),
   then push; CI runs everything on each push. A hook refuses the broad forms on the Mac (US-71 AC10): `npm test`,
   `npm run test:all` and the other whole-suite scripts, `vitest related`, and vitest with no file argument.
   `ALLOW_BROAD_TESTS=<reason>` before the command lets one through, for a flake hunt or a run Brad asks for. The hook is off in CI and outside macOS. Wait for CI with `sh tools/wait-run.sh pr <n>` in the background (it prints pass/fail
   counts, the head sha and mergeability, exits non-zero on a failure or when no `test` check succeeded, as on a draft PR whose checks all skip, and gives up after 90 min; when GitHub reports the PR conflicting with main on two reads with no other successful read between them before its checks finish, it prints one line and exits 1, because no CI will run on a conflicting head: merge main in and push). Every exit the script controls (not SIGKILL) ends with one JSON status line, the last on stdout, so branch on `tail -1`, not on prose: `{"wait_run":"<outcome>","pr":<n>,"sha":"<head, or empty>","detail":"<short>"}` (`"run":<id>` in run and deploy modes). Outcomes and exit codes: `success` 0; `checks_failed`, `untested` (no `test` check passed, as on a draft PR), `conflict`, `head_unreadable` 1; `timeout`, `gh_errors` 3; `usage` 2 (no id key; a bad id, mode or WAIT_RUN_MAX_MIN, which must be a whole number); `interrupted` (INT, TERM or HUP; the exit is the signal's 128+n: 130, 143, 129). `detail` may hold check names: one line, at most 200 characters, control characters stripped. Never a
   hand-typed `until gh ...` loop, which hung for hours or was refused by the sandbox (US-64 AC26).
