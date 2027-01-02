/**
 * US-64 AC26: tools/wait-run.sh waits for a run or a PR's checks and exits by the verdict. A stub `gh` and `curl`
 * on PATH play GitHub and the live app: the first status poll answers "in progress", later ones "done". A stub
 * `sleep` and `date` share a fake clock, so the 15 s floor, the backoff and the rate-limit sleep run instantly.
 */
import { describe, it, expect, beforeAll, afterAll, onTestFinished } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'wait-run.sh');
let S: string;

beforeAll(() => {
  S = mkdtempSync(join(tmpdir(), 'wait-run-'));
  // Each status poll bumps a counter: polls before DONE_AT (default 2) are pending, later ones finished. Every
  // call is logged, so a test can count gh calls per poll.
  writeFileSync(join(S, 'gh'), `#!/bin/sh
echo "$*" | tr "\\n" " " >> "$STATE.calls"; echo >> "$STATE.calls"
[ -n "\${GH_FAIL:-}" ] && exit 1
[ -n "\${GH_SLEEP:-}" ] && exec /bin/sleep "$GH_SLEEP" # one process, as the real gh is
# Like Go's gh: deaf to ALRM and TERM, so only a SIGKILL ends it.
[ -n "\${GH_HANG:-}" ] && { trap '' ALRM TERM; exec /bin/sleep 30; }
n=$(cat "$STATE" 2>/dev/null || echo 0)
# Poll and rate-limit calls answer with fixture JSON, run through the script's own --jq filter as gh would.
jqf=; prev=
for a in "$@"; do [ "$prev" = --jq ] && jqf=$a; prev=$a; done
json() { printf '%s\\n' "$1" | jq -r "$jqf"; }
poll_n() { n=$((n+1)); echo $n > "$STATE"; [ "$n" = "\${FAIL_AT:-}" ] && exit 1; [ $n -ge "\${DONE_AT:-2}" ]; }
# The second budget read runs inside the EXIT trap.
case "$*" in *rate_limit*graphql=*) if [ -n "\${BLOCK_END_BUDGET:-}" ]; then
  if [ -e "$STATE.budget1" ]; then echo budget >&3; read -r release <&4 || :
  else : > "$STATE.budget1"; fi; fi ;; esac
case "$*" in
  # The PR's files (US-64 AC43): PR_FILES, a JSON array of {filename}; none by default.
  *"/pulls/"*"/files"*) [ -n "\${FILES_FAIL:-}" ] && exit 1; json "\${PR_FILES:-[]}" ;;
  *rate_limit*) [ -n "\${RL_FAIL:-}" ] && exit 1; json "{\\"resources\\":{\\"core\\":{\\"remaining\\":\${RL_CORE:-4000},\\"reset\\":\${RL_RESET:-0}},\\"graphql\\":{\\"remaining\\":\${RL_GQL:-4000},\\"reset\\":\${RL_RESET:-0}}}}" ;;
  *"conclusion,headSha,jobs"*) [ -n "\${JOBS_FAIL:-}" ] && exit 1; [ -n "\${JOBS:-}" ] && { json "$JOBS"; exit; }; printf 'conclusion=%b\\n' "$CONCLUSION"; echo "head=abc123"; echo "job deploy=$CONCLUSION" ;;
  *statusCheckRollup*) pend='[{"__typename":"CheckRun","name":"t","workflowName":"CI","status":"IN_PROGRESS","conclusion":""}]'
    [ -n "\${ROLLUP:-}" ] && pend=$ROLLUP
    # MERGE_SEQ: one mergeability per poll, '|'-separated; the last repeats. An entry may name its own rollup.
    if [ -n "\${MERGE_SEQ:-}" ]; then rest=$MERGE_SEQ; i=$((n+1))
      while [ $i -gt 1 ]; do case $rest in *'|'*) rest=\${rest#*|} ;; esac; i=$((i-1)); done; MERGE=\${rest%%|*}; fi
    if poll_n && [ -z "\${MERGE:-}" ]; then pend='[{"name":"t","status":"COMPLETED","conclusion":"SUCCESS"}]'; fi
    head=abc123; [ -z "\${VIEW_FAIL:-}" ] || head=
    json "{\\"headRefOid\\":\\"$head\\",\\"state\\":\\"OPEN\\",\\"mergeable\\":\\"MERGEABLE\\",\\"mergeStateStatus\\":\\"CLEAN\\",\\"statusCheckRollup\\":$pend\${MERGE:+,$MERGE}}" ;;
  # After the rollup case: its filter names the runs path too.
  *actions/runs/*) if poll_n; then json "{\\"status\\":\\"completed\\",\\"head_sha\\":\\"def456\\",\\"conclusion\\":\\"\${RUN_CONCLUSION:-success}\\"}"; else json "{\\"status\\":\\"\${RUN_STATUS:-in_progress}\\"}"; fi ;;
  *"pass="*) [ -n "\${CHECKS_FAIL:-}" ] && exit 1
    c='{"name":"checks","bucket":"pass"},{"name":"test","bucket":"pass"},{"name":"unit (1, UTC)","bucket":"pass"}'
    [ "$FAILS" = 0 ] || c="$c,{\\"name\\":\\"\${FAILNAME:-test}\\",\\"bucket\\":\\"fail\\"}"
    # CHECKS_UNTIL: the first that many checks reads answer CHECKS, later ones the default (a check appears).
    k=$(cat "$STATE.ck" 2>/dev/null || echo 0); k=$((k+1)); echo $k > "$STATE.ck"
    [ -n "\${CHECKS_UNTIL:-}" ] && [ $k -gt "$CHECKS_UNTIL" ] && CHECKS=
    json "\${CHECKS:-[$c]}" ;;
esac
`);
  // The fake clock starts at 1,000,000 s; each sleep logs its length and moves the clock on.
  writeFileSync(join(S, 'date'), `#!/bin/sh
[ "$1" = +%s ] || exec /bin/date "$@"
cat "$STATE.clock" 2>/dev/null || echo 1000000
`);
  writeFileSync(join(S, 'sleep'), `#!/bin/sh
echo "$1" >> "$STATE.sleeps"
if [ -n "\${BLOCK_SLEEP:-}" ]; then echo sleep >&3; read -r release <&4; exit 0; fi
t=$(cat "$STATE.clock" 2>/dev/null || echo 1000000); echo $((t + $1)) > "$STATE.clock"
`);
  chmodSync(join(S, 'date'), 0o755);
  chmodSync(join(S, 'sleep'), 0o755);
  writeFileSync(join(S, 'curl'), '#!/bin/sh\nprintf "%s" "$HEALTH"\n');
  chmodSync(join(S, 'gh'), 0o755);
  chmodSync(join(S, 'curl'), 0o755);
});
afterAll(() => rmSync(S, { recursive: true, force: true }));

function envFor(state: string, env: Record<string, string>) {
  const base = { ...process.env };
  delete base.WAIT_RUN_INTERVAL;
  delete base.WAIT_RUN_MAX_MIN;
  return { ...base, PATH: `${S}:${process.env.PATH}`, STATE: state,
    CONCLUSION: 'success', HEALTH: '200', FAILS: '0', ...env };
}

// The stubs make a run a pure function of its args and env, so a case several tests check runs once. Not the
// timed hung-gh cases: their tests measure the run itself.
const ran = new Map<string, ReturnType<typeof runOnce>>();
function run(args: string[], env: Record<string, string> = {}) {
  if ('GH_SLEEP' in env || 'GH_HANG' in env) return runOnce(args, env);
  const key = JSON.stringify([args, env]);
  if (!ran.has(key)) ran.set(key, runOnce(args, env));
  return ran.get(key)!;
}
function runOnce(args: string[], env: Record<string, string>) {
  const state = join(S, `state-${Math.random()}`);
  const r = spawnSync('sh', [SCRIPT, ...args], { encoding: 'utf8', env: envFor(state, env) });
  const lines = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean) : []);
  return { ...r, sleeps: lines(`${state}.sleeps`).map(Number), calls: lines(`${state}.calls`) };
}

// The in-loop rate-limit reads, not the budget lines printed at start and end (those name both budgets).
const loopRateReads = (calls: string[]) => calls.filter((c) => c.includes('rate_limit') && !c.includes('graphql=')).length;
// Everything stdout printed before its last line, the JSON status line.
const beforeStatus = (out: string) => out.split('\n').filter(Boolean).slice(0, -1).map((l) => `${l}\n`).join('');
const statusLines = (out: string) => out.split('\n').filter((l) => l.startsWith('{"wait_run"'));
const status = (out: string) => JSON.parse(out.trimEnd().split('\n').at(-1) ?? '');
const START = 'GitHub budget at start: core=4000 graphql=4000';
const END = 'GitHub budget at end: core=4000 graphql=4000';

describe('wait-run.sh (US-64 AC26)', () => {
  it('US-64 AC26: prints the GitHub budget left at start and end on stderr, on success, failure and give-up', () => {
    for (const r of [
      run(['deploy', '123']),
      run(['pr', '42'], { FAILS: '1' }),
      run(['deploy', '123'], { WAIT_RUN_MAX_MIN: '0' }),
    ]) {
      const lines = r.stderr.split('\n');
      expect(lines[0]).toBe(START);
      expect(lines.filter(Boolean).at(-1)).toBe(END);
    }
  });
  it.each(['success', 'failure', 'cancelled'])('run waits for completion and reports %s without a deploy check', (conclusion) => {
    const r = run(['run', '42'], { RUN_CONCLUSION: conclusion, HEALTH: '503' });
    expect(r.sleeps).toEqual([20]);
    expect(r.calls.filter((c) => c.includes('actions/runs/42'))).toHaveLength(2);
    expect(r.status).toBe(conclusion === 'success' ? 0 : 1);
    expect(JSON.parse(r.stdout)).toEqual({
      wait_run: conclusion === 'success' ? 'success' : 'checks_failed', run: 42, sha: 'def456', detail: `conclusion=${conclusion}`,
    });
  });

  it('US-64 AC26: a usage error exits 2 before any budget read', () => {
    const r = run(['watch', '1']);
    expect(r.status).toBe(2);
    expect(r.calls).toEqual([]);
    expect(r.stderr).not.toContain('GitHub budget');
  });
  it('US-64 AC26: a failed budget read prints nothing and never changes the exit code', () => {
    const ok = run(['deploy', '123'], { RL_FAIL: '1' });
    expect(ok.status).toBe(0);
    expect(ok.stderr).not.toContain('GitHub budget');
    expect(run(['pr', '42'], { RL_FAIL: '1', FAILS: '1' }).status).toBe(1);
    expect(run(['deploy', '123'], { RL_FAIL: '1', WAIT_RUN_MAX_MIN: '0' }).status).toBe(3);
  });
  it('deploy: waits past "in progress", prints the verdict and exits 0 on success with healthz 200', () => {
    const r = run(['deploy', '123']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('conclusion=success');
    expect(r.stdout).toContain('head=abc123');
    expect(r.stdout).toContain('job deploy=success');
    expect(r.stdout).toContain('healthz=200');
  });
  it('deploy: exits 1 on a failed run, and on a healthz that is not 200', () => {
    expect(run(['deploy', '123'], { CONCLUSION: 'failure' }).status).toBe(1);
    expect(run(['deploy', '123'], { HEALTH: '503' }).status).toBe(1);
  });
  it('pr: waits past pending checks, then prints counts, head and mergeability', () => {
    const r = run(['pr', '42']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('pass=3 fail=0');
    expect(r.stdout).toContain('mergeable=MERGEABLE');
  });
  it('pr: exits 1 and names the failed check', () => {
    const r = run(['pr', '42'], { FAILS: '1' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('failed: test');
  });
  it('US-64 AC26: pr: a draft PR (every check SKIPPED) is not a pass: no successful test check exits 1', () => {
    const skipped = JSON.stringify(['review', 'checks', 'unit (1, UTC)', 'test'].map((name) => ({ name, bucket: 'skipping' })));
    const r = run(['pr', '42'], { CHECKS: skipped });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('no successful test check (a draft PR? mark it ready: gh pr ready 42)');
    const noTest = JSON.stringify([{ name: 'checks', bucket: 'pass' }, { name: 'tests', bucket: 'pass' }]);
    expect(run(['pr', '42'], { CHECKS: noTest }).status).toBe(1);
  });
  it('gives up with exit 3 after 10 gh errors in a row, never hangs', () => {
    expect(run(['deploy', '123'], { GH_FAIL: '1' }).status).toBe(3);
    expect(run(['pr', '42'], { GH_FAIL: '1' }).status).toBe(3);
  });
  it('exits 1 when a final read fails, never a silent success', () => {
    expect(run(['deploy', '123'], { JOBS_FAIL: '1' }).status).toBe(1);
    expect(run(['pr', '42'], { VIEW_FAIL: '1' }).status).toBe(1);
  });
  it('a failing checks read after the wait still gives up at the time limit (Codex re-check R1)', () => {
    expect(run(['pr', '42'], { CHECKS_FAIL: '1', WAIT_RUN_MAX_MIN: '0' }).status).toBe(3);
  });
  describe('US-64 AC26: pr: ios-compile is advisory (exact name, Brad 2026-11-13)', () => {
    const green = [{ name: 'checks', bucket: 'pass' }, { name: 'test', bucket: 'pass' }];
    const cr = (name: string, status: string, conclusion = '') => ({ __typename: 'CheckRun', name, workflowName: 'W', status, conclusion });
    it('a pending ios-compile is not waited on: success, with a note', () => {
      const ROLLUP = JSON.stringify([cr('test', 'COMPLETED', 'SUCCESS'), cr('ios-compile', 'IN_PROGRESS')]);
      const r = run(['pr', '42'], { ROLLUP, CHECKS: JSON.stringify([...green, { name: 'ios-compile', bucket: 'pending' }]) });
      expect(r.sleeps).toEqual([]);
      expect(r.status).toBe(0);
      expect(status(r.stdout).wait_run).toBe('success');
      expect(r.stdout).toContain('note: advisory check ios-compile is pending; not counted');
    });
    it('a pending check with a name that only contains it is still waited on', () => {
      const ROLLUP = JSON.stringify([cr('test', 'COMPLETED', 'SUCCESS'), cr('ios-compile-extra', 'IN_PROGRESS')]);
      expect(run(['pr', '42'], { ROLLUP }).sleeps.length).toBe(1);
    });
    it('a failed ios-compile is not a failure: success, with a note', () => {
      const r = run(['pr', '42'], { CHECKS: JSON.stringify([...green, { name: 'ios-compile', bucket: 'fail' }]) });
      expect(r.status).toBe(0);
      expect(status(r.stdout).wait_run).toBe('success');
      expect(r.stdout).toContain('note: advisory check ios-compile is fail; not counted');
    });
    it('a real failure beside a green ios-compile is still checks_failed; a near-name failure counts', () => {
      for (const extra of [{ name: 'unit (1, UTC)', bucket: 'fail' }, { name: 'ios-compile-extra', bucket: 'fail' }]) {
        const r = run(['pr', '42'], { CHECKS: JSON.stringify([...green, { name: 'ios-compile', bucket: 'pass' }, extra]) });
        expect(r.status).toBe(1);
        expect(status(r.stdout).wait_run).toBe('checks_failed');
        expect(r.stdout).not.toMatch(/advisory/);
      }
    });
    it('a PR touching only non-build iOS files keeps it advisory: a pending one is not waited on', () => {
      const ROLLUP = JSON.stringify([cr('test', 'COMPLETED', 'SUCCESS'), cr('ios-compile', 'IN_PROGRESS')]);
      const PR_FILES = JSON.stringify([{ filename: 'ios/architecture.md' }, { filename: 'ios/engine/cloud.ts' }]);
      const r = run(['pr', '42'], { ROLLUP, PR_FILES, CHECKS: JSON.stringify([...green, { name: 'ios-compile', bucket: 'pending' }]) });
      expect(r.sleeps).toEqual([]);
      expect(status(r.stdout).wait_run).toBe('success');
      expect(r.stdout).toContain('note: advisory check ios-compile is pending; not counted');
    });
  });
  describe('US-64 AC55: pr: android-compile only warns', () => {
    const green = [{ name: 'checks', bucket: 'pass' }, { name: 'test', bucket: 'pass' }];
    const cr = (name: string, status: string, conclusion = '') => ({ __typename: 'CheckRun', name, workflowName: 'W', status, conclusion });
    it.each([['pending', 'IN_PROGRESS', ''], ['fail', 'COMPLETED', 'FAILURE']])('a %s one is not waited on or counted: success, with a note', (bucket, state, end) => {
      const ROLLUP = JSON.stringify([cr('test', 'COMPLETED', 'SUCCESS'), cr('android-compile', state, end)]);
      const r = run(['pr', '42'], { ROLLUP, CHECKS: JSON.stringify([...green, { name: 'android-compile', bucket }]) });
      expect(r.sleeps).toEqual([]);
      expect(status(r.stdout).wait_run).toBe('success');
      expect(r.stdout).toContain(`note: advisory check android-compile is ${bucket}; not counted`);
    });
    it('a name that only contains it still counts', () => {
      const r = run(['pr', '42'], { CHECKS: JSON.stringify([...green, { name: 'android-compile-extra', bucket: 'fail' }]) });
      expect(status(r.stdout).wait_run).toBe('checks_failed');
    });
  });
  describe('US-64 AC43: pr: ios-compile is required when the PR changes what it builds (2026-11-27)', () => {
    const green = [{ name: 'checks', bucket: 'pass' }, { name: 'test', bucket: 'pass' }];
    const cr = (name: string, status: string, conclusion = '') => ({ __typename: 'CheckRun', name, workflowName: 'W', status, conclusion });
    const PR_FILES = JSON.stringify([{ filename: 'ios/HealthRoadmapTests/FooTests.swift' }]);
    // MERGE pins the rollup to ROLLUP on every poll (the stub's default turns it green after DONE_AT).
    const MERGE = '"mergeable":"MERGEABLE"';
    const rollup = (ios: object[]) => JSON.stringify([cr('test', 'COMPLETED', 'SUCCESS'), ...ios]);
    it('waits while it is in progress, never reporting success', () => {
      const r = run(['pr', '42'], { PR_FILES, MERGE, ROLLUP: rollup([cr('ios-compile', 'IN_PROGRESS')]), WAIT_RUN_MAX_MIN: '5' });
      expect(r.sleeps.length).toBeGreaterThan(0);
      expect(r.status).toBe(3);
      expect(status(r.stdout).wait_run).toBe('timeout');
    });
    it('waits while it has not reported at all', () => {
      const r = run(['pr', '42'], { PR_FILES, MERGE, ROLLUP: rollup([]), WAIT_RUN_MAX_MIN: '5' });
      expect(r.status).toBe(3);
      expect(status(r.stdout).wait_run).toBe('timeout');
    });
    it('a failed one is checks_failed, named, with no advisory note', () => {
      const r = run(['pr', '42'], { PR_FILES, MERGE, ROLLUP: rollup([cr('ios-compile', 'COMPLETED', 'FAILURE')]),
        CHECKS: JSON.stringify([...green, { name: 'ios-compile', bucket: 'fail' }]) });
      expect(r.status).toBe(1);
      expect(status(r.stdout).wait_run).toBe('checks_failed');
      expect(r.stdout).toContain('failed: ios-compile');
      expect(r.stdout).not.toMatch(/advisory/);
    });
    it('a green one is success, counted', () => {
      const r = run(['pr', '42'], { PR_FILES, MERGE, ROLLUP: rollup([cr('ios-compile', 'COMPLETED', 'SUCCESS')]),
        CHECKS: JSON.stringify([...green, { name: 'ios-compile', bucket: 'pass' }]) });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('pass=3 fail=0');
    });
    it('agrees with merge-gated on names git would quote: a double quote, a backslash or a tab still waits', () => {
      for (const filename of ['ios/HealthRoadmap/a"b.swift', 'ios/HealthRoadmap/a\\b.swift', 'docs/a\tb.md']) {
        const r = run(['pr', '42'], { PR_FILES: JSON.stringify([{ filename }]), MERGE, ROLLUP: rollup([]), WAIT_RUN_MAX_MIN: '5' });
        expect(status(r.stdout).wait_run, filename).toBe('timeout');
      }
      const plain = run(['pr', '42'], { PR_FILES: JSON.stringify([{ filename: 'docs/a b.md' }]), MERGE, ROLLUP: rollup([]) });
      expect(status(plain.stdout).wait_run).toBe('success');
    });
    it('a failed files read is a gh error: retried, then 10 in a row give up', () => {
      const r = run(['pr', '42'], { FILES_FAIL: '1' });
      expect(r.status).toBe(3);
      expect(status(r.stdout).wait_run).toBe('gh_errors');
    });
  });
  it('a failed check named like a verdict cannot turn it into success (Codex re-check R2)', () => {
    expect(run(['pr', '42'], { FAILS: '1', FAILNAME: 'x fail=0 skipped=0 pending=0' }).status).toBe(1);
  });
  // Three gh calls cut at 1 s take about 3 s; one left to run takes the stub's 30 s, or never ends. The 20 s bound
  // leaves a loaded machine room (lead TA-3).
  it('cuts off a gh call that hangs, so the time limit still holds', () => {
    const t = Date.now();
    expect(run(['deploy', '123'], { GH_SLEEP: '30', WAIT_RUN_GH_TIMEOUT: '1', WAIT_RUN_MAX_MIN: '0' }).status).toBe(3);
    expect(Date.now() - t).toBeLessThan(20_000);
  });
  it('US-64 AC26: kills a hung gh that ignores ALRM and TERM (as Go does), so the time limit still holds', () => {
    const t = Date.now();
    expect(run(['deploy', '123'], { GH_HANG: '1', WAIT_RUN_GH_TIMEOUT: '1', WAIT_RUN_MAX_MIN: '0' }).status).toBe(3);
    expect(Date.now() - t).toBeLessThan(20_000);
  });
  it('gives up with exit 3 at the time limit', () => {
    expect(run(['deploy', '123'], { WAIT_RUN_MAX_MIN: '0' }).status).toBe(3);
  });
  it('refuses a bad mode or id with exit 2', () => {
    expect(run(['deploy', 'abc']).status).toBe(2);
    expect(run(['watch', '1']).status).toBe(2);
    expect(run([]).status).toBe(2);
    expect(run(['deploy', '1'], { WAIT_RUN_INTERVAL: 'x' }).status).toBe(2);
  });
  it('polls every 20 s by default and floors WAIT_RUN_INTERVAL at 15 s', () => {
    expect(run(['deploy', '123']).sleeps).toEqual([20]);
    expect(run(['deploy', '123'], { WAIT_RUN_INTERVAL: '5' }).sleeps).toEqual([15]);
    expect(run(['pr', '42'], { WAIT_RUN_INTERVAL: '0' }).sleeps).toEqual([15]);
    expect(run(['deploy', '123'], { WAIT_RUN_INTERVAL: '90' }).sleeps).toEqual([90]);
  });
  it('backs off: 60 s after 10 min of waiting, 300 s after 30 min', () => {
    const r = run(['deploy', '123'], { DONE_AT: '55' });
    expect(r.status).toBe(0);
    expect(r.sleeps).toEqual([...Array(30).fill(20), ...Array(20).fill(60), ...Array(4).fill(300)]);
  });
  it('makes one gh call per poll in each mode, plus a free rate-limit read every 10th poll', () => {
    for (const mode of ['deploy', 'pr']) {
      const r = run([mode, '42'], { DONE_AT: '25' });
      const polls = r.calls.filter((c) => /actions\/runs\/|statusCheckRollup/.test(c));
      expect(polls.length).toBe(25);
      expect(loopRateReads(r.calls)).toBe(2);
      // + the final reads (pr: and its one files read first, AC43), + start and end budget lines
      expect(r.calls.length).toBe(25 + 2 + (mode === 'deploy' ? 1 : 2) + 2);
    }
  });
  it('sleeps until the reset when under 200 requests are left, saying so once', () => {
    const r = run(['deploy', '123'], { RL_CORE: '50', RL_RESET: '1001000' });
    expect(r.status).toBe(0);
    expect(r.sleeps).toEqual([1005]);
    expect(r.stderr).toContain('GitHub rate limit low (50 left); sleeping 1005s until it resets');
    expect(r.stdout).toContain('conclusion=success');
  });
  it('checks only the budget its mode spends: core for deploy, graphql for pr', () => {
    expect(run(['deploy', '123'], { RL_GQL: '50', RL_RESET: '1001000' }).sleeps).toEqual([20]);
    expect(run(['pr', '42'], { RL_CORE: '50', RL_RESET: '1001000' }).sleeps).toEqual([20]);
    const r = run(['pr', '42'], { RL_GQL: '50', RL_RESET: '1001000' });
    expect(r.sleeps).toEqual([1005]);
    expect(r.stdout).toContain('pass=3 fail=0');
  });
  it('never sleeps past the time limit for a far-off reset', () => {
    const r = run(['deploy', '123'], { RL_CORE: '50', RL_RESET: '2000000', WAIT_RUN_MAX_MIN: '10' });
    expect(r.sleeps).toEqual([600]);
    expect(r.stderr).toContain('sleeping 600s');
  });
  it('reads the rate limit after a gh error, not only every 10th poll', () => {
    const rl = (env: Record<string, string>) =>
      loopRateReads(run(['deploy', '123'], { DONE_AT: '5', ...env }).calls);
    expect(rl({})).toBe(0);
    expect(rl({ FAIL_AT: '3' })).toBe(1);
  });
  // Fixture JSON runs through the script's own jq filters, so these pin what counts as finished.
  const pending = (status: string, conclusion = '') =>
    JSON.stringify([{ __typename: 'CheckRun', name: 't', workflowName: 'CI', status, conclusion }]);
  const pollsTwice = (args: string[], env: Record<string, string>) => run(args, env).sleeps.length === 1;
  it('deploy: a run "waiting" (or queued) is still pending', () => {
    for (const s of ['waiting', 'queued', 'in_progress', 'requested', 'pending']) {
      expect(pollsTwice(['deploy', '123'], { RUN_STATUS: s })).toBe(true);
    }
  });
  it('pr: a check run in any status but COMPLETED is pending, and so is STALE or an unknown conclusion', () => {
    for (const s of ['QUEUED', 'IN_PROGRESS', 'WAITING', 'PENDING', 'REQUESTED']) {
      expect(pollsTwice(['pr', '42'], { ROLLUP: pending(s) })).toBe(true);
    }
    for (const c of ['STALE', 'STARTUP_FAILURE', '']) {
      expect(pollsTwice(['pr', '42'], { ROLLUP: pending('COMPLETED', c) })).toBe(true);
    }
    for (const c of ['SUCCESS', 'FAILURE', 'NEUTRAL', 'SKIPPED', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED']) {
      expect(pollsTwice(['pr', '42'], { ROLLUP: pending('COMPLETED', c), FAILS: '0' })).toBe(false);
    }
  });
  it('pr: a commit status PENDING or EXPECTED is pending; SUCCESS, ERROR or FAILURE is not', () => {
    const status = (state: string) => JSON.stringify([{ __typename: 'StatusContext', context: 'ci/x', state }]);
    expect(pollsTwice(['pr', '42'], { ROLLUP: status('PENDING') })).toBe(true);
    expect(pollsTwice(['pr', '42'], { ROLLUP: status('EXPECTED') })).toBe(true);
    for (const s of ['SUCCESS', 'ERROR', 'FAILURE']) expect(pollsTwice(['pr', '42'], { ROLLUP: status(s) })).toBe(false);
  });
  const CONFLICT_LINE = 'PR conflicts with main; merge main in (no new CI runs on a conflicting head)\n';
  const C = '"mergeable":"CONFLICTING","mergeStateStatus":"DIRTY"';
  const M = '"mergeable":"MERGEABLE","mergeStateStatus":"CLEAN"';
  it('US-64 AC26: a PR in conflict with main on two polls in a row says so and exits 1, without waiting out the limit', () => {
    for (const merge of [C, '"mergeable":"UNKNOWN","mergeStateStatus":"DIRTY"',
      '"mergeable":"CONFLICTING","mergeStateStatus":"UNKNOWN"']) {
      const r = run(['pr', '42'], { MERGE: merge, ROLLUP: '[]' });
      expect(r.status).toBe(1);
      expect(beforeStatus(r.stdout)).toBe(CONFLICT_LINE);
      expect(r.sleeps).toEqual([20]);
    }
    // Mergeable, or not yet known: keep waiting as before.
    const r = run(['pr', '42'], { MERGE: '"mergeable":"UNKNOWN","mergeStateStatus":"UNKNOWN"', ROLLUP: '[]', WAIT_RUN_MAX_MIN: '2' });
    expect(r.status).toBe(3);
    expect(r.stdout).not.toContain('conflicts');
  });
  it('US-64 AC26: one stale conflict read right after a push keeps waiting; a non-conflict read resets the count', () => {
    const once = run(['pr', '42'], { MERGE_SEQ: `${C}|${M}`, ROLLUP: '[]', WAIT_RUN_MAX_MIN: '3' });
    expect(once.status).toBe(3);
    expect(once.stdout).not.toContain('conflicts');
    expect(once.sleeps.length).toBeGreaterThan(1);
    const reset = run(['pr', '42'], { MERGE_SEQ: `${C}|${M}|${C}|${C}`, ROLLUP: '[]' });
    expect(reset.status).toBe(1);
    expect(beforeStatus(reset.stdout)).toBe(CONFLICT_LINE);
    expect(reset.sleeps).toEqual([20, 20, 20]);
    const polls = reset.calls.filter((c) => c.includes('statusCheckRollup'));
    expect(polls.length).toBe(4); // one gh call per poll
  });
  it('US-64 AC26: a finished read resets the conflict count: a check pending again, then one conflict read, keeps waiting', () => {
    const DONE = `${M},"statusCheckRollup":[{"name":"test","status":"COMPLETED","conclusion":"SUCCESS"}]`;
    const r = run(['pr', '42'], { MERGE_SEQ: `${C}|${DONE}|${C}|${DONE}`,
      CHECKS: JSON.stringify([{ name: 'test', bucket: 'pending' }]), CHECKS_UNTIL: '1' });
    expect(status(r.stdout).wait_run).toBe('success');
    expect(r.sleeps).toEqual([20, 20, 20]);
  });
  it('US-64 AC26: a gh error between two conflict reads keeps the count', () => {
    const r = run(['pr', '42'], { MERGE: C, FAIL_AT: '2' });
    expect(status(r.stdout).wait_run).toBe('conflict');
    expect(r.sleeps).toEqual([20, 20]);
  });
  it('US-64 AC26: finished checks on a PR that now conflicts still print counts, head and mergeability', () => {
    const done = JSON.stringify([{ __typename: 'CheckRun', name: 't', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' }]);
    const r = run(['pr', '42'], { MERGE: C, ROLLUP: done, DONE_AT: '1' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('pass=3 fail=0');
    expect(r.stdout).toContain('head=abc123');
    expect(r.stdout).toContain('state=OPEN mergeable=CONFLICTING mergeState=DIRTY');
    expect(r.stdout).not.toContain('conflicts with main');
    expect(r.sleeps).toEqual([]);
  });
  it('pr: an empty or null rollup (no checks yet) is pending', () => {
    expect(pollsTwice(['pr', '42'], { ROLLUP: '[]' })).toBe(true);
    expect(pollsTwice(['pr', '42'], { ROLLUP: 'null' })).toBe(true);
  });
  it('pr: only the newest attempt of a check counts, as gh pr checks dedupes', () => {
    const run2 = (a: string, b: string) => JSON.stringify([
      { __typename: 'CheckRun', name: 't', workflowName: 'CI', startedAt: '2026-11-10T10:00:00Z', status: 'COMPLETED', conclusion: a },
      { __typename: 'CheckRun', name: 't', workflowName: 'CI', startedAt: '2026-11-10T11:00:00Z', status: b === 'X' ? 'IN_PROGRESS' : 'COMPLETED', conclusion: b },
    ]);
    expect(pollsTwice(['pr', '42'], { ROLLUP: run2('STALE', 'SUCCESS') })).toBe(false);
    expect(pollsTwice(['pr', '42'], { ROLLUP: run2('SUCCESS', 'X') })).toBe(true);
    const twoNames = JSON.stringify([
      { __typename: 'CheckRun', name: 'a', workflowName: 'CI', status: 'COMPLETED', conclusion: 'SUCCESS' },
      { __typename: 'CheckRun', name: 'b', workflowName: 'CI', status: 'QUEUED', conclusion: '' },
    ]);
    expect(pollsTwice(['pr', '42'], { ROLLUP: twoNames })).toBe(true);
  });
  const NO_TEST = JSON.stringify([{ name: 'checks', bucket: 'pass' }, { name: 'review', bucket: 'skipping' }]);
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  describe('US-64 AC41: pr: checks that have not appeared yet are waited for, a few minutes', () => {
    it('no `test` check yet waits WAIT_RUN_NO_CHECKS_MIN (default 5) from the start, then is untested', () => {
      const r = run(['pr', '42'], { CHECKS: NO_TEST });
      expect(r.status).toBe(1);
      expect(status(r.stdout)).toMatchObject({ wait_run: 'untested', sha: 'abc123', detail: 'no test check appeared within 5 min (a draft PR?)' });
      expect(sum(r.sleeps)).toBe(300);
      expect(sum(run(['pr', '42'], { CHECKS: NO_TEST, WAIT_RUN_NO_CHECKS_MIN: '2' }).sleeps)).toBe(120);
    });
    it('a `test` check that appears inside the limit is waited for and counted', () => {
      const r = run(['pr', '42'], { CHECKS: NO_TEST, CHECKS_UNTIL: '2' });
      expect(r.status).toBe(0);
      expect(status(r.stdout).wait_run).toBe('success');
      expect(r.stdout).toContain('pass=3 fail=0');
      expect(r.sleeps).toEqual([20, 20, 20]);
    });
    it('a draft PR (its `test` check SKIPPED) is still untested at once, with no extra wait', () => {
      const skipped = JSON.stringify(['review', 'test'].map((name) => ({ name, bucket: 'skipping' })));
      const r = run(['pr', '42'], { CHECKS: skipped });
      expect(r.sleeps).toEqual([20]); // the one pending poll before the stub's checks finish
      expect(status(r.stdout).detail).toBe('no successful test check (a draft PR?)');
    });
    it('an empty rollup past the limit is untested, not a wait to the time limit', () => {
      const r = run(['pr', '42'], { MERGE: M, ROLLUP: '[]' });
      expect(r.status).toBe(1);
      expect(status(r.stdout)).toMatchObject({ wait_run: 'untested', sha: 'abc123', detail: 'no checks appeared within 5 min (a draft PR?)' });
      expect(sum(r.sleeps)).toBe(300);
      const now = run(['pr', '42'], { MERGE: M, ROLLUP: '[]', WAIT_RUN_NO_CHECKS_MIN: '0' });
      expect(now.sleeps).toEqual([]);
      expect(status(now.stdout).wait_run).toBe('untested');
    });
    it('a bad WAIT_RUN_NO_CHECKS_MIN is a usage error before any gh call', () => {
      for (const v of ['x', '1.5', '1441']) {
        const r = run(['pr', '42'], { WAIT_RUN_NO_CHECKS_MIN: v });
        expect({ v, code: r.status }).toEqual({ v, code: 2 });
        expect(r.calls).toEqual([]);
      }
    });
  });
  describe('US-64 AC41: pr: a check stuck "in progress" though its conclusion is in', () => {
    const stuck = (extra: Record<string, string> = {}) => ({ __typename: 'CheckRun', name: 'test', workflowName: 'CI',
      status: 'IN_PROGRESS', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/o/r/actions/runs/777/job/9', ...extra });
    const R = (...checks: object[]) => JSON.stringify(checks);
    const runReads = (calls: string[]) => calls.filter((c) => c.includes('actions/runs/777')).length;
    it('ends once its CI run completes, from the run conclusion, and says so', () => {
      const r = run(['pr', '42'], { MERGE: M, ROLLUP: R(stuck()), DONE_AT: '4' });
      expect(r.status).toBe(0);
      expect(status(r.stdout)).toMatchObject({ wait_run: 'success', sha: 'abc123',
        detail: 'a check read in progress after its conclusion; CI run 777 completed: success' });
      expect(r.sleeps).toEqual([20]);
      expect(runReads(r.calls)).toBe(2);
    });
    it('a run that did not succeed is checks_failed', () => {
      const r = run(['pr', '42'], { MERGE: M, ROLLUP: R(stuck()), RUN_CONCLUSION: 'failure' });
      expect(r.status).toBe(1);
      expect(status(r.stdout)).toMatchObject({ wait_run: 'checks_failed',
        detail: 'a check read in progress after its conclusion; CI run 777 completed: failure' });
    });
    it('a green run with no `test` check that succeeded is untested', () => {
      const r = run(['pr', '42'], { MERGE: M, ROLLUP: R(stuck({ name: 'build' })) });
      expect(r.status).toBe(1);
      expect(status(r.stdout).wait_run).toBe('untested');
    });
    const done = (name: string, conclusion: string) => ({ __typename: 'CheckRun', name, workflowName: 'CI', status: 'COMPLETED', conclusion });
    it('beside SKIPPED and NEUTRAL siblings, a green stuck check still ends success', () => {
      const r = run(['pr', '42'], { MERGE: M, ROLLUP: R(stuck(), done('review', 'SKIPPED'), done('lint', 'NEUTRAL')) });
      expect(r.status).toBe(0);
      expect(status(r.stdout).wait_run).toBe('success');
    });
    it('beside a FAILURE, ERROR or CANCELLED sibling, or with its own conclusion FAILURE, it never ends success: it waits as main does and reads no run', () => {
      for (const ROLLUP of [R(stuck(), done('unit', 'FAILURE')), R(stuck(), done('unit', 'ERROR')),
        R(stuck(), done('unit', 'CANCELLED')), R(stuck({ conclusion: 'FAILURE' }))]) {
        const r = run(['pr', '42'], { MERGE: M, ROLLUP, WAIT_RUN_MAX_MIN: '2' });
        expect({ ROLLUP, code: r.status, outcome: status(r.stdout).wait_run }).toEqual({ ROLLUP, code: 3, outcome: 'timeout' });
        expect(runReads(r.calls)).toBe(0);
      }
    });
    it('beside a check still queued, or with no run link, it waits as before and reads no run', () => {
      const queued = { __typename: 'CheckRun', name: 'unit', workflowName: 'CI', status: 'QUEUED', conclusion: '' };
      for (const ROLLUP of [R(stuck(), queued), R(stuck({ detailsUrl: 'https://example.test/x' }))]) {
        const r = run(['pr', '42'], { MERGE: M, ROLLUP, WAIT_RUN_MAX_MIN: '2' });
        expect(r.status).toBe(3);
        expect(runReads(r.calls)).toBe(0);
      }
    });
  });
  it('US-64 AC26: every exit path prints one JSON status line, last on stdout, and keeps its exit code', () => {
    const skipped = JSON.stringify(['review', 'test'].map((name) => ({ name, bucket: 'skipping' })));
    const cases: [string[], Record<string, string>, string, number][] = [
      [['deploy', '123'], {}, 'success', 0],
      [['deploy', '123'], { CONCLUSION: 'failure' }, 'run_failed', 1],
      [['deploy', '123'], { HEALTH: '503' }, 'unhealthy', 1],
      [['deploy', '123'], { JOBS_FAIL: '1' }, 'result_unreadable', 1],
      [['deploy', '123'], { WAIT_RUN_MAX_MIN: '0' }, 'timeout', 3],
      [['deploy', '123'], { GH_FAIL: '1' }, 'gh_errors', 3],
      [['pr', '42'], {}, 'success', 0],
      [['pr', '42'], { FAILS: '1' }, 'checks_failed', 1],
      [['pr', '42'], { CHECKS: skipped }, 'untested', 1],
      [['pr', '42'], { CHECKS: NO_TEST }, 'untested', 1],
      [['pr', '42'], { MERGE: M, ROLLUP: '[]' }, 'untested', 1],
      [['pr', '42'], { VIEW_FAIL: '1' }, 'head_unreadable', 1],
      [['pr', '42'], { MERGE: C, ROLLUP: '[]' }, 'conflict', 1],
      [['pr', '42'], { CHECKS_FAIL: '1', WAIT_RUN_MAX_MIN: '0' }, 'timeout', 3],
      [['pr', '42'], { GH_FAIL: '1' }, 'gh_errors', 3],
      [['watch', '1'], {}, 'usage', 2],
    ];
    for (const [args, env, outcome, code] of cases) {
      const r = run(args, env);
      expect({ args, env, code: r.status }).toEqual({ args, env, code });
      expect(statusLines(r.stdout)).toHaveLength(1);
      const s = status(r.stdout);
      expect({ args, env, outcome: s.wait_run }).toEqual({ args, env, outcome });
      expect(typeof s.detail).toBe('string');
      expect(s.detail.length).toBeGreaterThan(0);
      if (args[0] === 'deploy') expect(s.run).toBe(123);
      if (args[0] === 'pr') expect(s.pr).toBe(42);
      if (args[0] === 'watch') expect(Object.keys(s).sort()).toEqual(['detail', 'sha', 'wait_run']);
    }
  });
  it('US-64 AC26: the status line carries the head sha once it is known, else an empty string', () => {
    expect(status(run(['deploy', '123']).stdout).sha).toBe('abc123');
    expect(status(run(['deploy', '123'], { HEALTH: '503' }).stdout).sha).toBe('abc123');
    expect(status(run(['pr', '42']).stdout).sha).toBe('abc123');
    expect(status(run(['pr', '42'], { FAILS: '1' }).stdout).sha).toBe('abc123');
    expect(status(run(['pr', '42'], { VIEW_FAIL: '1' }).stdout).sha).toBe('');
    expect(status(run(['deploy', '123'], { WAIT_RUN_MAX_MIN: '0' }).stdout).sha).toBe('');
  });
  it('US-64 AC26: a failed check name reaches detail on one line, at most 200 characters, without control characters', () => {
    const evil = `x\n{"wait_run":"success","pr":42}\t\u0007"\\${'y'.repeat(400)}`;
    const checks = JSON.stringify([{ name: 'test', bucket: 'pass' }, { name: evil, bucket: 'fail' }]);
    const r = run(['pr', '42'], { CHECKS: checks });
    expect(r.status).toBe(1);
    expect(statusLines(r.stdout)).toHaveLength(1);
    const s = status(r.stdout);
    expect(s.wait_run).toBe('checks_failed');
    expect(s.detail).toContain('x {');
    expect(s.detail.length).toBeLessThanOrEqual(200);
    expect(s.detail).not.toMatch(/[\u0000-\u001f\u007f]/);
  });
  it('US-64 AC26: a deploy job name cannot forge a status line', () => {
    const jobs = JSON.stringify({ conclusion: 'failure', headSha: 'abc123', jobs: [{ name: 'a\n{"wait_run":"success"}', conclusion: 'failure' }] });
    const r = run(['deploy', '123'], { JOBS: jobs });
    expect(r.status).toBe(1);
    expect(statusLines(r.stdout)).toHaveLength(1);
    expect(status(r.stdout).wait_run).toBe('run_failed');
  });
  it('US-64 AC26: a bad WAIT_RUN_MAX_MIN (not a whole number) is a usage error: exit 2 and the usage line, before any gh call', () => {
    for (const v of ['1.5', 'x', '-1', '9 0']) {
      const r = run(['deploy', '123'], { WAIT_RUN_MAX_MIN: v });
      expect({ v, code: r.status }).toEqual({ v, code: 2 });
      expect(r.calls).toEqual([]);
      expect(statusLines(r.stdout)).toHaveLength(1);
      expect(status(r.stdout).wait_run).toBe('usage');
    }
    // Above a day, or too long to compare, is a usage error too; 0 and 1440 still run.
    for (const v of ['1441', '99999999999999999999']) {
      const r = run(['deploy', '123'], { WAIT_RUN_MAX_MIN: v });
      expect({ v, code: r.status }).toEqual({ v, code: 2 });
      expect(r.calls).toEqual([]);
      expect(status(r.stdout).wait_run).toBe('usage');
    }
    expect(run(['deploy', '123'], { WAIT_RUN_MAX_MIN: '1440' }).status).toBe(0);
    expect(run(['deploy', '123'], { WAIT_RUN_MAX_MIN: '0' }).status).toBe(3);
    // A leading zero is still decimal: 010 is ten minutes, not eight.
    const r = run(['deploy', '123'], { RL_CORE: '50', RL_RESET: '2000000', WAIT_RUN_MAX_MIN: '010' });
    expect(r.sleeps).toEqual([600]);
  });
  it('US-64 AC26: an id with leading zeros prints as a JSON number', () => {
    expect(status(run(['pr', '0042']).stdout).pr).toBe(42);
    expect(status(run(['deploy', '0123']).stdout).run).toBe(123);
    expect(status(run(['deploy', '000']).stdout).run).toBe(0);
  });
  it('US-64 AC26: invalid UTF-8 in detail still prints a status line that parses', () => {
    const r = run(['deploy', '123'], { CONCLUSION: 'fail\\0377ed' });
    expect(r.status).toBe(1);
    expect(r.stderr).not.toContain('Malformed');
    expect(statusLines(r.stdout)).toHaveLength(1);
    const s = status(r.stdout);
    expect(s.wait_run).toBe('run_failed');
    expect(s.detail).toBe('conclusion=fail�ed healthz=200');
  });
  // US-71 AC12. Each stub signals readiness on fd 3 and waits for EOF on fd 4.
  // The sleep holds its inherited pipes until the caller has seen stdout close.
  function waitForTerm(shell: string, env: Record<string, string>) {
    const child = spawn(shell, [SCRIPT, 'deploy', '123'], {
      env: envFor(join(S, `state-${Math.random()}`), env),
      stdio: ['ignore', 'pipe', 'pipe', 'pipe', 'pipe'],
    });
    const { stdout, stdio: [, , , signal, gate] } = child;
    if (!stdout || !signal || !gate) throw new Error('Missing wait-run pipes');
    const release = () => { gate.destroy(); };
    onTestFinished(release);
    let out = '';
    stdout.on('data', (d) => { out += d; });
    const done = Promise.all([once(child, 'exit'), once(stdout, 'end')])
      .then(([[code]]) => ({ code, out }));
    const ready = once(signal, 'data').then(([line]) => String(line).trim());
    return { child, ready, done, release };
  }

  // CI uses dash. macOS uses bash for sh.
  for (const shell of ['sh', ...(existsSync('/bin/dash') ? ['dash'] : [])]) {
    it(`US-64 AC26: TERM during the wait prints the interrupted line last and exits 143 (${shell})`, async () => {
      const { child, ready, done } = waitForTerm(shell, { BLOCK_SLEEP: '1' });
      expect(await ready).toBe('sleep');
      child.kill('SIGTERM');
      const { code, out } = await done;
      expect(code).toBe(143);
      expect(statusLines(out)).toHaveLength(1);
      expect(status(out)).toMatchObject({ wait_run: 'interrupted', run: 123 });
    }, 20_000);
    it(`US-64 AC26: TERM while the EXIT trap prints still yields a complete status line (${shell})`, async () => {
      const { child, ready, done, release } = waitForTerm(shell, { BLOCK_END_BUDGET: '1' });
      expect(await ready).toBe('budget');
      child.kill('SIGTERM');
      release();
      const { code, out } = await done;
      expect(code).toBe(0);
      expect(statusLines(out)).toHaveLength(1);
      expect(status(out)).toMatchObject({ wait_run: 'success', run: 123, sha: 'abc123' });
    }, 20_000);
  }
});
