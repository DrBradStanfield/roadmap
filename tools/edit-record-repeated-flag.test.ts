// US-31 AC10a: edit-record refuses an option given more than once, before it reads the
// record, so `--value 2.1 --value 21` cannot write the second number with no word said.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROADMAP_FILE_NAME } from '../packages/health-core/src/adapter';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '../packages/health-core/src/roadmap-file';
import { parseArgs, run } from './edit-record';

afterEach(() => { vi.restoreAllMocks(); });

function fixture(): RoadmapFile {
  const file = createEmptyFile({ deviceId: 'us31_cli', now: '2026-09-01T09:00:00Z' });
  file.measurements.push(createMeasurement({
    id: 'w1', metricType: 'weight', value: 80, recordedAt: '2026-07-14',
    createdAt: '2026-07-14T08:00:00Z', source: 'manual',
  }));
  return file;
}

/** Runs the CLI on a fresh record; `argv` holds FILE where the record path goes. */
async function cli(argv: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'edit-record-repeat-'));
  const path = join(dir, ROADMAP_FILE_NAME);
  writeFileSync(path, JSON.stringify(fixture()));
  const before = readFileSync(path, 'utf8');
  const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const text = (spy: typeof err) => spy.mock.calls.map((c) => String(c[0])).join('');
  try {
    const code = await run(argv.map((a) => (a === 'FILE' ? path : a)));
    return {
      code, stdout: text(out), stderr: text(err),
      changed: readFileSync(path, 'utf8') !== before,
      backups: readdirSync(dir).filter((n) => n.includes('.bak-')).length,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('US-31 AC10a: an option given twice is refused and nothing is written', () => {
  it('refuses --value 2.1 --value 21 on add: exit 1, the option named, the file and its backups untouched', async () => {
    const result = await cli(['add', 'FILE', '--metric', 'ldl', '--value', '2.1', '--value', '21']);
    expect(result).toEqual({
      code: 1, stdout: '', changed: false, backups: 0,
      stderr: 'edit_record: --value is given twice\n  Give each option once. Nothing was written.\n',
    });
  });

  it('refuses a second --value the range would take, which main writes in place of the first', async () => {
    const result = await cli(['add', 'FILE', '--metric', 'ldl', '--value', '2.1', '--value', '1.2', '--date', '2026-07-15']);
    expect({ code: result.code, stdout: result.stdout, changed: result.changed, backups: result.backups })
      .toEqual({ code: 1, stdout: '', changed: false, backups: 0 });
    expect(result.stderr).toContain('--value is given twice');
  });

  it('refuses a repeated --id on correct and writes nothing', async () => {
    const result = await cli(['correct', 'FILE', '--id', 'w1', '--id', 'w2', '--value', '81']);
    expect({ code: result.code, changed: result.changed, backups: result.backups }).toEqual({ code: 1, changed: false, backups: 0 });
    expect(result.stderr).toContain('--id is given twice');
  });

  it('still adds when each option is given once (control)', async () => {
    const result = await cli(['add', 'FILE', '--metric', 'weight', '--value', '81', '--unit', 'kg', '--date', '2026-07-15']);
    expect(result.code).toBe(0);
    expect(result.changed).toBe(true);
  });

  // Where the repeat sits: the first option, the last, right after a value, every option
  // the CLI takes, and the same value twice.
  it.each([
    ['the first option, repeated at once', ['add', 'rec.json', '--metric', 'ldl', '--metric', 'hdl', '--value', '2.1'], '--metric'],
    ['the last option', ['add', 'rec.json', '--metric', 'weight', '--value', '80', '--date', '2026-07-14', '--date', '2026-07-15'], '--date'],
    ['the same value twice', ['add', 'rec.json', '--metric', 'ldl', '--value', '2.1', '--value', '2.1'], '--value'],
    ['before the record path', ['add', '--test', 'tsh', '--test', 'ferritin', 'rec.json', '--value', '2', '--unit', 'mIU/L'], '--test'],
    ['--diastolic', ['add', 'rec.json', '--metric', 'systolic_bp', '--value', '120', '--diastolic', '80', '--diastolic', '70'], '--diastolic'],
    ['--unit', ['add', 'rec.json', '--metric', 'ldl', '--value', '81', '--unit', 'mg/dL', '--unit', 'mmol/L'], '--unit'],
    ['--expect', ['correct', 'rec.json', '--id', 'w1', '--value', '81', '--expect', '80', '--expect', '79'], '--expect'],
    ['apart, with other options between', ['correct', 'rec.json', '--value', '81', '--id', 'w1', '--expect', '80', '--value', '82'], '--value'],
  ])('refuses %s', (_, argv, flag) => {
    expect(() => parseArgs(argv)).toThrow(`${flag} is given twice`);
  });

  it('still says a dangling repeat needs a value', () => {
    expect(() => parseArgs(['add', 'rec.json', '--metric', 'ldl', '--value', '2.1', '--value'])).toThrow('--value needs a value');
  });

  it('reads every option given once (control)', () => {
    const args = parseArgs(['correct', 'rec.json', '--id', 'w1', '--value', '81', '--unit', 'kg', '--expect', '80']);
    expect(args.flags).toEqual({ '--id': 'w1', '--value': '81', '--unit': 'kg', '--expect': '80' });
  });
});
