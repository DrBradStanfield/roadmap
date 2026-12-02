/**
 * US-30 AC1a: a plan over 64 KB arrives whole when get-plan's output is read through a pipe; a closed pipe
 * ends the run quietly, any other write error with exit code 1.
 *
 * The tool ended with `process.exit(code)` straight after its one write. A pipe takes about 64 KB at once
 * and Node sends the rest later, so the exit dropped it: the reader got the first 65,536 bytes and exit 0.
 * The two long-plan rows fail on the old ending; the rows titled `control:` pass on it.
 *
 * Each row runs the real tool as a child process whose output goes through a shell pipe. So the result
 * does not depend on timing, the reader starts only after the tool's write call has returned: a small
 * preload, acting only in the tool's process, tells the reader through a named pipe. Synthetic records only.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordFromValues } from './get-plan';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TSX = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const TOOL = join(ROOT, 'tools', 'get-plan.ts');
const PIPE_SIZE = 65_536;

// Tells the reader once: after the tool's first write to stdout has returned, or when the tool ends.
const TELL_READER = `import { writeFileSync } from 'node:fs';
if (process.argv[1] === process.env.PIPE_TEST_TOOL) {
  let told = false;
  const tell = () => { if (!told) { told = true; writeFileSync(process.env.PIPE_TEST_GATE, 'w'); } };
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (...args) => { const sent = write(...args); tell(); return sent; };
  process.on('exit', tell);
}
`;
// $@ is the tool's command. The reader waits for one byte on the gate, then runs $READER on the pipe.
const THROUGH_PIPE = 'mkfifo "$GATE" && { "$@"; echo $? > "$CODE"; } | { head -c 1 "$GATE" > /dev/null; $READER > "$OUT"; }';

let dir: string;
let runs = 0;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'get-plan-pipe-'));
  writeFileSync(join(dir, 'tell-reader.mjs'), TELL_READER);
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A made-up record with `extraLabs` more distinct lab tests, so the plan can be made as long as a row needs. */
function recordWith(extraLabs: number): string {
  const values = JSON.stringify({ sex: 'female', age: 47, heightCm: 165, values: [
    { metric: 'ldl', value: 3.4, unit: 'mmol/L', date: '2026-06-02' }, { test: 'ferritin', value: 88, unit: 'ug/L', date: '2026-06-02' },
  ] });
  const record = JSON.parse(JSON.stringify(recordFromValues(values, new Date('2026-09-01T09:00:00Z'))));
  const lab = record.labValues.find((l: { metricName: string }) => l.metricName === 'ferritin');
  for (let i = 0; i < extraLabs; i++) record.labValues.push({ ...lab, id: `made-up-${i}`, metricName: `made up test ${i}` });
  const path = join(dir, `record-${extraLabs}.json`);
  writeFileSync(path, JSON.stringify(record));
  return path;
}

/** Run get-plan with its stdout on a shell pipe. `code` is get-plan's own exit code, not the reader's. */
function throughPipe(args: string[], reader = 'cat') {
  const run = join(dir, `run-${runs++}`);
  const shell = spawnSync('/bin/sh', ['-c', THROUGH_PIPE, 'sh', process.execPath, TSX, TOOL, ...args], {
    cwd: dir, encoding: 'utf8', timeout: 110_000,
    env: {
      PATH: process.env.PATH ?? '', TZ: 'UTC', GATE: `${run}.gate`, CODE: `${run}.code`, OUT: `${run}.out`,
      READER: reader, NODE_OPTIONS: `--import=${pathToFileURL(join(dir, 'tell-reader.mjs')).href}`, PIPE_TEST_TOOL: TOOL, PIPE_TEST_GATE: `${run}.gate`,
    },
  });
  const out = readFileSync(`${run}.out`);
  return { shell: shell.status, code: Number(readFileSync(`${run}.code`, 'utf8')), bytes: out.length, text: out.toString('utf8'), stderr: shell.stderr };
}

describe('US-30 AC1a: a plan over 64 KB arrives whole through a pipe', () => {
  it('--json: the whole plan arrives and parses', () => {
    const piped = throughPipe([recordWith(400), '--json']);
    expect(piped.code).toBe(0);
    expect(piped.bytes).toBeGreaterThan(PIPE_SIZE);
    expect(piped.text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(piped.text).labValues.map((l: { label: string }) => l.label)).toContain('made up test 399');
  }, 120_000);

  it('the text report: its last line arrives', () => {
    const piped = throughPipe([recordWith(3000)]);
    expect(piped.code).toBe(0);
    expect(piped.bytes).toBeGreaterThan(PIPE_SIZE);
    expect(piped.text.trimEnd().split('\n').at(-1)).toMatch(/^Record: schemaVersion /);
  }, 120_000);

  it('control: a plan under 64 KB arrives whole through the same pipe', () => {
    const piped = throughPipe([recordWith(0), '--json']);
    expect(piped.code).toBe(0);
    expect(piped.bytes).toBeLessThan(PIPE_SIZE);
    expect(JSON.parse(piped.text).labValues.length).toBeGreaterThan(0);
  }, 120_000);

  it('control: a refused run still ends with exit code 1 and its message', () => {
    const piped = throughPipe([join(dir, 'no-such-record.json'), '--json']);
    expect(piped.shell).toBe(0);
    expect(piped.code).toBe(1);
    expect(piped.bytes).toBe(0);
    expect(piped.stderr).toMatch(/^get_plan: /);
  }, 120_000);

  // Passes on the old ending too. It is here for the listener: without it the new ending prints a stack and exits 1.
  // The plan is several times the pipe's size, so part of the write is still waiting when the reader goes.
  it('control: a reader that closes the pipe after ten bytes ends the run with exit code 0 and nothing on stderr', () => {
    const piped = throughPipe([recordWith(3000), '--json'], 'head -c 10');
    expect(piped.shell).toBe(0);
    expect(piped.code).toBe(0);
    expect(piped.bytes).toBe(10);
    expect(piped.stderr).toBe('');
  }, 120_000);

  // Any other write error is not swallowed. Output on a descriptor opened for reading only fails with EBADF on
  // macOS and Linux alike, so this row needs no platform guard. A full disk (ENOSPC) is not produced here.
  it('a write error other than a closed pipe ends the run with exit code 1 and one line on stderr', () => {
    const record = recordWith(0);
    const readOnly = openSync(record, 'r');
    try {
      const run = spawnSync(process.execPath, [TSX, TOOL, record, '--json'], {
        cwd: dir, encoding: 'utf8', timeout: 110_000, stdio: ['ignore', readOnly, 'pipe'], env: { PATH: process.env.PATH ?? '', TZ: 'UTC' },
      });
      expect(run.status).toBe(1);
      expect(run.stderr).toBe('get_plan: could not write the plan (EBADF).\n');
    } finally {
      closeSync(readOnly);
    }
  }, 120_000);
});
