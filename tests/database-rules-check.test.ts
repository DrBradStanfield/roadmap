// US-32 AC72a: the database rules job. The SQL itself runs in that job (Docker); this holds its shape in place.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { ATTEST_STEPS, EXPECTED, FILES, twoSessionSteps } from '../tools/database-rules-check.mjs';

const ROOT = join(__dirname, '..');
const text = readFileSync(join(ROOT, '.github/workflows/database-rules.yml'), 'utf8');
type Paths = { paths: string[]; branches?: string[] };
const wf = yaml.load(text) as { on: { pull_request: Paths; push: Paths }; permissions: unknown; jobs: Record<string, { steps: unknown[] }> };
const checks = readFileSync(join(ROOT, 'supabase', FILES.checks), 'utf8');

describe('database rules job (US-32 AC72a)', () => {
  it('runs when a file it reads changes, on a PR and on main, or by hand', () => {
    const paths = [...Object.values(FILES).map((f) => `supabase/${f}`), 'tools/database-rules-check.mjs', '.github/workflows/database-rules.yml'].sort();
    expect([...wf.on.pull_request.paths].sort()).toEqual(paths);
    expect([...wf.on.push.paths].sort()).toEqual(paths);
    expect(wf.on.push.branches).toEqual(['main']);
    expect(Object.keys(wf.on).sort()).toEqual(['pull_request', 'push', 'workflow_dispatch']);
  });
  it('holds no secret, reads the repo only, and can fail', () => {
    expect(wf.permissions).toEqual({ contents: 'read' });
    expect(Object.keys(wf.jobs)).toEqual(['database-rules']);
    const job = wf.jobs['database-rules'];
    expect(Object.keys(job).sort()).toEqual(['runs-on', 'steps', 'timeout-minutes']);
    expect(job.steps).toEqual([
      { uses: expect.stringMatching(/^actions\/checkout@[0-9a-f]{40}$/), with: { 'persist-credentials': false } },
      { run: 'node tools/database-rules-check.mjs' },
    ]);
    expect(text).not.toContain('${{');
  });
  const runWith = (cases: string) => { // a docker that records its arguments and does what `cases` (shell) say
    const dir = mkdtempSync(join(tmpdir(), 'database-rules-'));
    writeFileSync(join(dir, 'docker'), `#!/bin/sh\ncd "${dir}"; echo "$*" >> log; touch sql\ncase "$*" in ${cases} esac\n`, { mode: 0o755 });
    const run = spawnSync(process.execPath, [join(ROOT, 'tools/database-rules-check.mjs')], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: 'utf8' });
    const [log, sql] = ['log', 'sql'].map((f) => readFileSync(join(dir, f), 'utf8'));
    rmSync(dir, { recursive: true, force: true });
    return { status: run.status, calls: log.trim().replaceAll(/database-rules-check-\d+/.exec(log)![0], 'NAME').split('\n'), sql };
  };
  const PSQL = 'exec -i NAME psql -XqAt -v ON_ERROR_STOP=1 -U postgres';
  it('starts Postgres by digest with no network, passes no environment on, and removes it when a step fails', () => {
    const { status, calls } = runWith('*psql*) exit 3;;');
    expect([status, ...calls]).toEqual([1, expect.stringMatching(/^run -d --name NAME --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres@sha256:[0-9a-f]{64} -c client_min_messages=warning$/),
      'exec NAME pg_isready -q -h 127.0.0.1', `${PSQL} -f -`, 'rm -f -v NAME']);
  });
  it('applies the rules file twice, runs the checks file, then opens the two sessions and their lock watcher', () => {
    const { status, calls, sql } = runWith(`*psql*' -f -'*) cat >> sql;; *psql*) for i in $(seq 100); do [ $(grep -c 'postgres$' log) -lt 3 ] || exit 3; sleep 0.1; done;;`); // files pass; a session waits (10 s at most) for all three to open, then fails
    expect([status, ...calls.slice(2)]).toEqual([1, `${PSQL} -f -`, ...Array(2).fill(`${PSQL} -f - --single-transaction`), `${PSQL} -f -`, ...Array(3).fill(PSQL), 'rm -f -v NAME']);
    expect(sql).toBe([FILES.standIn, FILES.rules, FILES.rules, FILES.checks].map((f) => readFileSync(join(ROOT, 'supabase', f), 'utf8')).join(''));
  });
  it('reads the two-session checks from the checks file and refuses one it does not know or cannot find', () => {
    const steps = twoSessionSteps(checks);
    expect(steps.filter((s) => s.note)).toHaveLength((checks.match(/^-- .*; +-- /gm) ?? []).length);
    expect(steps.filter((s) => s.who === 'both').map((s) => s.sql.split(/[ (]/)[0])).toEqual(['SET', 'PREPARE', 'SELECT']);
    expect(steps.filter((s) => s.note?.startsWith('waits')).map((s) => s.who)).toEqual(['B', 'B', 'B']);
    expect(steps.filter((s) => s.pause).map((s) => `${s.who} ${s.sql}`)).toEqual(['A COMMIT;']);
    expect(() => twoSessionSteps(checks.replace('-- zero', '-- one'))).toThrow('unknown expected result "one"');
    for (const note of Object.keys(EXPECTED).filter((n) => n !== 'allow')) {
      expect(() => twoSessionSteps(checks.replace(new RegExp(`-- ${note}$`, 'm'), '')), note).toThrow(note === 'ended' ? /ended/ : note);
    }
    expect(() => twoSessionSteps(checks.split('-- Use two psql')[0])).toThrow('no two-session block');
    expect(() => twoSessionSteps(`${checks}-- SELECT 1\n`)).toThrow('unfinished statement');
    const parts = checks.split('-- COMMIT;\n'); // without one of its three COMMITs, the wait before it is never released
    for (const i of [1, 2, 3]) expect(() => twoSessionSteps([parts.slice(0, i), parts.slice(i)].map((p) => p.join('-- COMMIT;\n')).join(''))).toThrow('a waiting step was never released');
  });
  it.each(['app_attest_use', 'android_attest_use'])('checks each answer %s can give, and releases each request it makes wait (US-52 AC4, US-84 AC2)', (name) => {
    const rule = new RegExp(`FUNCTION ${name}\\([\\s\\S]*?\\n\\$\\$;`).exec(readFileSync(join(ROOT, 'supabase', FILES.rules), 'utf8'))![0];
    const answers = [...rule.matchAll(/(?:RETURN|THEN|ELSE) '(\w+)'/g)].map((m) => m[1]);
    const asks = `SELECT ${name}(`;
    expect([...new Set(ATTEST_STEPS.filter((s) => s.sql.startsWith(asks)).map((s) => s.want))].sort()).toEqual([...new Set(answers)].sort());
    const waits = ATTEST_STEPS.flatMap((s, i) => (s.sql.startsWith(asks) && s.note?.startsWith('waits') ? [`${s.who} ${s.want}, then ${ATTEST_STEPS[i + 1]?.who} ${ATTEST_STEPS[i + 1]?.sql}`] : []));
    expect(waits).toEqual(['B stale, then A COMMIT;', 'B limit, then A COMMIT;']);
  });
});
