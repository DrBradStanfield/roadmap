/**
 * US-64 AC32: tools/merge-gated.sh merges a PR only when its head is the reviewed sha, CI's own workflow and its
 * checks are green and no Deploy is running, and then only as `gh pr merge <pr> --merge --match-head-commit <sha>`.
 * A stub `gh` on PATH plays GitHub: it answers each read from fixture JSON run through the script's own --jq
 * filter (as gh does), and logs every call, so each test checks the exit code, the reason and whether (and how)
 * the merge ran. Fixtures follow the real shapes (PR 1339's rollup; PR 1322's head b0551915, whose ci.yml runs
 * were an old queued ghost, a failed dispatch run and a newer green one).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'merge-gated.sh');
const SHA = 'a'.repeat(40);
let S: string;

beforeAll(() => {
  S = mkdtempSync(join(tmpdir(), 'merge-gated-'));
  // Each call's argv goes on one line of $LOG, one argument per tab-separated field. GH_FAIL names a substring of
  // the argv that makes that call fail; GH_HANG one that makes it hang, ignoring ALRM and TERM. Deploy reads are
  // filtered by their --status and --limit, as the API does.
  writeFileSync(join(S, 'gh'), `#!/bin/sh
printf '%s\\t' "$@" >> "$LOG"; echo >> "$LOG"
[ -n "\${GH_PARENT:-}" ] && ps -o args= -p "$PPID" >> "$GH_PARENT"
case "$*" in *"\${GH_FAIL:-@@none@@}"*) echo "gh: HTTP 502" >&2; exit 1 ;; esac
case "$*" in *"\${GH_HANG:-@@none@@}"*) trap '' ALRM TERM; sleep 30; exit 0 ;; esac
jqf=; prev=; st=; ev=; lim=20
for a in "$@"; do [ "$prev" = --jq ] && jqf=$a; [ "$prev" = --status ] && st=$a; [ "$prev" = --event ] && ev=$a; [ "$prev" = --limit ] && lim=$a; prev=$a; done
json() { printf '%s\\n' "$1" | jq -r "$jqf"; }
case "$*" in
  *"pr view"*state,headRefOid*) json "$PR" ;;
  # gh pr view lists at most 100 files, as the real one does.
  *"pr view"*changedFiles*) json "$(printf '%s\\n' "$FILES" | jq -c '.files |= (. // [])[0:100]')" ;;
  # The REST files endpoint: pages of 100, each file with its previous name when renamed; --jq runs per page.
  *"api --paginate repos/{owner}/{repo}/pulls/"*"/files"*) printf '%s\\n' "$FILES" | jq -c '.files // [] | map({filename: .path} + (if .previous then {previous_filename: .previous} else {} end))
      | range(0; length; 100) as $i | .[$i:$i + 100]' | while IFS= read -r page; do json "$page"; done ;;
  *"pr view"*statusCheckRollup*) json "{\\"statusCheckRollup\\":$ROLLUP}" ;;
  *"pr view"*labels*) json "{\\"labels\\":$LABELS}" ;;
  # Main's runs: newest first, filtered by --event, then cut to --limit, as the API does.
  *"run list --workflow ci.yml --branch main"*) json "$(printf '%s\\n' "$MAINRUNS" | jq -c --arg e "$ev" --argjson n "$lim" \\
      '[.[] | select($e == "" or .event == $e)] | sort_by(.createdAt, .databaseId) | reverse | .[0:$n]')" ;;
  *"run list"*ios-compile.yml*) json "$IOSRUNS" ;;
  *"run list"*ci.yml*) json "$CIRUNS" ;;
  *"run list"*deploy.yml*) runs=$RUNS
    # FLIP=<id>:<k>: in the status-filtered reads, run <id> is pending for the first k and in_progress after.
    if [ -n "$st" ] && [ -n "\${FLIP:-}" ]; then n=$(( $(cat "$LOG.flip" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$LOG.flip"
      to=pending; [ "$n" -gt "\${FLIP#*:}" ] && to=in_progress
      runs=$(printf '%s\\n' "$RUNS" | jq -c --argjson id "\${FLIP%%:*}" --arg to "$to" 'map(if .databaseId == $id then .status = $to else . end)'); fi
    json "$(printf '%s\\n' "$runs" | jq -c --arg s "$st" --argjson n "$lim" '[.[] | select($s == "" or .status == $s)] | .[0:$n]')" ;;
  *"pr comment"*) echo "commented" ;;
  *"pr merge"*) echo "merged"; exit "\${MERGE_RC:-0}" ;;
  *) echo "unexpected gh call: $*" >&2; exit 1 ;;
esac
`);
  chmodSync(join(S, 'gh'), 0o755);
  // git plays origin/main: `show` prints $MAIN_COPY (main's merge-gated.sh) or fails as git does when main has none,
  // and prints the real tools/generated-files.json (US-64 AC34). Step 6 (AC34) finds the PR head, a merge base and a
  // diff that lists no generated file, so it never refuses here; main is $GIT_BEHIND commits past that base (0).
  writeFileSync(join(S, 'git'), `#!/bin/sh
printf 'git\\t%s\\t' "$@" >> "$LOG"; echo >> "$LOG"
[ "$1" = -c ] && shift 2
case "$1" in
  fetch) [ -z "\${GIT_FETCH_FAIL:-}" ] || { echo "fatal: unable to access origin" >&2; exit 128; } ;;
  show) [ "$2" = refs/remotes/origin/main:tools/generated-files.json ] && { cat "${join(dirname(SCRIPT), 'generated-files.json')}"; exit; }
    [ "$2" = refs/remotes/origin/main:tools/ios-compile-paths.sh ] && { cat "${join(dirname(SCRIPT), 'ios-compile-paths.sh')}"; exit; }
    [ "$2" = refs/remotes/origin/main:tools/merge-gated.sh ] && [ -f "\${MAIN_COPY:-/nonexistent}" ] || { echo "fatal: path does not exist in origin/main" >&2; exit 128; }
    cat "$MAIN_COPY" ;;
  cat-file) ;;
  merge-base) [ "$2" = refs/remotes/origin/main ] || exit 1; echo ${'b'.repeat(40)} ;;
  rev-list) [ -z "\${GIT_REVLIST_FAIL:-}" ] || { echo "fatal: bad revision" >&2; exit 128; }; echo "\${GIT_BEHIND:-0}" ;;
  # NUL-delimited, as git diff -z prints.
  diff) printf '%s\\n' "\${GIT_DIFF:-tools/wait-run.sh}" | tr '\\n' '\\0' ;;
  *) echo "unexpected git call: $*" >&2; exit 1 ;;
esac
`);
  chmodSync(join(S, 'git'), 0o755);
});
afterAll(() => rmSync(S, { recursive: true, force: true }));

const cr = (name: string, conclusion: string | null = 'SUCCESS', status = 'COMPLETED', workflowName = 'CI') =>
  ({ __typename: 'CheckRun', name, workflowName, status, conclusion });
// PR 1339's real rollup: Claude Review's two skipped `review` jobs, then CI's checks, 6 UTC shards and test.
const GREEN = [cr('review', 'SKIPPED', 'COMPLETED', 'Claude Review'), cr('review', 'SKIPPED', 'COMPLETED', 'Claude Review'),
  cr('checks'), ...[1, 2, 3, 4, 5, 6].map((n) => cr(`unit (${n}, UTC)`)), cr('test')];
const ciRun = (databaseId: number, createdAt: string, conclusion = 'success', status = 'completed', event = 'pull_request') =>
  ({ databaseId, status, conclusion, createdAt, event });
const CI_GREEN = [ciRun(43112784472, '2026-11-11T22:33:40Z')];
// ci.yml's runs on main: push, nightly and manual runs (a fork PR from its own main also has branch main).
const mainRun = (databaseId: number, createdAt: string, conclusion: string | null = 'success', event = 'push', status = 'completed', attempt = 1) =>
  ({ databaseId, status, conclusion, createdAt, event, attempt, url: `https://github.com/o/r/actions/runs/${databaseId}` });
const MAIN_GREEN = [mainRun(43358630287, '2026-11-13T03:23:24Z')];
const FILES = { changedFiles: 2, files: [{ path: 'tools/wait-run.sh' }, { path: 'docs/git-workflow.md' }] };

function gate(args: string[], fx: Record<string, unknown> = {}, env: Record<string, string> = {}) {
  const log = join(S, `log-${Math.random()}`);
  const r = spawnSync('sh', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env, PATH: `${S}:${process.env.PATH}`, LOG: log,
      PR: JSON.stringify(fx.pr ?? { state: 'OPEN', headRefOid: SHA }),
      FILES: JSON.stringify(fx.files ?? FILES),
      ROLLUP: JSON.stringify(fx.rollup ?? GREEN),
      CIRUNS: JSON.stringify(fx.ci ?? CI_GREEN),
      IOSRUNS: JSON.stringify(fx.ios ?? []),
      MAINRUNS: JSON.stringify(fx.main ?? MAIN_GREEN),
      LABELS: JSON.stringify(fx.labels ?? []),
      RUNS: JSON.stringify(fx.runs ?? [{ databaseId: 1, status: 'completed' }]),
      ...env,
    },
  });
  const calls = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => l.replace(/\t$/, '').split('\t')) : [];
  const merges = calls.filter((c) => c[0] === 'pr' && c[1] === 'merge');
  const gits = calls.filter((c) => c[0] === 'git');
  return { ...r, calls, merges, gits };
}
const MERGE_ARGV = ['pr', 'merge', '123', '--merge', '--match-head-commit', SHA];

describe('US-64 AC32 merge-gated.sh', () => {
  it('merges a green PR with exactly the one allowed merge form', () => {
    const r = gate(['123', SHA]);
    expect(r.status).toBe(0);
    expect(r.merges).toEqual([MERGE_ARGV]);
    expect(r.calls.at(-1)).toEqual(MERGE_ARGV);
    expect(r.calls.some((c) => c.join(' ').includes(`run list --workflow ci.yml --commit ${SHA}`))).toBe(true);
  });

  it('refuses a bad sha before calling gh', () => {
    for (const bad of ['abc123', 'g'.repeat(40), `${SHA}0`, '']) {
      const r = gate(['123', bad]);
      expect(r.status).toBe(3);
      expect(r.calls).toEqual([]);
    }
  });

  it('refuses usage errors with exit 2', () => {
    expect(gate(['12x', SHA]).status).toBe(2);
    expect(gate(['123', SHA, '--admin']).status).toBe(2);
  });

  it('refuses when the head moved', () => {
    const r = gate(['123', SHA], { pr: { state: 'OPEN', headRefOid: 'b'.repeat(40) } });
    expect(r.status).toBe(6);
    expect(r.stderr).toMatch(/head/);
    expect(r.merges).toEqual([]);
  });

  it('refuses a PR that is not open: MERGED, CLOSED', () => {
    for (const state of ['MERGED', 'CLOSED']) {
      const r = gate(['123', SHA], { pr: { state, headRefOid: SHA } });
      expect(r.status).toBe(5);
      expect(r.stderr).toMatch(new RegExp(state));
      expect(r.merges).toEqual([]);
    }
  });

  describe("a PR that changes a gate file (tools/merge-gated.sh or .github/workflows/ci.yml) is judged by main's copy", () => {
    const self = { changedFiles: 2, files: [{ path: 'tools/merge-gated.sh' }, { path: 'tools/merge-gated.test.ts' }] };
    const ciPr = { changedFiles: 2, files: [{ path: '.github/workflows/ci.yml' }, { path: 'docs/x.md' }] };
    const NOTE = /changes \.github\/workflows\/ci\.yml, so its own CI result came from the PR's workflow/g;
    const fakeMain = (code: number) => {
      const f = join(S, `main-${Math.random()}.sh`);
      writeFileSync(f, `echo "main copy: marker=$MERGE_GATED_FROM_MAIN args=$*" >&2; exit ${code}\n`);
      return f;
    };
    it("a plain PR never shows main's copy; step 6 fetches main by an explicit refspec and the PR head", () => {
      const r = gate(['123', SHA]);
      expect(r.status).toBe(0);
      // The diff runs as `git -c core.quotepath=false diff` (US-64 AC34: a non-ASCII path stays unquoted).
      expect(r.gits.map((c) => c[1])).toEqual(['fetch', 'cat-file', 'merge-base', 'rev-list', '-c']);
      expect(r.gits[4].filter((_, i) => i % 2).slice(0, 3)).toEqual(['-c', 'core.quotepath=false', 'diff']);
      // The stub logs `git` before each argument.
      expect(r.gits[0].filter((_, i) => i % 2)).toEqual(['fetch', '-q', 'origin', '+refs/heads/main:refs/remotes/origin/main', 'refs/pull/123/head']);
    });
    it('a plain PR whose step-6 fetch fails refuses 4 and never merges (every PR fetches)', () => {
      const r = gate(['123', SHA], {}, { GIT_FETCH_FAIL: '1' });
      expect(r.status).toBe(4);
      expect(r.stderr).toMatch(/cannot fetch main/);
      expect(r.merges).toEqual([]);
    });
    it("fetches main, runs main's copy with the marker and the same arguments, and exits with its code", () => {
      for (const code of [0, 9]) {
        const r = gate(['123', SHA, '--commit-checks'], { files: self }, { MAIN_COPY: fakeMain(code) });
        expect(r.status).toBe(code);
        expect(r.stderr).toContain(`main copy: marker=1 args=123 ${SHA} --commit-checks`);
        expect(r.gits.map((c) => c[1])).toEqual(['fetch', 'show', 'show', 'show']);
        expect(r.merges).toEqual([]);
      }
    });
    it("main's real copy judges it on the other gates: merges when green, refuses when CI failed", () => {
      const ok = gate(['123', SHA], { files: self }, { MAIN_COPY: SCRIPT });
      expect(ok.status).toBe(0);
      expect(ok.merges).toEqual([MERGE_ARGV]);
      const red = gate(['123', SHA], { files: self, ci: [ciRun(9, '2026-11-12T01:00:00Z', 'failure')] }, { MAIN_COPY: SCRIPT });
      expect(red.status).toBe(15);
      expect(red.merges).toEqual([]);
    });
    it('refuses 16 when main has no copy, the copy is empty, or the fetch fails; never merges', () => {
      const empty = join(S, 'empty.sh');
      writeFileSync(empty, '');
      for (const env of [{}, { MAIN_COPY: empty }, { MAIN_COPY: SCRIPT, GIT_FETCH_FAIL: '1' }]) {
        const r = gate(['123', SHA], { files: self }, env);
        expect(r.status).toBe(16);
        expect(r.stderr).toMatch(/the owner merges this PR by hand/);
        expect(r.merges).toEqual([]);
      }
    });
    it("a ci.yml PR is gated by main's copy too, which notes once that its CI ran the PR's own workflow", () => {
      const r = gate(['123', SHA], { files: ciPr }, { MAIN_COPY: SCRIPT });
      expect(r.status).toBe(0);
      expect(r.stderr.match(NOTE)).toHaveLength(1);
      expect(r.merges).toEqual([MERGE_ARGV]);
      expect(gate(['123', SHA], { files: ciPr }).status).toBe(16);
      expect(gate(['123', SHA], { files: { changedFiles: 1, files: [{ path: 'tools/generated-files.json' }] } }).status).toBe(16);
      // US-64 AC43: the iOS path rule is a gate file too.
      expect(gate(['123', SHA], { files: { changedFiles: 1, files: [{ path: 'tools/ios-compile-paths.sh' }] } }).status).toBe(16);
      expect(gate(['123', SHA]).stderr).not.toMatch(NOTE);
    });
    it('refuses a PR whose file list gh truncated at 100 (17), or 16 if the part it sees holds the script', () => {
      const hundred = Array.from({ length: 100 }, (_, i) => ({ path: `f${i}.ts` }));
      expect(gate(['123', SHA], { files: { changedFiles: 183, files: hundred } }).status).toBe(17);
      expect(gate(['123', SHA], { files: { changedFiles: 183, files: [...hundred.slice(1), { path: 'tools/merge-gated.sh' }] } }).status).toBe(16);
    });

    describe('2026-11-23: the file list is read in full, paged 100 at a time (a 121-file PR was refused 17 on 2026-11-22)', () => {
      const many = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `f${i}.ts` }) as { path: string; previous?: string });
      it('121 files, none a gate file: passes the count check and merges', () => {
        const r = gate(['123', SHA], { files: { changedFiles: 121, files: many(121) } });
        expect(r.stderr).not.toMatch(/cannot check them/);
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
        expect(r.calls.some((c) => c.slice(0, 2).join(' ') === 'api --paginate' && c[2].endsWith('/pulls/123/files?per_page=100'))).toBe(true);
      });
      it("121 files with .github/workflows/ci.yml at position 115: main's copy judges it, before step 6's fetch", () => {
        const files = many(121);
        files[114] = { path: '.github/workflows/ci.yml' };
        const r = gate(['123', SHA], { files: { changedFiles: 121, files } }, { MAIN_COPY: fakeMain(0) });
        expect(r.stderr).toContain(`main copy: marker=1 args=123 ${SHA}`);
        expect(r.gits.map((c) => c[1])).toEqual(['fetch', 'show', 'show', 'show']);
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([]);
      });
      it("a gate file renamed away past position 100 is caught by its previous name", () => {
        const files = many(121);
        files[105] = { path: 'tools/old-gate.sh', previous: 'tools/merge-gated.sh' };
        const r = gate(['123', SHA], { files: { changedFiles: 121, files } }, { MAIN_COPY: fakeMain(9) });
        expect(r.stderr).toContain("main's copy judges it");
        expect(r.gits.map((c) => c[1])).toEqual(['fetch', 'show', 'show', 'show']);
        expect(r.status).toBe(9);
        expect(r.merges).toEqual([]);
      });
      it('a complete listing shorter than the count still refuses (17)', () => {
        const r = gate(['123', SHA], { files: { changedFiles: 121, files: many(120) } });
        expect(r.status).toBe(17);
        expect(r.stderr).toContain('PR 123 changes 121 files and gh lists 120; cannot check them for gate files');
        expect(r.merges).toEqual([]);
      });
    });

    describe("T-13: judges gate files by git's path list (renames split), not only gh's", () => {
      const ROUTED = ['fetch', 'cat-file', 'merge-base', 'rev-list', '-c', 'fetch', 'show', 'show', 'show'];
      it("a PR with more files than gh lists: a gate file past gh's page sends it to main's copy, not 17", () => {
        const hundred = Array.from({ length: 100 }, (_, i) => ({ path: `f${i}.ts` }));
        const all = [...Array.from({ length: 182 }, (_, i) => `f${i}.ts`), 'tools/merge-gated.sh'].join('\n');
        const r = gate(['123', SHA], { files: { changedFiles: 183, files: hundred } }, { GIT_DIFF: all, MAIN_COPY: fakeMain(0) });
        expect(r.stderr).toContain(`main copy: marker=1 args=123 ${SHA}`);
        expect(r.status).toBe(0);
        expect(r.gits.map((c) => c[1])).toEqual(ROUTED);
        expect(r.merges).toEqual([]);
      });
      it("a renamed gate file (gh lists only the new path) is judged by main's copy: each of the three", () => {
        for (const gatePath of ['tools/merge-gated.sh', 'tools/generated-files.json', '.github/workflows/ci.yml']) {
          const files = { changedFiles: 1, files: [{ path: 'tools/old-gate.txt' }] };
          const r = gate(['123', SHA], { files }, { GIT_DIFF: `tools/old-gate.txt\n${gatePath}`, MAIN_COPY: fakeMain(9) });
          expect(r.status, gatePath).toBe(9);
          expect(r.stderr).toContain("main's copy judges it");
          expect(r.merges).toEqual([]);
          // No copy on main: refuses 16, as a gate file gh lists does.
          expect(gate(['123', SHA], { files }, { GIT_DIFF: `tools/old-gate.txt\n${gatePath}` }).status).toBe(16);
        }
      });
      it("a renamed ci.yml gets its note once, from main's copy, and merges when green", () => {
        const files = { changedFiles: 1, files: [{ path: '.github/workflows/old.yml' }] };
        const r = gate(['123', SHA], { files }, { GIT_DIFF: '.github/workflows/ci.yml\n.github/workflows/old.yml', MAIN_COPY: SCRIPT });
        expect(r.status).toBe(0);
        expect(r.stderr.match(/changes \.github\/workflows\/ci\.yml, so its own CI result/g)).toHaveLength(1);
        expect(r.merges).toEqual([MERGE_ARGV]);
      });
      it('paths with spaces and non-ASCII: the gate file among them routes; near names do not', () => {
        const odd = ['docs/my notes.md', 'blog/café ünï.md', 'tools/merge-gated.sh'].join('\n');
        const r = gate(['123', SHA], {}, { GIT_DIFF: odd, MAIN_COPY: fakeMain(7) });
        expect(r.status).toBe(7);
        expect(r.merges).toEqual([]);
        const near = ['tools/merge-gated.sh ', ' tools/merge-gated.sh', 'x/tools/merge-gated.sh', 'tools/merge-gated.sh.bak',
          'tools/merge gated.sh', 'tools/generated-files.json~', '.github/workflows/ci.yml.orig'].join('\n');
        const p = gate(['123', SHA], {}, { GIT_DIFF: near, MAIN_COPY: fakeMain(7) });
        expect(p.status).toBe(0);
        expect(p.stderr).not.toMatch(/main's copy|main copy/);
        expect(p.merges).toEqual([MERGE_ARGV]);
      });
      it("a gate path differing only in case is a gate file (fail closed: a case-insensitive disk collides them)", () => {
        for (const variant of ['Tools/merge-gated.sh', 'tools/Merge-Gated.sh', 'TOOLS/GENERATED-FILES.JSON', '.github/workflows/CI.yml', '.GitHub/Workflows/ci.YML']) {
          const viaGit = gate(['123', SHA], {}, { GIT_DIFF: variant, MAIN_COPY: fakeMain(7) });
          expect(viaGit.status, variant).toBe(7);
          expect(viaGit.merges).toEqual([]);
          const viaGh = gate(['123', SHA], { files: { changedFiles: 1, files: [{ path: variant }] } }, { MAIN_COPY: fakeMain(7) });
          expect(viaGh.status, variant).toBe(7);
          expect(viaGh.gits.map((c) => c[1])).toEqual(['fetch', 'show', 'show', 'show']);
        }
        for (const lookalike of ['Tools/Merge_Gated.sh', 'tools/merge-gated2.SH', '.github/workflows/CI.yaml', 'TOOLS/generated-files.json5']) {
          const r = gate(['123', SHA], { files: { changedFiles: 1, files: [{ path: lookalike }] } }, { GIT_DIFF: lookalike, MAIN_COPY: fakeMain(7) });
          expect(r.status, lookalike).toBe(0);
          expect(r.merges).toEqual([MERGE_ARGV]);
        }
      });
      it("a path holding a non-ASCII byte is judged by main's copy, through gh's list and git's; all-ASCII is unaffected", () => {
        for (const path of ['tools/merge-gated.ſh', 'docs/café.md', 'café/tools/merge-gated.sh']) {
          const viaGit = gate(['123', SHA], {}, { GIT_DIFF: `docs/a.md\n${path}`, MAIN_COPY: fakeMain(7) });
          expect(viaGit.status, path).toBe(7);
          expect(viaGit.stderr).toContain("main's copy judges it");
          expect(viaGit.merges).toEqual([]);
          const viaGh = gate(['123', SHA], { files: { changedFiles: 2, files: [{ path: 'docs/a.md' }, { path }] } }, { MAIN_COPY: fakeMain(7) });
          expect(viaGh.status, path).toBe(7);
          expect(viaGh.gits.map((c) => c[1])).toEqual(['fetch', 'show', 'show', 'show']);
        }
        const ascii = gate(['123', SHA], { files: { changedFiles: 2, files: [{ path: 'docs/a.md' }, { path: 'docs/cafe.md' }] } },
          { GIT_DIFF: 'docs/a.md\ndocs/cafe.md', MAIN_COPY: fakeMain(7) });
        expect(ascii.status).toBe(0);
        expect(ascii.stderr).not.toMatch(/main's copy|main copy/);
        expect(ascii.merges).toEqual([MERGE_ARGV]);
      });
      it("main's copy, run with the marker, does not route again on git's list", () => {
        const r = gate(['123', SHA], {}, { GIT_DIFF: 'tools/merge-gated.sh', MERGE_GATED_FROM_MAIN: '1' });
        expect(r.status).toBe(0);
        expect(r.gits.map((c) => c[1])).toEqual(['fetch', 'cat-file', 'merge-base', 'rev-list', '-c']);
        expect(r.merges).toEqual([MERGE_ARGV]);
      });
    });
  });

  describe("CI's own workflow (ci.yml), in both modes", () => {
    for (const mode of [[], ['--commit-checks']]) {
      const m = mode.length ? '--commit-checks' : 'default';
      it(`${m}: merges when the newest run is green beside an older ghost and an older failure (PR 1322)`, () => {
        const ci = [ciRun(43106242286, '2026-11-11T21:48:09Z', 'success', 'completed', 'workflow_dispatch'),
          ciRun(43105067257, '2026-11-11T21:40:09Z', 'failure', 'completed', 'workflow_dispatch'),
          ciRun(43098358997, '2026-11-11T20:50:14Z', '', 'queued')];
        const r = gate(['123', SHA, ...mode], { ci });
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
      });
      it(`${m}: refuses no ci.yml run (11)`, () => {
        expect(gate(['123', SHA, ...mode], { ci: [] }).status).toBe(11);
      });
      it(`${m}: refuses a newest run that is queued or in progress (14), naming it`, () => {
        for (const status of ['queued', 'in_progress', 'waiting']) {
          const r = gate(['123', SHA, ...mode], { ci: [...CI_GREEN, ciRun(99, '2026-11-12T01:00:00Z', '', status)] });
          expect(r.status).toBe(14);
          expect(r.stderr).toMatch(/99/);
          expect(r.merges).toEqual([]);
        }
      });
      it(`${m}: refuses a newest run that failed, was cancelled or skipped (15), whatever came before`, () => {
        for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out']) {
          const r = gate(['123', SHA, ...mode], { ci: [ciRun(99, '2026-11-12T01:00:00Z', conclusion), ...CI_GREEN] });
          expect(r.status).toBe(15);
          expect(r.stderr).toContain(conclusion);
          expect(r.merges).toEqual([]);
        }
      });
    }
    it('default: a `test` job from another workflow cannot stand in for CI', () => {
      const r = gate(['123', SHA], { ci: [], rollup: [cr('test', 'SUCCESS', 'COMPLETED', 'Other')] });
      expect(r.status).toBe(11);
      expect(r.merges).toEqual([]);
    });
    it("default: a draft PR (every check skipped, CI's run skipped) never passes", () => {
      const skipped = GREEN.map((c) => ({ ...c, conclusion: 'SKIPPED' }));
      expect(gate(['123', SHA], { rollup: skipped, ci: [ciRun(5, '2026-11-11T22:43:39Z', 'skipped')] }).status).toBe(15);
      expect(gate(['123', SHA], { rollup: skipped }).status).toBe(10);
    });
    it('--commit-checks: does not read the rollup', () => {
      const r = gate(['123', SHA, '--commit-checks'], { rollup: [] });
      expect(r.status).toBe(0);
      expect(r.calls.some((c) => c.includes('statusCheckRollup'))).toBe(false);
    });
  });

  describe('default mode: the rollup', () => {
    it('refuses an empty rollup', () => {
      const r = gate(['123', SHA], { rollup: [] });
      expect(r.status).toBe(7);
      expect(r.merges).toEqual([]);
    });

    it('refuses while one check is pending', () => {
      const r = gate(['123', SHA], { rollup: [...GREEN, cr('unit (2, UTC)', null, 'IN_PROGRESS')] });
      expect(r.status).toBe(8);
      expect(r.stderr).toMatch(/unit \(2, UTC\)/);
      expect(r.merges).toEqual([]);
    });

    it('refuses a pending or expected status context', () => {
      for (const state of ['PENDING', 'EXPECTED']) {
        expect(gate(['123', SHA], { rollup: [...GREEN, { __typename: 'StatusContext', context: 'ext', state }] }).status).toBe(8);
      }
    });

    it('refuses a status context in FAILURE or ERROR', () => {
      for (const state of ['FAILURE', 'ERROR']) {
        const r = gate(['123', SHA], { rollup: [...GREEN, { __typename: 'StatusContext', context: 'ext', state }] });
        expect(r.status).toBe(9);
        expect(r.stderr).toContain(`ext=${state}`);
      }
    });

    it('refuses every conclusion but SUCCESS and SKIPPED', () => {
      for (const c of ['FAILURE', 'NEUTRAL', 'CANCELLED', 'STALE', 'TIMED_OUT', 'ACTION_REQUIRED']) {
        const r = gate(['123', SHA], { rollup: [...GREEN, cr('checks', c)] });
        expect(r.status).toBe(9);
        expect(r.stderr).toContain(`checks=${c}`);
        expect(r.merges).toEqual([]);
      }
    });

    it('two entries of one name: any red one refuses, older or newer (every entry counts; re-run to replace it)', () => {
      const oldGreenNewRed = [...GREEN.filter((c) => c.name !== 'unit (3, UTC)'), cr('unit (3, UTC)'), cr('unit (3, UTC)', 'FAILURE')];
      const oldRedNewGreen = [...GREEN.filter((c) => c.name !== 'unit (3, UTC)'), cr('unit (3, UTC)', 'FAILURE'), cr('unit (3, UTC)')];
      expect(gate(['123', SHA], { rollup: oldGreenNewRed }).status).toBe(9);
      expect(gate(['123', SHA], { rollup: oldRedNewGreen }).status).toBe(9);
    });

    describe('advisory check ios-compile (Brad 2026-11-13: warns, never blocks)', () => {
      const ios = (c: string | null, s = 'COMPLETED') => cr('ios-compile', c, s, 'iOS compile');
      it('merges and warns when ios-compile failed', () => {
        const r = gate(['123', SHA], { rollup: [...GREEN, ios('FAILURE')] });
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
        expect(r.stderr).toContain('merge-gated: note: advisory check ios-compile is FAILURE; not blocking');
      });
      it('merges and warns while ios-compile is pending', () => {
        const r = gate(['123', SHA], { rollup: [...GREEN, ios(null, 'IN_PROGRESS')] });
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
        expect(r.stderr).toContain('advisory check ios-compile is IN_PROGRESS; not blocking');
      });
      it('says nothing when ios-compile is green', () => {
        const r = gate(['123', SHA], { rollup: [...GREEN, ios('SUCCESS')] });
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
        expect(r.stderr).not.toMatch(/advisory/);
      });
      it('a non-advisory failure still refuses beside a green ios-compile', () => {
        const r = gate(['123', SHA], { rollup: [...GREEN, ios('SUCCESS'), cr('checks', 'FAILURE')] });
        expect(r.status).toBe(9);
        expect(r.stderr).toContain('checks=FAILURE');
        expect(r.merges).toEqual([]);
      });
      it('only the exact name is advisory: a name that merely contains it still counts', () => {
        for (const name of ['ios-compile-extra', 'x ios-compile', 'iOS-compile', 'ios-compile ']) {
          const red = gate(['123', SHA], { rollup: [...GREEN, cr(name, 'FAILURE')] });
          expect(red.status).toBe(9);
          expect(red.merges).toEqual([]);
          expect(gate(['123', SHA], { rollup: [...GREEN, cr(name, null, 'IN_PROGRESS')] }).status).toBe(8);
        }
      });
      it('a check name with a newline cannot forge a note or a verdict line (R4)', () => {
        const forged = cr('evil\nadvisory check ios-compile is FAILURE; not blocking\r\nok', 'FAILURE');
        const r = gate(['123', SHA], { rollup: [...GREEN, forged] });
        expect(r.status).toBe(9);
        expect(r.merges).toEqual([]);
        expect(r.stderr).not.toMatch(/^merge-gated: note:/m);
      });
      it('an ios-compile alone is not a check: an otherwise empty rollup still refuses', () => {
        expect(gate(['123', SHA], { rollup: [ios('SUCCESS')] }).status).toBe(7);
      });
      it('a PR touching only non-build iOS files (docs, engine, scripts) keeps it advisory', () => {
        const paths = ['ios/architecture.md', 'ios/engine/cloud.ts', 'ios/scripts/sim-run.sh'];
        const files = { changedFiles: 3, files: paths.map((path) => ({ path })) };
        const r = gate(['123', SHA], { files, rollup: [...GREEN, ios(null, 'IN_PROGRESS')] }, { GIT_DIFF: paths.join('\n') });
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
        expect(r.stderr).toContain('advisory check ios-compile is IN_PROGRESS; not blocking');
      });
    });

    describe('US-64 AC55: android-compile only warns, on every PR', () => {
      const android = (c: string | null, s = 'COMPLETED') => cr('android-compile', c, s, 'Android compile');
      it.each([['FAILURE', android('FAILURE')], ['IN_PROGRESS', android(null, 'IN_PROGRESS')]])('merges and warns when it is %s', (word, check) => {
        const r = gate(['123', SHA], { rollup: [...GREEN, check] });
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
        expect(r.stderr).toContain(`advisory check android-compile is ${word}; not blocking`);
      });
      it('stays advisory on a PR that needs ios-compile, which still counts', () => {
        const files = { changedFiles: 1, files: [{ path: 'ios/HealthRoadmap/App/RootView.swift' }] };
        const env = { GIT_DIFF: 'ios/HealthRoadmap/App/RootView.swift' };
        const ios = (c: string) => cr('ios-compile', c, 'COMPLETED', 'iOS compile');
        expect(gate(['123', SHA], { files, rollup: [...GREEN, ios('SUCCESS'), android('FAILURE')] }, env).status).toBe(0);
        expect(gate(['123', SHA], { files, rollup: [...GREEN, ios('FAILURE'), android('SUCCESS')] }, env).status).toBe(9);
      });
      it('a name that only contains it still counts, and alone it is no check', () => {
        expect(gate(['123', SHA], { rollup: [...GREEN, cr('android-compile-extra', 'FAILURE')] }).status).toBe(9);
        expect(gate(['123', SHA], { rollup: [android('SUCCESS')] }).status).toBe(7);
      });
    });
    describe('US-64 AC43: ios-compile is required when the PR changes what it builds (2026-11-27)', () => {
      const ios = (c: string | null, s = 'COMPLETED') => cr('ios-compile', c, s, 'iOS compile');
      const swift = (path = 'ios/HealthRoadmapTests/FooTests.swift') =>
        [{ files: { changedFiles: 1, files: [{ path }] } }, { GIT_DIFF: path }] as const;
      it('refuses (8) while it is in progress, saying why it is required', () => {
        const [fx, env] = swift();
        const r = gate(['123', SHA], { ...fx, rollup: [...GREEN, ios(null, 'IN_PROGRESS')] }, env);
        expect(r.status).toBe(8);
        expect(r.stderr).toContain('merge-gated: refused: still running: ios-compile');
        expect(r.stderr).toContain('PR 123 changes iOS build files, so ios-compile is required');
        expect(r.stderr).not.toMatch(/advisory/);
        expect(r.merges).toEqual([]);
      });
      it('refuses (9) when it failed', () => {
        const [fx, env] = swift();
        const r = gate(['123', SHA], { ...fx, rollup: [...GREEN, ios('FAILURE')] }, env);
        expect(r.status).toBe(9);
        expect(r.stderr).toContain('not green: ios-compile=FAILURE');
        expect(r.merges).toEqual([]);
      });
      it('refuses (8) when it has not reported at all', () => {
        const [fx, env] = swift();
        const r = gate(['123', SHA], { ...fx, rollup: GREEN }, env);
        expect(r.status).toBe(8);
        expect(r.stderr).toContain('ios-compile has not reported; its workflow may not have started');
        expect(r.stderr).toContain('case-sensitive');
        expect(r.stderr).toContain('300 files');
        expect(r.stderr).toContain('gh workflow run ios-compile.yml');
        expect(r.merges).toEqual([]);
      });
      it('merges when it succeeded', () => {
        const [fx, env] = swift();
        const r = gate(['123', SHA], { ...fx, rollup: [...GREEN, ios('SUCCESS')] }, env);
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
      });
      it("judges git's path list, so a Swift file renamed away still counts", () => {
        const files = { changedFiles: 1, files: [{ path: 'docs/old.md' }] };
        const r = gate(['123', SHA], { files, rollup: [...GREEN, ios(null, 'QUEUED')] }, { GIT_DIFF: 'docs/old.md\nios/HealthRoadmap/Old.swift' });
        expect(r.status).toBe(8);
      });
      describe('--commit-checks reads the newest ios-compile.yml run on the sha instead of the rollup', () => {
        const run = (databaseId: number, createdAt: string, conclusion: string | null = 'success', status = 'completed') =>
          ({ databaseId, status, conclusion, createdAt });
        const cc = (ios: unknown[]) => { const [fx, env] = swift(); return gate(['123', SHA, '--commit-checks'], { ...fx, ios }, env); };
        it('no run refuses (8) with the never-started remedy', () => {
          const r = cc([]);
          expect(r.status).toBe(8);
          expect(r.stderr).toContain('no ios-compile run on this sha; its workflow may not have started');
          expect(r.merges).toEqual([]);
        });
        it('a running newest run refuses (8), a failed one (9), even over an older green one', () => {
          const old = run(11, '2026-11-27T01:00:00Z');
          const running = cc([old, run(12, '2026-11-27T02:00:00Z', null, 'in_progress')]);
          expect(running.status).toBe(8);
          expect(running.stderr).toContain('the newest ios-compile run 12 is in_progress');
          const red = cc([old, run(12, '2026-11-27T02:00:00Z', 'failure')]);
          expect(red.status).toBe(9);
          expect(red.stderr).toContain('the newest ios-compile run 12 ended failure');
          expect([...running.merges, ...red.merges]).toEqual([]);
        });
        it('a green newest run merges', () => {
          const r = cc([run(11, '2026-11-27T01:00:00Z', 'failure'), run(12, '2026-11-27T02:00:00Z')]);
          expect(r.status).toBe(0);
          expect(r.merges).toEqual([MERGE_ARGV]);
        });
        it('a PR outside the rule never reads ios-compile runs', () => {
          const r = gate(['123', SHA, '--commit-checks']);
          expect(r.status).toBe(0);
          expect(r.calls.some((c) => c.join(' ').includes('ios-compile.yml'))).toBe(false);
        });
      });
      it('a PR changing the ios-compile workflow refuses (19) with a note, whatever the check says', () => {
        const path = '.github/workflows/ios-compile.yml';
        const files = { changedFiles: 2, files: [{ path }, { path: 'ios/HealthRoadmap/A.swift' }] };
        for (const mode of [[], ['--commit-checks']]) {
          const r = gate(['123', SHA, ...mode], { files, rollup: [...GREEN, ios('SUCCESS')] }, { GIT_DIFF: `${path}\nios/HealthRoadmap/A.swift` });
          expect(r.status).toBe(19);
          expect(r.stderr).toContain('its ios-compile result came from the PR\'s own workflow');
          expect(r.stderr).toContain('the owner reviews that diff and merges this PR by hand');
          expect(r.merges).toEqual([]);
        }
      });
    });

    describe('US-64 AC43: tools/ios-compile-paths.sh, the one path rule', () => {
      const RULE = join(dirname(SCRIPT), 'ios-compile-paths.sh');
      const rule = (paths: string[]) => spawnSync('sh', ['-c', '. "$0"; ios_compile_paths', RULE], { input: paths.join('\n') + '\n' }).status;
      it('needs ios-compile for each input the job builds', () => {
        for (const p of ['ios/HealthRoadmapTests/FooTests.swift', 'ios/HealthRoadmap/App.swift', 'ios/HealthRoadmapUITests/U.swift',
          'ios/HealthRoadmap.xcodeproj/project.pbxproj', 'ios/HealthRoadmap/Assets.xcassets/Contents.json',
          'ios/HealthRoadmap/PrivacyInfo.xcprivacy', 'ios/HealthRoadmap-Info.plist', 'ios/HealthRoadmap.entitlements',
          'ios/Other/Loose.swift', 'IOS/HealthRoadmap/App.SWIFT']) expect(rule(['docs/a.md', p]), p).toBe(0);
      });
      it('leaves it advisory for everything else, iOS docs, engine and scripts included', () => {
        expect(rule(['ios/architecture.md', 'ios/CLAUDE.md', 'ios/engine/cloud.ts', 'ios/scripts/sim-run.sh', 'ios/engine-floor.json',
          'tools/wait-run.sh', 'docs/HealthRoadmap.swift.md', 'x/ios/HealthRoadmap/App.swift', 'ios/HealthRoadmapX/a.txt'])).toBe(1);
        expect(rule([])).toBe(1);
      });
      it('fails closed: a line holding \\001 (a control character in a path) counts as required', () => {
        expect(rule(['docs/a.md', 'docs/b\u0001c.md'])).toBe(0);
      });
    });

    it('refuses when no check is named exactly test', () => {
      const r = gate(['123', SHA], { rollup: GREEN.filter((c) => c.name !== 'test').concat(cr('tests')) });
      expect(r.status).toBe(10);
      expect(r.merges).toEqual([]);
    });
  });

  describe('US-64 AC35 stop the line: the newest completed ci.yml run on main', () => {
    it('refuses (18) when it failed, timed out or failed to start, naming the run and its conclusion', () => {
      for (const conclusion of ['failure', 'timed_out', 'startup_failure']) {
        const r = gate(['123', SHA], { main: [mainRun(77, '2026-11-13T05:00:00Z', conclusion), ...MAIN_GREEN] });
        expect(r.status).toBe(18);
        expect(r.stderr).toContain('https://github.com/o/r/actions/runs/77');
        expect(r.stderr).toContain(conclusion);
        expect(r.stderr).toContain('main must be fixed first');
        expect(r.stderr).not.toContain('fix-main');
        expect(r.merges).toEqual([]);
      }
    });
    it('reads main runs of every status and every event but pull_request', () => {
      const call = gate(['123', SHA]).calls.find((c) => c.join(' ').includes('--branch main'))!;
      expect(call.join(' ')).toContain('run list --workflow ci.yml --branch main --limit 20');
      expect(call.join(' ')).not.toContain('--status');
      for (const event of ['schedule', 'workflow_dispatch']) {
        expect(gate(['123', SHA], { main: [mainRun(77, '2026-11-13T05:00:00Z', 'failure', event), ...MAIN_GREEN] }).status).toBe(18);
      }
    });
    it('judges only the newest by createdAt: an older red run under a newer green one passes', () => {
      const runs = [mainRun(76, '2026-11-13T01:00:00Z', 'failure'), mainRun(77, '2026-11-13T05:00:00Z')];
      expect(gate(['123', SHA], { main: runs }).status).toBe(0);
      expect(gate(['123', SHA], { main: [...runs].reverse() }).status).toBe(0);
    });
    it('passes on a green or skipped newest run (only failure, timed_out and startup_failure are red)', () => {
      for (const conclusion of ['success', 'skipped']) {
        const r = gate(['123', SHA], { main: [mainRun(77, '2026-11-13T05:00:00Z', conclusion), mainRun(76, '2026-11-13T01:00:00Z', 'failure')] });
        expect(r.status).toBe(0);
        expect(r.merges).toEqual([MERGE_ARGV]);
      }
    });
    it('a red pull_request run on a branch named main (a fork) is not main', () => {
      expect(gate(['123', SHA], { main: [mainRun(78, '2026-11-13T06:00:00Z', 'failure', 'pull_request'), ...MAIN_GREEN] }).status).toBe(0);
    });
    it('R1: a newest run that is a re-run (attempt 2 or later) still queued or in progress is still red (18)', () => {
      for (const status of ['in_progress', 'queued']) {
        const r = gate(['123', SHA], { main: [mainRun(77, '2026-11-13T05:00:00Z', null, 'push', status, 2), ...MAIN_GREEN] });
        expect(r.status).toBe(18);
        expect(r.stderr).toContain('https://github.com/o/r/actions/runs/77');
        expect(r.merges).toEqual([]);
      }
      // A first attempt still running is not judged: the newest completed run is.
      expect(gate(['123', SHA], { main: [mainRun(77, '2026-11-13T05:00:00Z', null, 'push', 'in_progress', 1), ...MAIN_GREEN] }).status).toBe(0);
    });
    it('R1: a cancelled newest run does not hide an older red one (18), and passes over an older green one', () => {
      const cancelled = mainRun(78, '2026-11-13T06:00:00Z', 'cancelled');
      const r = gate(['123', SHA], { main: [cancelled, mainRun(77, '2026-11-13T05:00:00Z', 'failure')] });
      expect(r.status).toBe(18);
      expect(r.stderr).toContain('actions/runs/77 ended failure');
      expect(gate(['123', SHA], { main: [cancelled, mainRun(77, '2026-11-13T05:00:00Z')] }).status).toBe(0);
      expect(gate(['123', SHA], { main: [cancelled] }).status).toBe(4);
    });
    it('a PR labelled exactly fix-main merges on a red main, with a note naming the run', () => {
      const red = [mainRun(77, '2026-11-13T05:00:00Z', 'failure')];
      const r = gate(['123', SHA], { main: red, labels: [{ name: 'hold' }, { name: 'fix-main' }] });
      expect(r.status).toBe(0);
      expect(r.merges).toEqual([MERGE_ARGV]);
      expect(r.stderr).toMatch(/merge-gated: note: main is red .*actions\/runs\/77 ended failure.*carries fix-main/);
      expect(gate(['123', SHA], { main: red, labels: [{ name: 'fix-main-later' }] }).status).toBe(18);
    });
    it('a fix-main pass posts exactly one fixed PR comment holding the run id and nothing taken from GitHub', () => {
      const red = [mainRun(77, '2026-11-13T05:00:00Z', 'failure')];
      const r = gate(['123', SHA], { main: red, labels: [{ name: 'fix-main' }], rollup: [...GREEN, cr('ios-compile', 'FAILURE', 'COMPLETED', 'iOS compile')] });
      expect(r.status).toBe(0);
      const posts = r.calls.filter((c) => c[0] === 'pr' && c[1] === 'comment');
      expect(posts).toHaveLength(1);
      expect(posts[0].slice(0, 4)).toEqual(['pr', 'comment', '123', '--body']);
      const body = posts[0][4];
      expect(body).toContain('77');
      for (const outside of ['https://', 'github.com', 'unit (', 'review', 'ios-compile', 'failure']) expect(body).not.toContain(outside);
      expect(r.calls.indexOf(posts[0])).toBeLessThan(r.calls.indexOf(r.merges[0]));
      expect(gate(['123', SHA]).calls.some((c) => c[0] === 'pr' && c[1] === 'comment')).toBe(false);
    });
    it('a failed comment post still merges, with a note on stderr', () => {
      const red = [mainRun(77, '2026-11-13T05:00:00Z', 'failure')];
      const r = gate(['123', SHA], { main: red, labels: [{ name: 'fix-main' }] }, { GH_FAIL: 'pr comment' });
      expect(r.status).toBe(0);
      expect(r.merges).toEqual([MERGE_ARGV]);
      expect(r.stderr).toMatch(/merge-gated: note: .*comment.*failed/);
    });
    describe('T-14: re-runs of older runs, the fix-main comment, the run-list limit', () => {
      const rerun = (id: number, createdAt: string, status = 'in_progress') => mainRun(id, createdAt, null, 'push', status, 2);
      it('(a) a re-run of an older run, still going under a newer first attempt (running or cancelled), is red (18)', () => {
        const green = mainRun(70, '2026-11-13T01:00:00Z');
        for (const newer of [mainRun(79, '2026-11-13T06:00:00Z', null, 'push', 'in_progress'), mainRun(79, '2026-11-13T06:00:00Z', 'cancelled')]) {
          for (const status of ['in_progress', 'queued']) {
            const r = gate(['123', SHA], { main: [newer, rerun(77, '2026-11-13T05:00:00Z', status), green] });
            expect(r.status).toBe(18);
            expect(r.stderr).toContain('https://github.com/o/r/actions/runs/77');
            expect(r.stderr).toContain('re-run (attempt 2)');
            expect(r.merges).toEqual([]);
          }
        }
      });
      it('(a) a re-run created at the same moment as the judged run counts; one older than the judged run does not', () => {
        const judged = mainRun(80, '2026-11-13T05:00:00Z');
        expect(gate(['123', SHA], { main: [judged, rerun(77, '2026-11-13T05:00:00Z')] }).status).toBe(18);
        expect(gate(['123', SHA], { main: [judged, rerun(77, '2026-11-13T04:00:00Z')] }).status).toBe(0);
      });
      it('(b) the fix-main comment says re-running for a re-run and red for a red run', () => {
        const fix = { labels: [{ name: 'fix-main' }] };
        const body = (main: unknown[]) => {
          const r = gate(['123', SHA], { main, ...fix });
          expect(r.status).toBe(0);
          return r.calls.find((c) => c[0] === 'pr' && c[1] === 'comment')![4];
        };
        const re = body([rerun(77, '2026-11-13T05:00:00Z'), ...MAIN_GREEN]);
        expect(re).toContain('re-running (run 77)');
        expect(re).not.toMatch(/\bred\b/);
        const red = body([mainRun(77, '2026-11-13T05:00:00Z', 'failure')]);
        expect(red).toContain('red (run 77)');
        expect(red).not.toContain('re-running');
      });
      it('(c) 20 newer fork pull_request runs on a branch named main do not hide main\'s own runs', () => {
        const forks = Array.from({ length: 20 }, (_, i) => mainRun(900 + i, `2026-11-13T10:${String(i).padStart(2, '0')}:00Z`, 'failure', 'pull_request'));
        const ok = gate(['123', SHA], { main: [...forks, ...MAIN_GREEN] });
        expect(ok.status).toBe(0);
        expect(ok.merges).toEqual([MERGE_ARGV]);
        for (const event of ['push', 'schedule', 'workflow_dispatch']) {
          const r = gate(['123', SHA], { main: [...forks, mainRun(77, '2026-11-13T05:00:00Z', 'failure', event)] });
          expect(r.status).toBe(18);
          expect(r.stderr).toContain('actions/runs/77 ended failure');
        }
        // Only pull_request runs: still nothing to judge (4).
        expect(gate(['123', SHA], { main: forks }).status).toBe(4);
      });
      it('(c) a run of another event still counts, through the unfiltered list', () => {
        expect(gate(['123', SHA], { main: [mainRun(77, '2026-11-13T05:00:00Z', 'failure', 'merge_group'), ...MAIN_GREEN] }).status).toBe(18);
      });
    });
    it('refuses 4 when gh fails or main has no completed run to judge', () => {
      const red = [mainRun(77, '2026-11-13T05:00:00Z', 'failure')];
      expect(gate(['123', SHA], {}, { GH_FAIL: '--branch main' }).status).toBe(4);
      expect(gate(['123', SHA], { main: red }, { GH_FAIL: 'labels' }).status).toBe(4);
      expect(gate(['123', SHA], { main: [] }).status).toBe(4);
      expect(gate(['123', SHA], { main: [mainRun(78, '2026-11-13T06:00:00Z', 'success', 'pull_request')] }).status).toBe(4);
    });
  });

  describe("US-64 AC35 staleness: main has moved since the PR's merge base", () => {
    it('notes how many commits main has moved, on stderr, and still merges', () => {
      const r = gate(['123', SHA], {}, { GIT_BEHIND: '7' });
      expect(r.status).toBe(0);
      expect(r.merges).toEqual([MERGE_ARGV]);
      expect(r.stderr).toContain("merge-gated: note: main has moved 7 commits since this PR's merge base; CI may have tested an older main");
      const rl = r.gits.find((c) => c[1] === 'rev-list')!;
      expect(rl.filter((_, i) => i % 2)).toEqual(['rev-list', '--count', `${'b'.repeat(40)}..refs/remotes/origin/main`]);
    });
    it('a failed git rev-list gives no note, and the merge proceeds', () => {
      const r = gate(['123', SHA], {}, { GIT_REVLIST_FAIL: '1', GIT_BEHIND: '7' });
      expect(r.status).toBe(0);
      expect(r.merges).toEqual([MERGE_ARGV]);
      expect(r.stderr).not.toMatch(/has moved/);
    });
    it('says commit for one, and nothing when main has not moved', () => {
      expect(gate(['123', SHA], {}, { GIT_BEHIND: '1' }).stderr).toContain('main has moved 1 commit since');
      expect(gate(['123', SHA]).stderr).not.toMatch(/has moved/);
    });
  });

  describe('Deploy', () => {
    it('refuses while a Deploy run is in any unfinished status', () => {
      for (const status of ['in_progress', 'queued', 'pending', 'waiting', 'requested']) {
        const r = gate(['123', SHA], { runs: [{ databaseId: 77, status }, { databaseId: 1, status: 'completed' }] });
        expect(r.status).toBe(12);
        expect(r.stderr).toMatch(/77/);
        expect(r.merges).toEqual([]);
      }
    });

    it('a Deploy run that moves on between the status reads is still caught (Codex re-check)', () => {
      // Pending in the first status-filtered reads, in_progress after: the old per-status order missed it.
      for (const k of [1, 2, 3, 4, 5]) {
        const r = gate(['123', SHA], { runs: [{ databaseId: 77, status: 'pending' }, { databaseId: 1, status: 'completed' }] }, { FLIP: `77:${k}` });
        expect(r.status).toBe(12);
        expect(r.merges).toEqual([]);
      }
    });

    it('one unfiltered snapshot of the newest 100 Deploy runs comes first', () => {
      const r = gate(['123', SHA], { runs: [{ databaseId: 77, status: 'in_progress' }] });
      expect(r.status).toBe(12);
      const first = r.calls.find((c) => c.includes('deploy.yml'));
      expect(first).not.toContain('--status');
      expect(first?.join(' ')).toContain('--limit 100');
    });

    it('a flipping Deploy run older than the newest 100 is caught by the per-status reads, run twice', () => {
      const done = Array.from({ length: 100 }, (_, i) => ({ databaseId: 1000 - i, status: 'completed' }));
      for (const k of [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]) {
        const r = gate(['123', SHA], { runs: [...done, { databaseId: 77, status: 'pending' }] }, { FLIP: `77:${k}` });
        expect(r.status).toBe(12);
        expect(r.merges).toEqual([]);
      }
    });

    it('finds an in-progress Deploy behind more than 20 newer finished runs', () => {
      const done = Array.from({ length: 25 }, (_, i) => ({ databaseId: 1000 - i, status: 'completed' }));
      const r = gate(['123', SHA], { runs: [...done, { databaseId: 77, status: 'in_progress' }] });
      expect(r.status).toBe(12);
      expect(r.stderr).toMatch(/77 in_progress/);
      expect(r.merges).toEqual([]);
    });
  });

  it('refuses on any gh failure, at every step', () => {
    for (const step of ['state,headRefOid', 'changedFiles', 'pulls/123/files', 'ci.yml', 'statusCheckRollup', 'deploy.yml']) {
      const r = gate(['123', SHA], {}, { GH_FAIL: step });
      expect(r.status).toBe(4);
      expect(r.merges).toEqual([]);
    }
  });

  it('refuses an unparsable answer', () => {
    const r = gate(['123', SHA], { pr: { state: 'OPEN' } });
    expect(r.status).toBe(4);
    expect(r.merges).toEqual([]);
  });

  // A call cut at 1 s ends the gate in about a second; a hung one left to run takes the stub's 30 s. The 15 s
  // bound leaves a loaded machine room (lead TA-3).
  it('a gh that ignores ALRM and TERM is killed at the timeout: refuses 4 in about a second, never merges', () => {
    const t = Date.now();
    const r = gate(['123', SHA], {}, { GH_HANG: 'state,headRefOid', MERGE_GATED_GH_TIMEOUT: '1' });
    expect(r.status).toBe(4);
    expect(Date.now() - t).toBeLessThan(15_000);
    expect(r.merges).toEqual([]);
  });

  it('a zero, empty or non-numeric MERGE_GATED_GH_TIMEOUT falls back to 60 s, never disables the limit', () => {
    for (const [v, want] of [['abc', '60'], ['0', '60'], ['', '60'], ['-5', '60'], ['1x', '60'], ['5', '5']]) {
      const parent = join(S, `parent-${Math.random()}`);
      expect(gate(['123', SHA], {}, { MERGE_GATED_GH_TIMEOUT: v, GH_PARENT: parent }).status).toBe(0);
      expect(readFileSync(parent, 'utf8')).toMatch(new RegExp(` ${want} gh pr view 123 `));
    }
  });

  it('a merge that hangs is killed at the timeout: exit 13, outcome unknown', () => {
    const t = Date.now();
    const r = gate(['123', SHA], {}, { GH_HANG: 'pr merge', MERGE_GATED_GH_TIMEOUT: '1' });
    expect(r.status).toBe(13);
    expect(Date.now() - t).toBeLessThan(15_000);
    expect(r.stderr).toMatch(/timed out.*outcome is unknown: check the PR/);
  });

  it('reports a failed merge call with its own exit code', () => {
    const r = gate(['123', SHA], {}, { MERGE_RC: '1' });
    expect(r.status).toBe(13);
    expect(r.merges).toEqual([MERGE_ARGV]);
  });
});
