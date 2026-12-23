# Contributor PRs merge in batches

Austin's PRs come from his fork, so no CI reviewer or auto-ship runs on them,
and Brad merges them. In batches:

1. **Triage by class.** High risk: clinical, merge/FHIR, security, agent contracts (MCP tools, hooks, guards),
   workflows, live write paths (sync, storage, erase, reminders). Low risk: everything else. Only a PR that
   passes the batching test in `.claude/skills/untangle/SKILL.md` is batchable; UI, focus, keyboard and copy
   changes are not (a person sees them) and pass their own gate. Read each PR's files, not only its title.
2. **Review first, pinned to a SHA.** Record each PR's head (`gh pr view <n> --json headRefOid`) before the
   review and check it is unchanged after (`gh pr diff` shows the current head). One fresh
   `adversary` reads each low-risk PR's diff against its story and gives a verdict per PR; no
   Neon. A high-risk PR gets its own adversary plus Neon, as CLAUDE.md requires (Astra only as the further review); `.github/workflows/**`
   changes need Brad's explicit yes. A rejected PR stays out of the batch, with a comment on it saying why.
   Never merge a PR into a batch and then revert it: its head would still reach main, and GitHub would mark
   it merged.
### Build the batch

3. **Build the batch from PRs that pass the batching test** in `.claude/skills/untangle/SKILL.md` (every other PR is reviewed and merged on its own gate).
   `sh tools/worktree-new.sh batch-<date>-<n>`, write a list file (`<pr> <full reviewed head sha>` per line),
   run `node tools/merge-batch.mjs <list-file>` in the worktree. The tool merges into the git checkout of the
   process's current directory (`git rev-parse --show-toplevel`), whatever folder the list file sits in. So an
   agent that builds a batch is spawned with its own isolated worktree as its working directory, and runs the
   tool there. To drop a rejected PR, keep the list file and
   rebuild on a fresh worktree: `node tools/merge-batch.mjs <list-file> --skip <pr>[,<pr>...]`. It stops
   (exit 1) on a skipped number not in the list, on skipping every PR, and on a kept PR that shares a commit
   with a skipped one that main lacks (built on its head or a middle commit: skip both, or neither); a skipped
   head it cannot fetch stops it (exit 4). Before anything merges it fetches each head and refuses a moved one
   (exit 1); then it merges the reviewed head as is (GitHub then marks the PR merged when the batch lands), and
   merges add-only conflicts in story files. Edit ACs in `docs/user-stories.md` or the linked
   `docs/stories/US-NN.md`. The tool keeps both sides' added ACs or new story links in order.
   It proves each file changed by exactly the PR's own lines
   (exit 3 and the merge undone if not), so those conflicts need no reviewer re-check. An AC number repeated in a block with different text, one the story already has outside the block, or any other conflict
   stops it (exit 2): fix it by hand and get one scoped re-check by a fresh adversary, since the fix is new lines.
   A conflict in a generated file (the engine contract in `ios/HealthRoadmap/Engine/Generated/` and
   `android/bridge/generated/`) is never resolved by hand: run `npx tsx ios/scripts/gen-contract.ts` on the merged
   source, then `npx vitest run ios/engine/contract-drift.test.ts`.
   Before a PR that adds a repo-wide ratchet or guard (a test that judges every file of a kind) joins a batch, run
   that test against current main. Such a PR adds one case to [step 4](git-workflow.md#step-4)'s
   "Merge main in first only if": main added files of the kind it judges since its base. Merge main in, and the new
   head needs its CI run.
   These checks run before the proof. When none of them stops it, the same `- AC` line added by both PRs in one
   block is kept once, so the proof stops it (exit 3).
   After a clean build, a pre-flight runs before any reviewer starts. It gives the worktree its package
   clones by running the main checkout's worktree hook (never the batch tree's copy, which is contributor
   code until it lands), so reviewers spawned from the main checkout can run tests there. If a package
   folder is still missing, it prints the one command to run. Then it scans the batch's added lines for
   secret-shaped text: the credential shapes in `tools/secret-rules.mjs`, and an approximation of gitleaks'
   generic-api-key rule. A hit prints file:line and the rule, never the value, and exits 5 with the batch
   commits left in place. When there is time,
   ask the contributor to fix the fixture on their PR (assemble it at run time) and rebuild. Otherwise fix it
   in a new commit on the batch: like any hand resolution, it gets one scoped re-check by a fresh adversary,
   and a `--skip` rebuild on a fresh worktree drops it, so apply it again there.
   Spawn reviewers and workers from the main checkout, never while the orchestrator sits in a session
   worktree: a spawned agent is pinned to the orchestrator's folder.
   High-risk PRs are built into a group branch first (`claude/group-<area>`); open its PR with `hold` so CI
   runs during review, and a fresh adversary plus Neon review that built branch (each PR's pinned head plus
   the conflict fixes). A group holds at most three PRs, grouped by the files they share, not by broad
   topic.
4. **Open the batch PR with the `hold` label, always** (`gh pr create --label hold`), and never `auto-ship`. A
   `claude/` branch in this repo gets the CI reviewer, and auto-ship would merge contributor code after 30 minutes
   with no Neon and no human merge if the PR carried `auto-ship`. `hold` skips the review and vetoes auto-ship
   whatever other label is added; Brad's session merges by hand, `hold` still on. List each
   PR and its reviewed SHA in the body.
5. **One CI run, one merge.** Wait for CI, merge with `--match-head-commit`. A batch with Swift starts its
   simulator suite only after the batch PR's `ios-compile` is green on that head. Fix a compile failure in the member's
   branch, or as a "Batch NN:" commit when it is a pure cross-PR mismatch. The batch ships with the next
   checkpoint's Deploy, which starts only after any running Deploy finishes (deploy.yml's later jobs check out
   main by name). If CI fails, find the PR by halves (rebuild the batch without half, re-run) rather than re-running
   each PR alone.
6. **Our own held PRs batch too**. When held PRs conflict with each other only in a shared
   ledger file, build one batch PR rather than merging them one by one. A batch that includes Swift gets one
   combined simulator run; if main's engine inputs move before it merges, rerun the unit tests only.

**What a contributor PR should do before it opens**:
- Start from a fresh `main`, so the PR does not carry old conflicts.
- Take the next free AC number on `main`, not on an older branch.
- Never use secret-shaped test values (keys, tokens, PATs, a `key = 'x1y2…'` line); assemble any such
  fixture at run time.
- Run its own adversarial pass against docs/review-format.md before opening.

**While an iPhone build is being cut**, contributor PRs that touch `ios/` or an engine path wait:
none merges, alone or in a batch, until the build is uploaded.
