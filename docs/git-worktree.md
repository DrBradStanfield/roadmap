# Worktree exceptions and gotchas

## Exceptions

- **Cloud loops** run in their own throwaway checkout and commit straight to `main` (docs/loops/LOOP.md § Repo
  rules; Tier 3 code goes by `claude/` branch + PR). They land with `node tools/loop-push.mjs`, never a raw
  `git push` to main (US-64 AC39). The guard skips cloud sessions (`CLAUDE_CODE_REMOTE=true`),
  and so does the push guard's branch-to-main refusal.
- **Unattended local jobs** that commit their own files to `main` from the main checkout set
  `CLAUDE_MAIN_CHECKOUT_WRITES=1`. None in this repo today; claude_business's `tools/stock-velocity-run.sh` is
  the pattern (it commits only its own file, refuses to push anything else, never forces).
- **Work found uncommitted in the main checkout** (another session's, or a claude_business write): leave it if a
  session may still own it. If it is abandoned, land it in its own PR titled "Swept, unreviewed: <what>" (name
  any failing tests), never inside your own. **After that PR merges, discard the main checkout's copy of those
  files** (it now matches main) before `git pull --ff-only`, or the pull aborts.
- **claude_business writes into this repo.** Its `docs/products.md` is a symlink to this repo's main checkout,
  and its `tools/sync-shared-docs.mjs` writes `docs/writing-style.md`, `docs/writing-style.sync.json` and
  `docs/chatbot/answer-bank.md` (+ `.sync.json`) here. This repo's hooks don't run in a claude_business session,
  so nothing here blocks those writes; they must go through a roadmap worktree instead:
  `sh tools/worktree-new.sh <name>` in this repo, then edit `<worktree>/docs/products.md`, or run the sync with
  `--road <worktree>` (its `--check` may read the main checkout). Commit, PR and merge here as usual. Its
  `/blog-post` and `/blog-update` already work in a roadmap worktree (`$ROAD`).
- **Live writes** (`scripts/publish-guides.mjs --publish`, `scripts/build-privacy-page.mjs --publish`,
  `tools/backfill-shopify-link-proof.ts --execute`, `tools/repair-trigger-first-links.ts --execute`,
  `tools/mcp-reviewer-token.ts`) run from the main checkout or a session worktree, and only when its HEAD is
  exactly `origin/main` with no tracked change (none hidden by skip-worktree). `tools/write-gate.mjs` refuses
  anything else, the main checkout included: `git pull --ff-only` there first and land or set aside its edits.
  claude_business's uncommitted writes there (`docs/products.md` through its symlink, `docs/chatbot/` and
  `docs/writing-style.md` from its sync) count as tracked changes, so they block publishing until swept into
  their own PR; to publish meanwhile, `git stash` them, publish, then `git stash pop`. docs/deploy-runbook.md's
  account-link step (c) runs from the main checkout under the same rule. Recipe: merge any tool or content change first; then in
  a fresh worktree (`tools/worktree-new.sh` already qualifies), or in your own after `git fetch origin main` and
  `git merge --ff-only origin/main`, run the write.

## Gotchas

- **`shopify app deploy` refuses while any worktree sits inside the repo** ("only one web configuration file
  with the backend role"): it scans the tree and finds each worktree's `shopify.web.toml`. CI is unaffected. A
  manual release runs from a detached checkout of `origin/main` outside the repo (docs/deploy-runbook.md step 0).
- **Live worktrees made before this change** hold links straight into the main checkout, under
  `.claude/worktrees/` or elsewhere (`../roadmap-*`). In any registered worktree the hook swaps each for a clone
  on the next Bash call (removing the link only), once the PR is merged and the session restarts (hooks load at
  session start). Until then, never run `npm ci` or `rm -rf node_modules/` there: remove the links first, with
  no trailing slash (`unlink node_modules widget-src/node_modules packages/health-core/node_modules`; never
  `rm -rf node_modules/`, which follows the link).
- **Never delete symlinks broadly** (`find -type l -delete`): a tracked link is the work itself (claude_business's
  `docs/products.md`). Cleanup removes only the three package paths, and only when they point at the clones or
  the main checkout.
- Only worktrees under `.claude/worktrees/` get new package clones. An older one elsewhere (`../roadmap-*`) with
  no `node_modules` needs `npm ci`, but first check none of its three folders is a link (`ls -ld`); if one is,
  remove it as above. The Stop and SessionStart checks cover those worktrees too.
- The Stop hook has 45 s: its git calls get 3 s each and the fetch and `gh` 8 s, so on a loaded machine it fails
  open rather than overrun.
- In a session moved into a worktree, the harness may refuse a complex Bash command that runs git against
  another checkout, or names git twice. Use one git call per command, run from the worktree; a helper script
  (`bash tools/...`) is fine.
- The push guard refuses a Bash command naming `git` and `push` that it cannot tokenize (an unbalanced quote,
  as in a heredoc with an apostrophe). Put such text in a file instead.
- **"fatal: stash failed" on the first merge in a worktree made seconds ago** (US-64 AC20): macOS tags each new
  file (`com.apple.provenance`) a second or two after git writes it, which changes its ctime, and `git merge`'s
  internal `git stash create` trips on that. `merge-batch.mjs` merges with `core.trustctime=false`. That is safe
  only because its `git status` check, which does trust ctime, refuses an unclean tree first, and only git writes
  the tree after it: an edit can keep its mtime (`touch -r`, `cp -p`, `rsync -t`). By hand, run `git status`
  first, then `git -c core.trustctime=false merge ...`, or rerun once the tagging is done.
- Hooks load from the session's settings at start; a hook change applies to new sessions.
- A full local `npm run test:all` is never a merge gate (CI is, step 4), and the broad-test hook refuses it
  (US-71 AC10); run it only with `ALLOW_BROAD_TESTS=<reason>`, for a flake hunt or when Brad asks. It takes a machine-wide lock so one full local run happens at a time (US-71). It lives at
  `<main checkout>/.git/test-all.lock` (`owner.json` holds the wrapper and vitest pids, start, cwd).
  A lock whose pid is dead is taken over by the next run; to clear a stuck one, `rm -rf` that directory.
  Waiters give up after 60 min (`TEST_ALL_LOCK_TIMEOUT_MIN`); workers cap at max(2, cpus/4)
  (`TEST_ALL_MAX_WORKERS`). CI skips both; a run with a file argument skips the lock only.
