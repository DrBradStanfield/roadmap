// US-32 AC72a: the database rules job. The SQL itself runs in that job (Docker); this holds its shape in place.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import yaml from 'js-yaml';
import { describe, expect, it } from 'vitest';
import { EXPECTED, FILES, twoSessionSteps } from '../tools/database-rules-check.mjs';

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
  it('starts Postgres by digest with no network, passes no environment on, and removes it when a step fails', () => {
    const dir = mkdtempSync(join(tmpdir(), 'database-rules-'));
    try {
      // A docker that records its arguments and refuses the first psql.
      writeFileSync(join(dir, 'docker'), `#!/bin/sh\necho "$*" >> "${dir}/log"\ncase "$*" in *psql*) exit 3;; esac\n`);
      chmodSync(join(dir, 'docker'), 0o755);
      const run = spawnSync(process.execPath, [join(ROOT, 'tools/database-rules-check.mjs')], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: 'utf8' });
      expect(run.status).toBe(1);
      const calls = readFileSync(join(dir, 'log'), 'utf8').trim().split('\n');
      expect(calls).toHaveLength(4);
      expect(calls[0]).toMatch(/^run -d --name (database-rules-check-\d+) --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres@sha256:[0-9a-f]{64} -c client_min_messages=warning$/);
      const name = calls[0].split(' ')[3];
      expect(calls[1]).toBe(`exec ${name} pg_isready -q -h 127.0.0.1`);
      expect(calls[2]).toBe(`exec -i ${name} psql -XqAt -v ON_ERROR_STOP=1 -U postgres -f -`);
      expect(calls[3]).toBe(`rm -f -v ${name}`);
    } finally { rmSync(dir, { recursive: true, force: true }); }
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
  });
});
