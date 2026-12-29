// US-71 AC7 + AC8 (lead M17): test.sh tells a sim-run refusal or give-up (75) and a stop (76) from a test failure.
// test.sh runs from a copy of ios/ in a temp folder, with fake build-engine, sim-run and clone cleanup
// beside it, so nothing builds or boots. The fake sim-run logs each zone and exits $FAKE_EXIT
// ($FAKE_EXIT_UTC, when set, for the UTC zone only).
//   npx vitest run ios/scripts/test-sh.test.ts
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// TEST_SH_SCRIPT runs these tests against another copy (how the old version was shown to fail them).
const SCRIPT = process.env.TEST_SH_SCRIPT ?? join(__dirname, 'test.sh');
const SIM_RUN = `#!/bin/sh
echo "$TEST_RUNNER_TZ" >> "$FAKE_LOG"
echo "sim-run: zone $TEST_RUNNER_TZ"
[ "$TEST_RUNNER_TZ" = UTC ] && FAKE_EXIT="\${FAKE_EXIT_UTC:-$FAKE_EXIT}"
# A canned UTC log, printed as is. FAKE_SHARED_UTC stands for a second test.sh in the same checkout,
# appending its own lines to build/test-output.txt while this run's tee writes there.
if [ "$TEST_RUNNER_TZ" = UTC ] && [ -n "\${FAKE_OUT_UTC:-}" ]; then
  printf '%s\\n' "$FAKE_OUT_UTC"
  [ -n "\${FAKE_SHARED_UTC:-}" ] && { sleep 0.3; printf '%s\\n' "$FAKE_SHARED_UTC" >> build/test-output.txt; }
  exit "$FAKE_EXIT"
fi
# xcodebuild prints an Executed line per suite, then the run's total last.
case "$FAKE_EXIT" in 0|65) printf '\t Executed 2 tests, with 0 failures (0 unexpected) in 0.1 seconds\n\t Executed 9 tests in %s, with 0 failures (0 unexpected) in 0.5 seconds\n' "$TEST_RUNNER_TZ";; esac
case "$FAKE_EXIT" in
  0) echo "** TEST SUCCEEDED **";;
  75) echo "sim-run: gave up after 30m (load guard, not the lock): load 20.00 is over 12" >&2;;
  76) echo "sim-run: stopped the command (exit 76): another simulator booted during the run" >&2;;
  *) echo "** TEST FAILED **";;
esac
exit "$FAKE_EXIT"
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'test-sh-test-'));
  const scripts = join(dir, 'ios', 'scripts');
  mkdirSync(scripts, { recursive: true });
  copyFileSync(SCRIPT, join(scripts, 'test.sh'));
  writeFileSync(join(scripts, 'build-engine.mjs'), '');
  writeFileSync(join(scripts, 'sim-run.sh'), SIM_RUN, { mode: 0o755 });
  writeFileSync(join(scripts, 'clean-test-clones.sh'), '#!/bin/sh\n', { mode: 0o755 });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(exitCode: number, utcExitCode = exitCode, extra: Record<string, string> = {}) {
  const log = join(dir, 'zones.log');
  const r = spawnSync('sh', [join(dir, 'ios', 'scripts', 'test.sh')], {
    encoding: 'utf8',
    env: { ...process.env, HR_TEST_ZONES: undefined, FAKE_EXIT: String(exitCode), FAKE_EXIT_UTC: String(utcExitCode), FAKE_LOG: log, HR_DERIVED_DATA: join(dir, 'dd'), ...extra },
  });
  const zones = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  return { status: r.status, out: r.stdout + r.stderr, zones };
}

describe('US-71 AC8 test.sh passes a sim-run give-up through', () => {
  it('a give-up (exit 75) prints NOT RUN, exits 75 and skips the next zone', () => {
    const r = run(75);
    expect(r.out).toContain('NOT RUN in UTC: sim-run refused or gave up; see its line above (not a test failure)');
    expect(r.out).toContain('sim-run: gave up after');
    expect(r.out).not.toContain('FAILED in');
    expect(r.status).toBe(75);
    expect(r.zones).toEqual(['UTC']);
  });

  // Review of PR 1435 (R3): a 76 read as a test failure.
  it('a second simulator booted mid-run (exit 76) prints STOPPED, exits 76 and skips the next zone', () => {
    const r = run(76);
    expect(r.out).toContain("STOPPED in UTC: another simulator booted during the run; see sim-run's line above (not a test failure)");
    expect(r.out).toContain('sim-run: stopped the command');
    expect(r.out).not.toContain('FAILED in');
    expect(r.status).toBe(76);
    expect(r.zones).toEqual(['UTC']);
  });

  it('a test failure (exit 65) still prints FAILED and exits 1', () => {
    const r = run(65);
    expect(r.out).toContain('FAILED in UTC');
    expect(r.out).toContain('FAILED in Pacific/Auckland');
    expect(r.out).toContain('iOS tests FAILED in: UTC Pacific/Auckland');
    expect(r.out).not.toContain('NOT RUN');
    expect(r.status).toBe(1);
    expect(r.zones).toEqual(['UTC', 'Pacific/Auckland']);
  });

  // US-25 AC1: a failed first zone must not hide the second zone's result.
  it('a failed first zone still runs the second, prints both results and exits 1', () => {
    const r = run(0, 65);
    expect(r.zones).toEqual(['UTC', 'Pacific/Auckland']);
    expect(r.out).toContain('FAILED in UTC');
    expect(r.out).toContain('passed in Pacific/Auckland');
    expect(r.out).toContain('iOS tests FAILED in: UTC');
    expect(r.out).not.toContain('All iOS tests passed');
    expect(r.status).toBe(1);
  });

  // The Auckland run overwrites build/test-output.txt, so a failed zone's log is kept beside it.
  it('after a UTC failure the UTC copy holds the UTC run and the FAILED line names it', () => {
    const r = run(0, 65);
    const build = join(dir, 'ios', 'build');
    expect(r.out).toContain('FAILED in UTC (log: ios/build/test-output-UTC.txt)');
    const utc = readFileSync(join(build, 'test-output-UTC.txt'), 'utf8');
    expect(utc).toContain('sim-run: zone UTC');
    expect(utc).toContain('** TEST FAILED **');
    expect(utc).not.toContain('Pacific/Auckland');
    expect(readFileSync(join(build, 'test-output.txt'), 'utf8')).toContain('sim-run: zone Pacific/Auckland');
    expect(existsSync(join(build, 'test-output-Pacific-Auckland.txt'))).toBe(false);
  });

  it('a failed Auckland zone is copied under a name with no slash', () => {
    const r = run(65, 0);
    expect(r.out).toContain('FAILED in Pacific/Auckland (log: ios/build/test-output-Pacific-Auckland.txt)');
    const akl = readFileSync(join(dir, 'ios', 'build', 'test-output-Pacific-Auckland.txt'), 'utf8');
    expect(akl).toContain('sim-run: zone Pacific/Auckland');
    expect(existsSync(join(dir, 'ios', 'build', 'test-output-UTC.txt'))).toBe(false);
  });

  // A caller that retries on 75 or 76 must not lose a real failure from an earlier zone.
  it.each([
    [75, 'NOT RUN in Pacific/Auckland'],
    [76, 'STOPPED in Pacific/Auckland'],
  ])('a UTC failure outranks a later Auckland %i: it reports the failure and exits 1', (code, line) => {
    const r = run(code, 65);
    expect(r.zones).toEqual(['UTC', 'Pacific/Auckland']);
    expect(r.out).toContain(line);
    expect(r.out).toContain('iOS tests FAILED in: UTC (logs: ios/build/test-output-UTC.txt)');
    expect(readFileSync(join(dir, 'ios', 'build', 'test-output-UTC.txt'), 'utf8')).toContain('** TEST FAILED **');
    expect(r.status).toBe(1);
  });

  it('a UTC pass then an Auckland 75 still exits 75', () => {
    const r = run(75, 0);
    expect(r.out).toContain('passed in UTC');
    expect(r.out).toContain('NOT RUN in Pacific/Auckland');
    expect(r.out).not.toContain('FAILED in');
    expect(r.status).toBe(75);
  });

  // Lead S60: the console filter dropped each zone's count; test.sh prints the total, not each suite's.
  it.each([[0, 0], [0, 65]])("prints each zone's total Executed line (exit %i, UTC exit %i)", (code, utc) => {
    const r = run(code, utc);
    expect(r.out).toContain('Executed 9 tests in UTC, with 0 failures');
    expect(r.out).toContain('Executed 9 tests in Pacific/Auckland, with 0 failures');
    expect(r.out).not.toContain('Executed 2 tests');
    expect(r.out.indexOf('Executed 9 tests in UTC')).toBeLessThan(r.out.indexOf('== tests in Pacific/Auckland'));
  });
});

describe('US-64 AC53 test.sh selects HR_TEST_ZONES before building', () => {
  it.each(['UTC', 'Pacific/Auckland'])('runs only %s when requested', (zone) => {
    const r = run(0, 0, { HR_TEST_ZONES: zone });
    expect(r.status).toBe(0);
    expect(r.zones).toEqual([zone]);
    expect(r.out).toContain(`All iOS tests passed in ${zone}.`);
  });

  it('rejects an unknown zone even after a valid one, before the engine build', () => {
    writeFileSync(join(dir, 'ios/scripts/build-engine.mjs'), 'console.log("engine started")');
    const r = run(0, 0, { HR_TEST_ZONES: 'UTC Pacific/Sydney' });
    expect(r.status).toBe(2);
    expect(r.out).toContain('HR_TEST_ZONES');
    expect(r.out).toContain('Pacific/Sydney');
    expect(r.out).not.toContain('engine started');
    expect(r.zones).toEqual([]);
  });

  it('defaults to both zones in order', () => {
    const r = run(0);
    expect(r.out).toContain('All iOS tests passed in UTC and Pacific/Auckland.');
    expect(r.status).toBe(0);
    expect(r.zones).toEqual(['UTC', 'Pacific/Auckland']);
  });
});

// US-71 AC13: a zone passes only on a success signal from its own run with no failure signal in it.
// On 7 Dec 2026 a UTC run printed a failed assertion and "** TEST FAILED **", yet test.sh said "passed in
// UTC": a second test.sh in the same checkout shared build/test-output.txt, so the grep found the other
// run's "TEST SUCCEEDED" and printed its Executed line.
const FAIL_LINE = '/x/ios/HealthRoadmapTests/ATests.swift:62: error: -[HealthRoadmapTests.ATests testA] : XCTAssertEqual failed';
const TOTAL_OK = '\t Executed 9 tests, with 0 failures (0 unexpected) in 0.5 seconds';
const canned = (...lines: string[]) => lines.join('\n');

describe('US-71 AC13 test.sh fails a zone on any failure signal', () => {
  it.each([
    ['a failure, then success lines (exit 0)', 0, canned(FAIL_LINE, '** TEST FAILED **', '** TEST SUCCEEDED **', TOTAL_OK)],
    ['a failure only (exit 65)', 65, canned(FAIL_LINE, '\t Executed 9 tests, with 1 failure (0 unexpected) in 0.5 seconds', '** TEST FAILED **')],
    ["one bundle's failures under a clean total and a success line", 0,
      canned('\t Executed 2 tests, with 1 failure (0 unexpected) in 0.1 seconds', TOTAL_OK, '** TEST SUCCEEDED **')],
    // No retries are set (no shared scheme or test plan; sim-run adds none), so a retried pass is a failure.
    ['a test that failed, then passed on a retry', 0,
      canned(FAIL_LINE, "Test case 'ATests.testA()' failed (0.1 seconds)", "Test case 'ATests.testA()' passed (0.1 seconds)", TOTAL_OK, '** TEST SUCCEEDED **')],
    ['success lines with a nonzero exit (1)', 1, canned(TOTAL_OK, '** TEST SUCCEEDED **')],
    ['no result line (exit 0)', 0, canned(TOTAL_OK)],
  ])('%s fails the zone', (_name, code, out) => {
    const r = run(0, code, { FAKE_OUT_UTC: out });
    expect(r.out).toContain('FAILED in UTC (log: ios/build/test-output-UTC.txt)');
    expect(r.out).not.toContain('passed in UTC');
    expect(r.out).toContain('passed in Pacific/Auckland');
    expect(r.out).toContain('iOS tests FAILED in: UTC');
    expect(r.status).toBe(1);
  });

  it('success lines only, with exit 0, pass the zone', () => {
    const r = run(0, 0, { FAKE_OUT_UTC: canned('\t Executed 2 tests, with 0 failures (0 unexpected) in 0.1 seconds', TOTAL_OK, '** TEST SUCCEEDED **') });
    expect(r.out).toContain('passed in UTC');
    expect(r.out).toContain('All iOS tests passed in UTC and Pacific/Auckland.');
    expect(r.status).toBe(0);
  });

  it("another test.sh's success in the shared log does not pass this run's failure", () => {
    const r = run(0, 65, {
      FAKE_OUT_UTC: canned(FAIL_LINE, '\t Executed 9 tests, with 1 failure (0 unexpected) in 0.5 seconds', '** TEST FAILED **'),
      FAKE_SHARED_UTC: canned('** TEST SUCCEEDED **', '\t Executed 1327 tests, with 0 failures (0 unexpected) in 555.074 seconds'),
    });
    expect(r.out).toContain('FAILED in UTC');
    expect(r.out).not.toContain('passed in UTC');
    expect(r.out).toContain('Executed 9 tests, with 1 failure');
    expect(r.out).not.toContain('Executed 1327 tests');
    expect(r.status).toBe(1);
  });
});
