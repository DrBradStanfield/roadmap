/**
 * US-64 AC11 + AC12: ci.yml's shape. The suite is split over runners, and the
 * one check auto-ship waits for (`test`) must still mean "everything passed".
 * A `test` job without `if: always()` is skipped when a shard fails, and a
 * skipped job is not a red one; a shard count that disagrees with the matrix
 * silently drops or repeats test files.
 */
import { readCode } from './source-code.mjs';
import { describe, it, expect } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';
import { interpolate, evalExpr } from './gh-expr';
import { checks, runChecks } from '../scripts/typecheck-all.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ciText = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
type Workflow = {
  on: Record<string, unknown>;
  concurrency?: { group: string; 'cancel-in-progress'?: boolean };
  jobs: Record<string, { if?: string; needs?: string[]; 'timeout-minutes'?: number; strategy?: { matrix: Record<string, unknown> } }>;
};
const ciYaml = yaml.load(ciText) as Workflow;
const ci = ciText
  .split('\n')
  .filter((l) => !l.trim().startsWith('#'))
  .join('\n');

/** The text of one top-level job, from its `  name:` line to the next job. */
const job = (name: string) => {
  const m = ci.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z-]+:\\n|(?![\\s\\S]))`, 'm'));
  if (!m) throw new Error(`no job ${name}`);
  return m[1];
};

type Step = { if?: string; run?: string; env?: Record<string, string>; 'continue-on-error'?: boolean };
/** The one step of a parsed job whose script matches, checked to run whenever its job does. */
const gateStep = (jobName: string, match: RegExp) => {
  const found = (ciYaml.jobs[jobName] as unknown as { steps: Step[] }).steps.filter((s) => match.test(s.run ?? ''));
  expect(found, `${jobName} ${match}`).toHaveLength(1);
  expect(found[0].if, `${jobName} ${match}`).toBeUndefined();
  expect(found[0]['continue-on-error'], `${jobName} ${match}`).toBeUndefined();
  return found[0];
};

describe('ci.yml jobs (US-64 AC12)', () => {
  it('US-07 AC1: the checks job runs the clinical sync check against the base, with history fetched first', () => {
    const steps = job('checks');
    const at = steps.indexOf('npm run check:clinical-sync -- "${BASE}"');
    expect(at).toBeGreaterThan(-1);
    const step = steps.slice(steps.lastIndexOf('- name:', at), at);
    expect(step).toContain('BASE: ${{ github.event.pull_request.base.sha || github.event.before }}');
    expect(step).toContain('git fetch --no-tags --filter=blob:none --unshallow origin');
    expect(step).not.toContain('continue-on-error');
  });

  it('splits the whole suite over exactly as many shards as the matrix runs', () => {
    const unit = job('unit');
    const shards = unit.match(/shard: \[([\d, ]+)\]/)![1].split(',').map((n) => Number(n.trim()));
    const total = Number(unit.match(/npm run test:all -- --shard=\$\{\{ matrix\.shard \}\}\/(\d+)/)![1]);
    expect(shards).toEqual(Array.from({ length: total }, (_, i) => i + 1));
    expect(unit).toMatch(/fail-fast: false/);
  });

  it('PRs run in UTC; main and the 03:00 nightly add a zone behind UTC; manual runs and the 12:00 nightly add Auckland to both; every test starts in a non-US language (US-64 AC22)', () => {
    const unit = job('unit');
    // A non-schedule event has no github.event.schedule: GitHub reads it as null, and null == '0 12 * * *' is false.
    const tz = (event_name: string, schedule?: string) =>
      interpolate(String(ciYaml.jobs.unit.strategy!.matrix.tz), { github: { event_name, event: schedule ? { schedule } : {} } });
    expect(tz('pull_request')).toEqual(['UTC']);
    expect(tz('push')).toEqual(['UTC', 'America/Los_Angeles']);
    expect(tz('schedule', '0 3 * * *')).toEqual(['UTC', 'America/Los_Angeles']);
    // A superset of a push run's zones: Pages accepts any green `test` on main's sha, and Deploy a manual run when there is no push run.
    // A manual run re-checks an Auckland-only failure without waiting for the 12:00 nightly.
    expect(tz('workflow_dispatch')).toEqual(['UTC', 'America/Los_Angeles', 'Pacific/Auckland']);
    expect(tz('schedule', '0 12 * * *')).toEqual(['UTC', 'America/Los_Angeles', 'Pacific/Auckland']);
    expect((ciYaml.on.schedule as { cron: string }[]).map((s) => s.cron)).toEqual(['0 3 * * *', '0 12 * * *']);
    expect(unit).toMatch(/TZ: \$\{\{ matrix\.tz \}\}/);
    const config = readCode(join(ROOT, 'vitest.config.ts'));
    expect(config).toMatch(/setupFiles: \['\.\/tests\/setup-locale\.ts'\]/);
    expect(navigator.language).toBe('en-GB');
  });
  it('zone-free tests run on the UTC leg only, and every run has a UTC leg (TA-W13)', () => {
    const unit = ciYaml.jobs.unit as unknown as { env: Record<string, string>; strategy: { matrix: { tz: string } } };
    const leg = (tz: string) => interpolate(unit.env.ZONE_FREE_TESTS, { matrix: { tz } });
    expect(leg('UTC')).toBe('run');
    expect(leg('America/Los_Angeles')).toBe('skip');
    expect(leg('Pacific/Auckland')).toBe('skip');
    // The skipped legs are safe only because every event's zone list still holds UTC.
    // Every real trigger, and every cron of the schedule, so a new one cannot drop UTC unseen.
    const events = Object.keys(ciYaml.on).flatMap((e) =>
      e === 'schedule' ? (ciYaml.on.schedule as { cron: string }[]).map((s) => [e, s.cron]) : [[e]]);
    expect(events.length).toBeGreaterThanOrEqual(5);
    for (const [event_name, schedule] of events) {
      const zones = interpolate(unit.strategy.matrix.tz, { github: { event_name, event: schedule ? { schedule } : {} } });
      expect(zones, `${event_name} ${schedule ?? ''}`).toContain('UTC');
    }
    // The test reads exactly that value, so an unset variable (a local run) still runs the build.
    const bundles = readCode(join(ROOT, 'widget-src/us-products-bundles.test.ts'));
    expect(bundles).toContain("it.skipIf(process.env.ZONE_FREE_TESTS === 'skip')('the Pages build carries none of them");
  });

  it('`test` always runs and passes only when the checks and every shard succeeded', () => {
    const test = job('test');
    expect(test).toMatch(/if: always\(\)/);
    expect(test).toMatch(/needs: \[checks, unit\]/);
    expect(test).toContain('CHECKS: ${{ needs.checks.result }}');
    expect(test).toContain('UNIT: ${{ needs.unit.result }}');
    expect(test).toMatch(/\[ "\$\{CHECKS\}" = success \] && \[ "\$\{UNIT\}" = success \]/);
    // A job or step allowed to fail reports success to `needs`, so `test` would go green over a red shard.
    expect(job('checks')).not.toMatch(/continue-on-error/);
    expect(job('unit')).not.toMatch(/continue-on-error/);
  });

  it("`test`'s own step exits non-zero unless both results are success, whatever its text says", () => {
    const step = gateStep('test', /CHECKS/);
    const results = ['success', 'failure', 'cancelled', 'skipped'];
    for (const CHECKS of results) {
      for (const UNIT of results) {
        // GitHub runs a step with no `shell:` as `bash -e`.
        const r = spawnSync('bash', ['-e', '-c', step.run!], { env: { PATH: process.env.PATH, CHECKS, UNIT }, encoding: 'utf8' });
        expect(r.status === 0, `${CHECKS} ${UNIT}`).toBe(CHECKS === 'success' && UNIT === 'success');
      }
    }
  });

  it("each shard's suite step runs whenever its job does", () => {
    gateStep('unit', /test:all/);
  });

  it('a newer push to a PR cancels its older run; main, manual and nightly runs each get their own lane (US-46 AC18)', () => {
    const lane = (event_name: string, number?: number) =>
      interpolate(ciYaml.concurrency!.group, {
        github: { event_name, run_id: '777', event: number ? { pull_request: { number } } : {} },
      });
    expect(ciYaml.concurrency!['cancel-in-progress']).toBe(true);
    expect(lane('pull_request', 42)).toBe('ci-42');
    for (const event of ['push', 'workflow_dispatch', 'schedule']) expect(lane(event), event).toBe('ci-777');
  });

  it('every job has a time limit, so a hung runner frees its slot (US-46 AC18)', () => {
    for (const [name, j] of Object.entries(ciYaml.jobs)) {
      expect(j['timeout-minutes'], name).toBeGreaterThan(0);
    }
    expect(ciYaml.jobs.test.if).toBe('always()');
    expect(ciYaml.jobs.test.needs).toEqual(['checks', 'unit']);
  });

  it('each shard writes its timing and a warn-only step reads it, whatever the tests did (US-64 AC36)', () => {
    const unit = job('unit');
    // Naming a reporter drops vitest's defaults: the failure annotations flake-watch reads must stay.
    expect(unit).toContain('--reporter=default --reporter=github-actions --reporter=./tools/test-time-budget.mjs');
    expect(unit).toMatch(/if: always\(\)\n\s+env:\n\s+LABEL: shard \$\{\{ matrix\.shard \}\}\/6, \$\{\{ matrix\.tz \}\}\n\s+run: node tools\/test-time-budget\.mjs test-timing\.json "\$\{LABEL\}"/);
  });

  it('flake-watch runs only on a main rerun whose `test` passed, read-only, and gates nothing (US-64 AC36)', () => {
    const fw = ciYaml.jobs['flake-watch'];
    const runs = (ref: string, run_attempt: string, result: string) =>
      Boolean(evalExpr(fw.if!, { github: { ref, run_attempt }, needs: { test: { result } } }));
    expect(runs('refs/heads/main', '2', 'success')).toBe(true);
    expect(runs('refs/heads/main', '1', 'success')).toBe(false);
    expect(runs('refs/heads/main', '3', 'failure')).toBe(false);
    expect(runs('refs/pull/42/merge', '2', 'success')).toBe(false);
    expect(fw.needs).toEqual(['test']);
    // merge-gated judges main by the run's conclusion: a failed or hung flake-watch must not turn a green rerun red.
    expect((fw as { 'continue-on-error'?: boolean })['continue-on-error']).toBe(true);
    const text = job('flake-watch');
    expect(text).toContain('RUN_ID: ${{ github.run_id }}');
    expect(text).toContain('run: node tools/flake-watch.mjs "${RUN_ID}"');
    expect(text).not.toMatch(/permissions|secrets\./);
    expect(ciYaml.jobs.test.needs).not.toContain('flake-watch');
  });

  it('the checks job keeps every gate the single job had, plus the story gate (AC11)', () => {
    const checks = job('checks');
    for (const step of [
      'npm run rebuild-index',
      'npx audit-ci@',
      '/tmp/gitleaks dir .',
      'npm run typecheck:all',
      'npm run build\n',
      'npm run build:widget',
      'scripts/build-user-stories-html.ts --check-against "${BASE}"',
    ]) {
      expect(checks, step).toContain(step);
    }
    expect(checks).toContain('BASE: ${{ github.event.pull_request.base.sha || github.event.before }}');
    expect(checks).not.toContain('test:all');
  });

  it('checks builds both storefront groups before requiring their tests', () => {
    const step = gateStep('checks', /^npx vitest run /);
    expect(step.env?.REQUIRE_STOREFRONT).toBe('true');
    for (const file of ['tests/safari-floor-apis.test.ts', 'widget-src/us-products-bundles.test.ts', 'widget-src/src/lib/sentry-bundles.test.ts']) {
      expect(step.run!.split(/\s+/)).toContain(file);
    }
    for (const build of [/^npm run build:shopify-prod$/, /^npm run build:widget$/]) {
      expect(job('checks').indexOf(gateStep('checks', build).run!)).toBeLessThan(job('checks').indexOf(step.run!));
    }
  });

  it('the checks job has one gitleaks step, which scans the files and the commits since the base, and each scan exits 1 on any finding', () => {
    const step = gateStep('checks', /gitleaks/);
    expect(step.run).toMatch(/^set -euo pipefail$/m);
    // The scan is the line that runs the binary; where it is installed and which mode it scans in may change.
    const scans = step.run!.split('\n').map((l) => l.trim()).filter((l) => /(^|\/)gitleaks$/.test(l.split(/\s+/)[0]));
    expect(scans.map((l) => l.split(/\s+/)[1])).toEqual(['dir', 'git']);
    expect(scans[1]).toContain('--log-opts="${BASE}..HEAD"');
    // The commits are read by git first, so one that cannot be read stops the step.
    expect(step.run).toMatch(/^git log -p "\$\{BASE\}\.\.HEAD" > \/dev\/null\n.*gitleaks git /m);
    for (const scan of scans) {
      const args = scan.split(/\s+/);
      expect(args.filter((a) => a.startsWith('--exit-code'))).toEqual(['--exit-code']);
      expect(args[args.indexOf('--exit-code') + 1]).toBe('1');
      // Nothing after the scan on its line can turn a finding into a pass.
      expect(scan).not.toMatch(/[|;&#]/);
    }
  });
});

/**
 * CI tidy (Brad 2026-11-26, docs/decisions-for-brad.md "One workflow PR for CI tidying"): CI and Deploy share
 * one typecheck list. (The Pages smoke stays inline in deploy.yml: a gate's definition stays in an owner-only file.)
 */
describe('one typecheck list (CI tidy, 2026-11-26)', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const deploy = readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8')
    .split('\n')
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');

  it('typecheck:all runs the four projects CI and Deploy each listed before, and the tools (US-64 AC56)', () => {
    expect(pkg.scripts['typecheck:all']).toBe('node scripts/typecheck-all.mjs');
    expect(pkg.scripts['typecheck:server']).toBe('tsc --noEmit -p tsconfig.server.json');
    expect(Object.values(checks).map(([bin, ...args]) => [basename(bin), ...args].join(' '))).toEqual([
      'tsc --noEmit -p widget-src/tsconfig.json',
      'tsc --noEmit -p packages/health-core/tsconfig.json',
      'tsc --noEmit -p packages/health-core/tsconfig.tests.json',
      'tsc --noEmit -p tsconfig.server.json',
      'tsc --noEmit -p tsconfig.server-tests.json',
      'tsc --noEmit -p tsconfig.engine.json',
      'tsc --noEmit -p tsconfig.engine-tests.json',
      'tsc --noEmit -p tsconfig.tools.json',
    ]);
  });

  it('waits for all checks and reports both failures with their names', async () => {
    const lines: string[] = [];
    const pass = ['-e', 'process.exit(0)'];
    expect(await runChecks({ pass })).toBe(0);
    expect(await runChecks({ fail: ['-e', 'process.exit(1)'], pass })).toBe(1);
    expect(await runChecks({
      pass,
      first: ['-e', 'console.error("one"); process.exitCode = 1'],
      last: ['-e', 'setTimeout(() => console.log("two"), 20); process.exitCode = 2'],
    }, (line: string) => lines.push(line))).toBe(1);
    expect(lines.sort()).toEqual(['[first] one', '[last] two']);
  });

  it('ci.yml and deploy.yml both run typecheck:all and no tsc project of their own', () => {
    expect(job('checks')).toContain('- run: npm run typecheck:all\n');
    expect(deploy).toContain('run: npm run typecheck:all\n');
    for (const text of [ci, deploy]) {
      expect(text).not.toMatch(/tsc --noEmit|npm run typecheck:(server|engine)/);
    }
  });
});

/**
 * TA-X03 (Brad 2026-11-13): a nightly run of the whole suite in a shuffled order, with its seed printed. It lives
 * in its own file so its failure cannot stop the line: tools/merge-gated.sh reads only ci.yml runs on main.
 */
describe('ci-shuffle.yml: the nightly shuffled run (TA-X03)', () => {
  const text = readFileSync(join(ROOT, '.github/workflows/ci-shuffle.yml'), 'utf8');
  const wf = yaml.load(text) as Workflow & { permissions: Record<string, string> };

  it('runs nightly and by hand, never on a pull request or a push', () => {
    expect(Object.keys(wf.on).sort()).toEqual(['schedule', 'workflow_dispatch']);
    expect((wf.on.schedule as { cron: string }[]).length).toBe(1);
    // One fixed lane: a second run queues behind the first instead of cancelling it.
    expect(wf.concurrency).toEqual({ group: 'ci-shuffle', 'cancel-in-progress': false });
  });

  it('has no job named `test` and only read permission, so it gates no merge, ship or deploy', () => {
    expect(Object.keys(wf.jobs)).toEqual(['shuffled']);
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(wf.jobs.shuffled['timeout-minutes']).toBeGreaterThan(0);
    // merge-gated's stop-the-line check reads ci.yml runs only, so this file's red run cannot stop the line.
    const gate = readCode(join(ROOT, 'tools/merge-gated.sh'));
    expect(gate).toContain('gh run list --workflow ci.yml --branch main');
    expect(gate).not.toContain('ci-shuffle');
  });

  it('runs every test file unsharded, shuffled, with a printed seed that a manual run can repeat', () => {
    const steps = (wf.jobs.shuffled as unknown as { steps: Step[] }).steps;
    const step = steps.find((s) => s.run?.includes('test:all'))!;
    expect(step.run).toContain('npm run test:all -- --sequence.shuffle --sequence.seed="${SEED}"');
    expect(step.run).not.toContain('--shard');
    expect(step.run).toMatch(/echo "Shuffle seed: \$\{SEED\}/);
    for (const build of ['npm run build:shopify-prod', 'npm run build:widget']) {
      expect(steps.slice(0, steps.indexOf(step))).toContainEqual({ run: build });
    }
    // The input reaches the shell through env and is checked to be digits, never interpolated into the script.
    expect(step.env).toEqual({ REQUIRE_STOREFRONT: 'true', SEED_INPUT: '${{ inputs.seed }}' });
    expect(step.run).not.toContain('${{');
    const seed = (input: string) =>
      spawnSync('bash', ['-c', step.run!.split('\n').slice(0, 6).join('\n') + '\necho "SEED=${SEED}"'], {
        env: { PATH: process.env.PATH, SEED_INPUT: input, GITHUB_STEP_SUMMARY: '/dev/null' },
        encoding: 'utf8',
      });
    expect(seed('12345').stdout).toContain('SEED=12345');
    expect(seed('').stdout).toMatch(/SEED=\d{10}/);
    const bad = seed('1; touch pwned');
    expect(bad.status).toBe(2);
    expect(bad.stdout).toContain('seed must be digits only');
  });
});

/**
 * US-46 AC18 (Claude Review volume, Brad 2026-11-12): no review on a push to a PR that carries `hold`.
 * Label events start nothing and cancel nothing: adding `hold` one second after
 * `opened` (gh pr create --label hold) used to cancel that review, leaving a
 * CANCELLED `review` that merge-gated refuses (exit 9) until a re-run.
 */
describe('claude-review.yml triggers and lane (US-46 AC18)', () => {
  const review = yaml.load(readFileSync(join(ROOT, '.github/workflows/claude-review.yml'), 'utf8')) as Workflow;
  const ctx = (action: string, labels: string[] = [], label?: string) => ({
    github: {
      run_id: '777',
      repository: 'o/r',
      event: {
        action,
        label: label ? { name: label } : undefined,
        pull_request: { number: 42, head: { ref: 'claude/x', repo: { full_name: 'o/r' } }, labels: labels.map((name) => ({ name })) },
      },
    },
  });
  const runs = (c: ReturnType<typeof ctx>) => Boolean(evalExpr(review.jobs.review.if!, c));
  const lane = (c: ReturnType<typeof ctx>) => interpolate(review.concurrency!.group, c);

  it('fires on opened and synchronize only, never a label event', () => {
    expect((review.on.pull_request as { types: string[] }).types).toEqual(['opened', 'synchronize']);
  });

  it('reviews opened and synchronize, never a held PR, never a label event', () => {
    expect(runs(ctx('opened'))).toBe(true);
    expect(runs(ctx('synchronize', ['docs']))).toBe(true);
    expect(runs(ctx('synchronize', ['hold']))).toBe(false);
    expect(runs(ctx('opened', ['hold']))).toBe(false);
    expect(runs(ctx('labeled', ['hold'], 'hold'))).toBe(false);
    expect(runs(ctx('labeled', ['docs'], 'docs'))).toBe(false);
    // The branch and same-repo gates still hold.
    const fork = ctx('opened');
    fork.github.event.pull_request.head.repo.full_name = 'someone/else';
    expect(runs(fork)).toBe(false);
    const human = ctx('opened');
    human.github.event.pull_request.head.ref = 'feature/x';
    expect(runs(human)).toBe(false);
  });

  it('first re-reads the live labels, and a held PR runs no review step', () => {
    const steps = (review.jobs.review as unknown as { steps: { id?: string; if?: string; uses?: string; run?: string }[] }).steps;
    expect(steps[0].id).toBe('hold');
    expect(steps[0].uses).toBeUndefined();
    expect(steps[0].run).toContain('sleep 5');
    expect(steps[0].run).toContain('issues/$PR/labels');
    expect(steps[0].run).toContain('held=true');
    // Every later step, the checkout and the paid review included, is gated on it.
    expect(steps.length).toBeGreaterThan(1);
    for (const s of steps.slice(1)) {
      const run = (held: string) => Boolean(evalExpr(s.if!, { steps: { hold: { outputs: { held } } } }));
      expect(run('true')).toBe(false);
      expect(run('')).toBe(true);
    }
    expect(steps.some((s) => s.uses?.startsWith('anthropics/claude-code-action@'))).toBe(true);
  });

  // Runs the hold step's own script (read from the YAML) under a fake `gh` and `sleep`, as
  // deploy-pages-smoke-wait.test.ts does. The fake answers one label name per line, as --jq does.
  const runHoldStep = (labels: string[] | 'gh-fails') => {
    const dir = mkdtempSync(join(tmpdir(), 'review-hold-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), '#!/bin/sh\necho "$*" >> "$LOG"\n[ "$FAIL" = 1 ] && { echo "HTTP 502" >&2; exit 1; }\nprintf "%s" "$LABELS"\n');
    writeFileSync(join(bin, 'sleep'), '#!/bin/sh\nexit 0\n');
    for (const f of ['gh', 'sleep']) chmodSync(join(bin, f), 0o755);
    const out = join(dir, 'output');
    const log = join(dir, 'calls.log');
    writeFileSync(out, '');
    writeFileSync(log, '');
    const steps = (review.jobs.review as unknown as { steps: { run?: string }[] }).steps;
    writeFileSync(join(dir, 'step.sh'), steps[0].run!);
    const r = spawnSync('bash', ['-e', join(dir, 'step.sh')], {
      env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: out, LOG: log, REPO: 'o/r', PR: '42',
        FAIL: labels === 'gh-fails' ? '1' : '0', LABELS: labels === 'gh-fails' ? '' : labels.map((l) => `${l}\n`).join('') },
      encoding: 'utf8',
    });
    return { code: r.status, stdout: r.stdout, output: readFileSync(out, 'utf8'), calls: readFileSync(log, 'utf8') };
  };

  it('the hold step marks a PR labelled exactly `hold` as held, and says so', () => {
    const r = runHoldStep(['docs', 'hold']);
    expect(r.code).toBe(0);
    expect(r.output).toBe('held=true\n');
    expect(r.stdout).toContain("Review skipped: PR 42 carries the 'hold' label.");
    expect(r.calls).toBe('api --paginate repos/o/r/issues/42/labels --jq .[].name\n');
  });

  it('labels that only contain the word, or no labels, are not held, so the review runs', () => {
    for (const labels of [['on-hold', 'hold-me'], []]) {
      const r = runHoldStep(labels);
      expect(r.code).toBe(0);
      expect(r.output).toBe('');
      expect(r.stdout).not.toContain('Review skipped');
    }
  });

  it('a failed labels read is not held, so the review runs (fails open by design)', () => {
    const r = runHoldStep('gh-fails');
    expect(r.code).toBe(0);
    expect(r.output).toBe('');
  });

  it('a newer push cancels the older review in the PR lane', () => {
    expect(review.concurrency!['cancel-in-progress']).toBe(true);
    const pr = lane(ctx('opened'));
    expect(lane(ctx('synchronize'))).toBe(pr);
    expect(pr).toBe('claude-review-42');
  });
});

describe('the two report-only runs (US-64 AC64, US-07 AC41)', () => {
  const load = (file: string) => yaml.load(readFileSync(join(ROOT, '.github/workflows', file), 'utf8')) as Workflow & { permissions: Record<string, string> };

  it.each([
    ['clock-ahead.yml', 'ahead', ['schedule', 'workflow_dispatch'], "faketime -f '+35d' npm run test:all"],
    ['citations-monthly.yml', 'citations', ['schedule', 'workflow_dispatch'], 'node tools/retraction-check.mjs'],
  ])('%s reads only, has no job named `test`, and runs its one command', (file, job, on, command) => {
    const wf = load(file);
    expect(Object.keys(wf.on).sort()).toEqual(on);
    expect(Object.keys(wf.jobs)).toEqual([job]);
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect((wf.jobs[job] as unknown as { steps: Step[] }).steps.at(-1)!.run).toContain(command);
  });

  it('the clock-ahead run fails unless the clock really moved', () => {
    const run = (load('clock-ahead.yml').jobs.ahead as unknown as { steps: Step[] }).steps.at(-1)!.run!;
    expect(run.indexOf('[ $((ahead - real)) -ge $((34 * 86400)) ]')).toBeGreaterThan(0);
    expect(run.indexOf('npm run test:all')).toBeGreaterThan(run.indexOf('34 * 86400'));
  });
});
