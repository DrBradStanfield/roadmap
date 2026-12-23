// US-71 AC15: ui-test.sh builds the engine before taking the simulator's lock, and names on its command line run
// only those UI tests, each on a fresh install. ui-test.sh runs from a copy of ios/ in a temp folder, with fake
// build-engine, sim-run, xcodebuild and xcrun, so nothing builds or boots. Each fake appends a line to $FAKE_LOG.
//   npx vitest run ios/scripts/ui-test-sh.test.ts
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = join(__dirname, 'ui-test.sh');
// Like the real sim-run: the command runs as this same pid, which HR_SIM_INNER names.
const SIM_RUN = `#!/bin/sh
echo "sim-run $*" >> "$FAKE_LOG"
shift
export SIM_UDID=fake-device HR_SIM_INNER=$$
exec "$@"
`;
const XCODEBUILD = `#!/bin/sh
for a in "$@"; do case "$a" in -only-testing:*) echo "test \${a#-only-testing:}" >> "$FAKE_LOG";; build-for-testing) echo "build-for-testing" >> "$FAKE_LOG";; esac; done
echo "** TEST EXECUTE SUCCEEDED **"
`;
const XCRUN = `#!/bin/sh
[ "$2" = uninstall ] && echo "uninstall" >> "$FAKE_LOG"
exit 0
`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ui-test-sh-test-'));
  const scripts = join(dir, 'ios', 'scripts');
  const ui = join(dir, 'ios', 'HealthRoadmapUITests');
  const bin = join(dir, 'bin');
  for (const d of [scripts, ui, bin]) mkdirSync(d, { recursive: true });
  copyFileSync(SCRIPT, join(scripts, 'ui-test.sh'));
  writeFileSync(join(scripts, 'build-engine.mjs'), `import { appendFileSync } from 'node:fs';\nappendFileSync(process.env.FAKE_LOG, 'build-engine\\n');\n`);
  writeFileSync(join(scripts, 'sim-run.sh'), SIM_RUN, { mode: 0o755 });
  writeFileSync(join(scripts, 'clean-test-clones.sh'), '#!/bin/sh\n', { mode: 0o755 });
  writeFileSync(join(bin, 'xcodebuild'), XCODEBUILD, { mode: 0o755 });
  writeFileSync(join(bin, 'xcrun'), XCRUN, { mode: 0o755 });
  writeFileSync(join(ui, 'AlphaUITests.swift'), 'final class AlphaUITests {\n  func testOne() {}\n  func testTwo() throws {}\n}\n');
  writeFileSync(join(ui, 'BetaUITests.swift'), 'final class BetaUITests {\n  func testThree() {}\n}\n');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function run(...args: string[]) {
  const log = join(dir, 'fake.log');
  const r = spawnSync('sh', [join(dir, 'ios', 'scripts', 'ui-test.sh'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, FAKE_LOG: log, HR_DERIVED_DATA: join(dir, 'dd'), HR_SIM_INNER: '' },
  });
  const steps = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
  return { status: r.status, out: r.stdout + r.stderr, steps };
}

describe('US-71 AC15 ui-test.sh', () => {
  it('with no names, builds the engine once before the lock, then runs every UI test on a fresh install', () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.steps).toEqual([
      'build-engine',
      'sim-run -- scripts/ui-test.sh',
      'build-for-testing',
      'uninstall',
      'test HealthRoadmapUITests/AlphaUITests/testOne',
      'uninstall',
      'test HealthRoadmapUITests/AlphaUITests/testTwo',
      'uninstall',
      'test HealthRoadmapUITests/BetaUITests/testThree',
    ]);
    expect(r.out).toContain('All UI tests passed.');
  });

  it('runs only the named tests, Class/test, bare or with the bundle prefix, each on a fresh install', () => {
    const r = run('BetaUITests/testThree', 'HealthRoadmapUITests/AlphaUITests/testOne');
    expect(r.status).toBe(0);
    expect(r.steps).toEqual([
      'build-engine',
      'sim-run -- scripts/ui-test.sh BetaUITests/testThree HealthRoadmapUITests/AlphaUITests/testOne',
      'build-for-testing',
      'uninstall',
      'test HealthRoadmapUITests/BetaUITests/testThree',
      'uninstall',
      'test HealthRoadmapUITests/AlphaUITests/testOne',
    ]);
    rmSync(join(dir, 'fake.log'));
    expect(run('testTwo').steps.filter((s) => s.startsWith('test '))).toEqual(['test HealthRoadmapUITests/AlphaUITests/testTwo']);
  });

  it('an unknown name exits 64 before the engine builds or the lock is taken', () => {
    for (const name of ['testMissing', 'BetaUITests/testOne', 'AlphaUITests']) {
      rmSync(join(dir, 'fake.log'), { force: true });
      const r = run('AlphaUITests/testOne', name);
      expect(r.status).toBe(64);
      expect(r.out).toContain(`ui-test.sh: no UI test named ${name}`);
      expect(r.steps).toEqual([]);
    }
  });

  it('a failed test fails the run', () => {
    writeFileSync(join(dir, 'bin', 'xcodebuild'), '#!/bin/sh\necho "** TEST EXECUTE FAILED **"\n', { mode: 0o755 });
    const r = run('testOne');
    expect(r.status).toBe(1);
    expect(r.out).toContain('FAILED: AlphaUITests.testOne');
  });

  it.each([
    ['the assertions it stopped at', 'noise\\nOne.swift:9: error: -[One testOne] : the sheet never appeared\\n** TEST EXECUTE FAILED **', ['    One.swift:9: error: -[One testOne] : the sheet never appeared']],
    ['its last lines when none is named', 'The runner lost the device\\n** TEST EXECUTE FAILED **', ['    The runner lost the device', '    ** TEST EXECUTE FAILED **']],
  ])('a failed test says why: %s', (_, output, why) => {
    writeFileSync(join(dir, 'bin', 'xcodebuild'), `#!/bin/sh\ncase "$*" in *-only-testing:*) printf '${output}\\n'; exit 65;; esac\n`, { mode: 0o755 });
    const r = run('testOne', 'testTwo');
    expect(r.status).toBe(1);
    expect(r.out.trimEnd().split('\n')).toEqual(['FAILED: AlphaUITests.testOne', ...why, 'FAILED: AlphaUITests.testTwo', ...why]);
  });
});
