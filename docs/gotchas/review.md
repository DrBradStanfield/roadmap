# Review

## Empty review looked successful

- **2026-12-13 A review with an empty output looked like "no findings".** Symptom: a scripted review of a PR returned an empty output file, which looked like a clean pass. Root cause: the prompt pasted the PR's diff, which held large fixture JSON; the command line passed the shell's argument limit, so the review tool never read the prompt. Rule: an empty review output is a failed review, never a pass; leave fixture files out of a pasted diff and name them instead (docs/git-workflow.md, Reviews). Evidence: a PR review on 2026-12-13.

## Partial clinical change lacked reason

- **2026-12-13 A partial clinical change needs its reason in a commit trailer, not the PR body (US-07 AC1).** Symptom: PR 2882 changed only `roadmap_text.html` (one citation), and its body explained why the other two sources did not change; the CI check PR 2884 added would still have refused it. Root cause: `tools/clinical-sync-check.mjs` reads the reason only from a `clinical-sync-skip: <reason>` trailer, the last paragraph of a commit message in the PR's range, never the PR body. Fix: an empty commit carrying the trailer (22d0fe712). Rule: a change to one or two of the three clinical sources ends a commit message with `clinical-sync-skip: <reason>` in its own last paragraph (docs/review-format.md check 6). Evidence: PRs 2882 and 2884; commit 22d0fe712.

## Live check misread threshold

- **2026-12-13 A live check reported a fail that was a misread rule (US-25 AC67).** Symptom: a checkpoint live check failed a field because it took a fifth digit; the rule refuses only the sixth, so the field was right. Root cause: the check brief described the limit in its own words, and the checker tested a threshold the AC does not state. Fix: none needed in the app. Rule: a live-check brief quotes the AC's exact threshold (docs/git-workflow.md, Checkpoints). Evidence: the live check of 2026-12-13 on US-25 AC67's typed widths.

## Review invented an unused screen rule

- **2026-11-22 a review finding about a screen no client draws led to an engine rule.** Symptom: commit 767a716ef added `saidByRun`, a rule for how a refused run's files read on screen; the web shows the dropzone for a refused run and the iPhone never sends `runRefused`, so no screen drew it. Root cause: the finding named a screen, not the file and line that draws it. Fix: 32af43410 meant to drop it; 91c40b0e0 (PR 1995) did. Rule: a finding about what a person sees names the file and line that draws it, and the owner checks that line first (docs/review-format.md:82-84). Evidence: commit messages of 767a716ef, 32af43410 and 91c40b0e0; docs/review-format.md:84.

## Codex refused drafts after folder rename

- **2026-10-30 every Codex draft was refused after the repo folder was renamed.** Symptom: `tools/codex-review.mjs --subject codex-drafts/<file>` refused each draft as "not tracked at HEAD and lies outside every subject root". Root cause: `tools/codex-review-includes.json` pinned the drafts folder by absolute path, and the repo folder moves between `roadmap` and `roadmap.nosync`; ab38405e flipped the pin one way the same morning, and the next rename broke it again. Fix: the pin is `./codex-drafts`, which the wrapper resolves against the main checkout of its own repo (the parent of git's common dir), never cwd or a worktree; any other relative root is refused (US-40 AC15). Evidence: this change.

## Codex loop test failed on Mac

- **2026-09-29 the codex-review `--loop` environment test failed on a Mac and passed under `env -i` (US-40 AC10).** Symptom: `npx vitest run tools/codex-review.test.ts` stopped with `from key(s) LOOP_API_TOKEN, LOOP_LONG_SETTING, MANPATH, OLDPWD` where the test expected only the first two. Root cause: the test's own "a path that exists is exempt" fixtures were made under `os.tmpdir()`, and macOS's per-user TMPDIR (`/var/folders/jb/7ypw…0000gn/T/`) holds a 30-character letter-and-digit run, which the wrapper rightly treats as a token inside a path; `env -i` drops TMPDIR, so `/tmp` passed. A second symptom, same root: the "no work dir kept" checks failed (`expected [ 'codex-review-NHu6iB' ] to deeply equal []`) whenever another session's review or a parallel vitest worker wrote into the shared TMPDIR, as in `npx vitest run app/lib packages/health-core/src/models.test.ts tools`. Latent too: every wrapper child inherited the runner's whole shell, which `--loop` collects. Fix: the suite sets its own `TMPDIR` (`/tmp/cr-suite-*`, removed in `afterAll`) before any child starts; the path fixtures assert they hold no token run; every child gets `childEnv()` (PATH, HOME, TMPDIR, LANG plus the case's keys), and a planted `CR_TEST_POLLUTION_API_KEY` proves the isolation. **Rule: a test that asserts on a shared directory or on the environment owns both.** Evidence: this commit.

## Codex login check refused valid login

- **2026-11-27 the codex-review login check refused a real ChatGPT login (US-40 AC19).** Symptom: no crash; with the real codex-cli 0.171.0-alpha.13.2 and a ChatGPT login, every review stopped with `E_LOGIN_NOT_CHATGPT` ("login status (exit 0) does not report a ChatGPT login"), while all tests passed. Root cause: `codex login status` prints its status line ("Logged in using ChatGPT", "Not logged in") on STDERR with stdout empty, on both 0.163.0 and 0.171.0-alpha.13.2; `checkLogin` read stdout only, and the fake codex printed the status on stdout, so the tests matched the bug. Fix: read the first non-empty line of stdout then stderr, and make the fake print on stderr as the real CLIs do. Evidence: the PR 2222 commit that adds this entry; `tools/codex-review-bin.mjs` checkLogin.

## Fake Codex lost output tail

- **2026-11-27 the codex-review fake codex lost the tail of a feature listing on the Linux runner (US-40 AC19).** Symptom: CI unit shard 3 failed 12 random tests in `tools/codex-review.test.ts` with `E_FEATURES_UNREADABLE: the two listings name different features`; they passed on the Mac. Root cause: the fake wrote its listing as about 230 separate `process.stdout.write` calls and then called `process.exit`. When the pipe is full, Node queues those writes, and `process.exit` drops the queue, so whole trailing rows went missing and the two listings differed. A standalone script with a slow reader shows the loss on this Mac too (3000 lines, 20 of 20 runs short; none with one `fs.writeSync`). Fix: every fake output is one synchronous `fs.writeSync`; a test reads a 3000-row listing through a paused pipe. Evidence: the PR 2222 commit that adds this entry.
