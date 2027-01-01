import { readCode } from '../tests/source-code.mjs';
import { describe, it, expect, vi } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bloodTestRows } from '@roadmap/health-core/blood-tests';
import { createEmptyFile, createMeasurement, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { mergeLongitudinalInputs } from '@roadmap/health-core/mappings';
import { RoadmapStore } from '../widget-src/src/storage/roadmap-store';
import { MemoryAdapter, MemoryCloud } from '../packages/health-core/src/memory-adapter';
import { ROADMAP_FILE_NAME } from '../packages/health-core/src/adapter';
import { FileAdapter } from '../packages/health-core/src/file-adapter';
import { run } from './edit-record';
import { run as runGetPlan } from './get-plan';
import { REPO_ROOT, tsxSpawn } from './test-helpers';

const CTX = { deviceId: 'us31_cli', now: '2026-09-01T09:00:00Z' };

function fixture(): RoadmapFile {
  const file = createEmptyFile(CTX);
  Object.assign(file.profile, { sex: 'male', birthYear: 1971, birthMonth: 3, heightCm: 178, unitSystem: 'si' });
  file.measurements.push(createMeasurement({
    id: 'm1', metricType: 'ldl', value: 3.4, recordedAt: '2026-07-14',
    createdAt: '2026-07-14T08:00:00Z', source: 'lab_import',
  }));
  return file;
}

async function captureRun(
  argv: string[],
  runner: (argv: string[]) => number | Promise<number> = run,
): Promise<{ code: number; stdout: string; stderr: string }> {
  const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const text = (spy: typeof err) => spy.mock.calls.map((c) => String(c[0])).join('');
  try {
    return { code: await runner(argv), stdout: text(out), stderr: text(err) };
  } finally {
    err.mockRestore();
    out.mockRestore();
  }
}

function writeFixture(file: RoadmapFile = fixture()): { dir: string; path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'edit-record-'));
  const path = join(dir, ROADMAP_FILE_NAME);
  writeFileSync(path, JSON.stringify(file));
  return { dir, path };
}

const read = (path: string): RoadmapFile => JSON.parse(readFileSync(path, 'utf8'));
const coreRows = (path: string) => read(path).labValues.filter((l) => l.core === true);
const backups = (dir: string) => readdirSync(dir).filter((n) => n.includes('.bak-'));

describe('US-02 AC16 — add and a blood pressure', () => {
  // The merge orders rows from one write by random id.
  const bp = (path: string) => read(path).measurements.filter((m) => m.metricType.endsWith('_bp')).map((m) => [m.metricType, m.value, m.status]).sort();

  it('refuses half a blood pressure, says how to give both, and writes nothing', async () => {
    const { dir, path } = writeFixture();
    const result = await captureRun(['add', path, '--metric', 'systolic_bp', '--value', '120', '--date', '2026-08-14']);
    expect(result.code).toBe(1);
    expect(result.stderr).toBe('edit_record: A blood pressure needs both numbers.\n  Nothing was written. Give both numbers: --metric systolic_bp --value <top> --diastolic <bottom>.\n');
    expect(bp(path)).toEqual([]);
    expect(backups(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('adds both numbers with --diastolic, echoing each row; --diastolic goes with systolic_bp only', async () => {
    const { dir, path } = writeFixture();
    const result = await captureRun(['add', path, '--metric', 'systolic_bp', '--value', '120', '--diastolic', '80', '--date', '2026-08-14']);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^Added systolic_bp 120 mmHg on 2026-08-14 — new row \S+\nAdded diastolic_bp 80 mmHg on 2026-08-14 — new row \S+\n/);
    expect(bp(path)).toEqual([['diastolic_bp', 80, 'active'], ['systolic_bp', 120, 'active']]);
    const wrong = await captureRun(['add', path, '--metric', 'weight', '--value', '80', '--diastolic', '80', '--date', '2026-08-15']);
    expect([wrong.code, wrong.stderr]).toEqual([1, 'edit_record: --diastolic goes with --metric systolic_bp\n  Give both numbers: --metric systolic_bp --value <top> --diastolic <bottom>.\n']);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('US-31 AC1/AC5 — add', () => {
  it('US-06 AC18: a PSA of 2.96, below the line, echoes 2.96, as the app prints it, not 3.0', async () => {
    const { dir, path } = writeFixture();
    const result = await captureRun(['add', path, '--metric', 'psa', '--value', '2.96', '--date', '2026-08-14']);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^Added psa 2\.96 ng\/mL on 2026-08-14/);
    rmSync(dir, { recursive: true, force: true });
  });

  it('adds a core metric in SI and reports the row it wrote', async () => {
    const { dir, path } = writeFixture();
    const result = await captureRun(['add', path, '--metric', 'hdl', '--value', '1.2', '--date', '2026-08-14']);

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^Added hdl 1\.2 mmol\/L on 2026-08-14 — new row \S+/);
    const row = coreRows(path).find((l) => l.metricName === 'hdl')!;
    expect(row).toMatchObject({ value: 1.2, unit: 'mmol/L', status: 'active', source: 'manual', correctsId: null });
    expect(read(path).measurements).toEqual([]);
    expect(result.stdout).toContain(row.id);
    rmSync(dir, { recursive: true, force: true });
  });

  it('converts a value given in the other unit system, and refuses a unit that is neither', async () => {
    const { dir, path } = writeFixture();
    expect((await captureRun(['add', path, '--metric', 'ldl', '--value', '81', '--unit', 'mg/dL', '--date', '2026-08-14'])).code).toBe(0);
    expect(coreRows(path).find((l) => l.recordedAt === '2026-08-14')!.value).toBeCloseTo(81 / 38.67, 6);

    expect((await captureRun(['add', path, '--metric', 'ldl', '--value', '81', '--unit', 'mg/dL', '--date', '2026-08-15'])).stdout)
      .toContain('Added ldl 2.1 mmol/L on 2026-08-15');

    const bad = await captureRun(['add', path, '--metric', 'ldl', '--value', '2.1', '--unit', 'furlongs', '--date', '2026-08-16']);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('mmol/L or mg/dL');
    rmSync(dir, { recursive: true, force: true });
  });

  it('US-05 AC1: reads Lp(a) in mg/dL (a US report) and in mg/L (an NZ report)', async () => {
    const { dir, path } = writeFixture();
    expect((await captureRun(['add', path, '--metric', 'lpa', '--value', '156', '--unit', 'mg/dL', '--date', '2026-08-14'])).code).toBe(0);
    expect((await captureRun(['add', path, '--metric', 'lpa', '--value', '93', '--unit', 'mg/L', '--date', '2026-08-15'])).code).toBe(0);
    const lpa = (day: string) => coreRows(path).find((l) => l.metricName === 'lpa' && l.recordedAt === day)!.value;
    expect(lpa('2026-08-14')).toBeCloseTo(390, 9);
    expect(lpa('2026-08-15')).toBeCloseTo(23.25, 9);
    rmSync(dir, { recursive: true, force: true });
  });

  it('adds a lab test under its catalogue key, keeping the lab’s own unit', async () => {
    const { dir, path } = writeFixture();
    expect((await captureRun(['add', path, '--test', 'Ferritin', '--value', '210', '--unit', 'µg/L', '--date', '2026-08-14'])).code).toBe(0);

    expect(read(path).labValues[0]).toMatchObject({ metricName: 'ferritin', value: 210, unit: 'µg/L', status: 'active' });
    expect((await captureRun(['add', path, '--test', 'tsh', '--value', '2.3'])).code).toBe(1);
    rmSync(dir, { recursive: true, force: true });
  });

  it('US-21 phase 3 — the add receipt echoes the unit the row was STORED in, not the one typed', async () => {
    const { dir, path } = writeFixture();
    const result = await captureRun(['add', path, '--test', 'Vitamin D', '--value', '32', '--unit', 'ng/mL', '--date', '2026-08-14']);

    expect(result.code).toBe(0);
    expect(read(path).labValues[0]).toMatchObject({ metricName: 'vitamin_d', value: 79.872, unit: 'nmol/L' });
    expect(result.stdout).toContain('Added vitamin_d 79.872 nmol/L on 2026-08-14');
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses an occupied slot, naming the row and how to correct it', async () => {
    const { dir, path } = writeFixture();
    const before = readFileSync(path, 'utf8');

    const result = await captureRun(['add', path, '--metric', 'ldl', '--value', '2.1', '--date', '2026-07-14']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('ldl already has a value on 2026-07-14');
    expect(result.stderr).toContain('row m1');
    expect(result.stderr).toContain('correct');
    expect(result.stderr).not.toMatch(/\n\s+at /);

    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(backups(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses an out-of-range value with the range in the message', async () => {
    const { dir, path } = writeFixture();
    const result = await captureRun(['add', path, '--metric', 'ldl', '--value', '9999', '--date', '2026-08-14']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('12.9');
    expect(read(path).measurements.length).toBe(1);
    rmSync(dir, { recursive: true, force: true });
  });

  it('US-21 AC26: refuses a blood test past its plausible range in the typed words, writing nothing', async () => {
    const { dir, path } = writeFixture();
    const before = readFileSync(path, 'utf8');
    const result = await captureRun(['add', path, '--test', 'Glucose', '--value', '5.5', '--unit', 'mg/dL', '--date', '2026-08-14']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('5.5 mg/dL is 0.31 mmol/L. Glucose below 0.5 mmol/L is almost certainly a typing or unit mistake: check the number and its unit');
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(backups(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('US-31 AC3 — correct', () => {
  it('appends a correction on the original date and supersedes the old row', async () => {
    const { dir, path } = writeFixture();
    const result = await captureRun(['correct', path, '--id', 'm1', '--value', '2.1']);

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^Corrected ldl 3\.4 → 2\.1 mmol\/L on 2026-07-14 — new row \S+/);
    const file = read(path);
    expect(file.labValues.find((l) => l.id === 'm1')!).toMatchObject({ core: true, status: 'entered-in-error' });
    const fresh = file.labValues.find((l) => l.correctsId === 'm1')!;
    expect(fresh).toMatchObject({ metricName: 'ldl', core: true, value: 2.1, recordedAt: '2026-07-14', status: 'active', source: 'manual_correction' });
    rmSync(dir, { recursive: true, force: true });
  });

  it('takes an id straight out of `get-plan --json` — the hint the error prints', async () => {
    const { dir, path } = writeFixture();
    const plan = await captureRun([path, '--json'], runGetPlan);
    expect(plan.code).toBe(0);
    const id = (JSON.parse(plan.stdout) as { currentValues: Array<{ metric: string; id: string }> })
      .currentValues.find((v) => v.metric === 'ldl')!.id;

    expect((await captureRun(['correct', path, '--id', id, '--value', '2.1'])).code).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });

  it('refuses to move the date, and refuses an id that is not there', async () => {
    const { dir, path } = writeFixture();
    expect((await captureRun(['correct', path, '--id', 'm1', '--value', '2.1', '--date', '2026-08-14'])).code).toBe(1);
    const missing = await captureRun(['correct', path, '--id', 'nope', '--value', '2.1']);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('nope');
    expect(read(path).measurements[0].status).toBe('active');
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('US-31 AC10b — an option the command does not take is refused, and nothing is written', () => {
  function pressureFile(): RoadmapFile {
    const file = fixture();
    for (const [id, metricType, value] of [['s1', 'systolic_bp', 130], ['d1', 'diastolic_bp', 85]] as const) {
      file.measurements.push(createMeasurement({ id, metricType, value, recordedAt: '2026-07-14', createdAt: '2026-07-14T08:00:00Z', source: 'manual' }));
    }
    return file;
  }
  const pair = (path: string) => ['systolic_bp', 'diastolic_bp'].map((type) =>
    read(path).measurements.filter((m) => m.metricType === type && m.status === 'active'));

  it('correct --diastolic says how to correct both numbers, and the two commands it names do it', async () => {
    const { dir, path } = writeFixture(pressureFile());
    const before = readFileSync(path, 'utf8');
    expect(await captureRun(['correct', path, '--id', 's1', '--value', '80', '--diastolic', '60'])).toEqual({
      code: 1, stdout: '',
      stderr: 'edit_record: --diastolic does not go with correct\n  Nothing was written. To correct both numbers of a blood pressure, run correct once for each, with that number\'s own --id and --value: the bottom number first when lowering them, the top number first when raising them. `get-plan --json` shows the row ids.\n',
    });
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(backups(dir)).toEqual([]);

    const [[top], [bottom]] = pair(path);
    expect((await captureRun(['correct', path, '--id', bottom.id, '--value', '60'])).code).toBe(0);
    expect((await captureRun(['correct', path, '--id', top.id, '--value', '80'])).code).toBe(0);
    expect(pair(path).map((rows) => rows.map((m) => m.value))).toEqual([[80], [60]]);
    const [[lowTop], [lowBottom]] = pair(path);
    expect((await captureRun(['correct', path, '--id', lowTop.id, '--value', '140'])).code).toBe(0);
    expect((await captureRun(['correct', path, '--id', lowBottom.id, '--value', '90'])).code).toBe(0);
    expect(pair(path).map((rows) => rows.map((m) => m.value))).toEqual([[140], [90]]);
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['correct', '--metric', ['--id', 's1', '--value', '120', '--metric', 'ldl'], '--metric does not go with correct'],
    ['correct', '--test', ['--id', 's1', '--value', '120', '--test', 'tsh'], '--test does not go with correct'],
    ['correct', 'an empty --date', ['--id', 's1', '--value', '120', '--date', ''], 'A correction cannot change the date'],
    ['add', '--id', ['--metric', 'hdl', '--value', '1.2', '--id', 'm1'], '--id does not go with add'],
    ['add', '--expect', ['--metric', 'hdl', '--value', '1.2', '--expect', '3.4'], '--expect does not go with add'],
    ['add --test', '--diastolic', ['--test', 'tsh', '--value', '2', '--unit', 'mIU/L', '--diastolic', '80'], '--diastolic goes with --metric systolic_bp'],
  ])('%s refuses %s', async (command, _, flags, message) => {
    const { dir, path } = writeFixture(pressureFile());
    const before = readFileSync(path, 'utf8');
    const result = await captureRun([command.split(' ')[0], path, ...flags]);
    expect([result.code, result.stdout]).toEqual([1, '']);
    expect(result.stderr).toContain(`edit_record: ${message}\n`);
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(backups(dir)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('takes every option the command does use (control)', async () => {
    const { dir, path } = writeFixture(pressureFile());
    expect((await captureRun(['correct', path, '--id', 's1', '--value', '120', '--unit', 'mmHg', '--expect', '130'])).code).toBe(0);
    expect((await captureRun(['add', path, '--metric', 'systolic_bp', '--value', '118', '--diastolic', '78', '--unit', 'mmHg', '--date', '2026-08-14'])).code).toBe(0);
    expect((await captureRun(['add', path, '--test', 'tsh', '--value', '2', '--unit', 'mIU/L', '--date', '2026-08-14'])).code).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('US-31 AC8 — the write, as the person running it sees it', () => {
  it('names the backup it made in the line it prints', async () => {
    const { dir, path } = writeFixture();
    const result = await captureRun(['add', path, '--metric', 'weight', '--value', '92.4', '--date', '2026-08-14']);

    expect(result.code).toBe(0);
    const backup = /backup: ([^)]+)\)/.exec(result.stdout)![1];
    expect(backups(dir)).toEqual([backup]);
    expect(readFileSync(join(dir, backup), 'utf8')).toBe(JSON.stringify(fixture()));
    rmSync(dir, { recursive: true, force: true });
  });

  it('prints the adapter warning when cleanup after a landed write did not finish, and still exits 0 (US-31 AC8a)', async () => {
    const { dir, path } = writeFixture();
    const prune = FileAdapter.prototype['pruneErased'];
    FileAdapter.prototype['pruneErased'] = () => { throw new Error('EACCES: permission denied'); };
    try {
      const result = await captureRun(['add', path, '--metric', 'weight', '--value', '92.4', '--date', '2026-08-14']);
      expect(result.code).toBe(0);
      expect(result.stdout).toMatch(/^Added weight 92\.4/);
      expect(result.stderr).toBe(`edit_record: ${ROADMAP_FILE_NAME} was written, but cleanup did not finish: could not prune copies from before the erase. Copies from before the erase are still on disk; the next save removes them.\n`);
      expect(read(path).measurements.some((m) => m.metricType === 'weight')).toBe(true);
    } finally {
      FileAdapter.prototype['pruneErased'] = prune;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // An erase must keep no backup. It would contain the pre-erase record.
  it('says no backup was kept, rather than naming one, when the write kept none', async () => {
    vi.resetModules();
    vi.doMock('../packages/health-core/src/file-adapter', () => {
      let record = fixture();
      return {
        BACKUPS_KEPT: 3,
        FileAdapter: class {
          readonly id = 'file';
          readonly label = 'Local file';
          readonly path = '/tmp/erased-record.json';
          lastBackup = '';
          async connect() {}
          isConnected() { return true; }
          async disconnect() {}
          async read() { return { body: JSON.parse(JSON.stringify(record)), version: 'v1' }; }
          async write(_name: string, body: object) { record = body as RoadmapFile; return { version: 'v2' }; }
          async readDocument(): Promise<never> { throw new Error('no'); }
          async writeDocument(): Promise<never> { throw new Error('no'); }
        },
      };
    });
    try {
      const { run: mocked } = await import('./edit-record');
      const result = await captureRun(
        ['add', '/tmp/erased-record.json', '--metric', 'hdl', '--value', '1.2', '--date', '2026-08-14'],
        mocked,
      );
      expect(result.code).toBe(0);
      expect(result.stdout).toContain('No backup kept (erase).');
      expect(result.stdout).not.toContain('backup: ');
    } finally {
      vi.doUnmock('../packages/health-core/src/file-adapter');
      vi.resetModules();
    }
  });

  it('exits 1 in words, not a stack, when the folder cannot be written', async () => {
    const { dir, path } = writeFixture();
    chmodSync(dir, 0o500);
    try {
      const result = await captureRun(['add', path, '--metric', 'hdl', '--value', '1.2', '--date', '2026-08-14']);
      expect(result.code).toBe(1);
      expect(result.stderr).not.toContain('This is a bug');
    } finally {
      chmodSync(dir, 0o700);
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('US-31 AC9 — what the CLI wrote is what the app reads', () => {
  it('a file edited by the CLI loads in the widget’s own data layer', async () => {
    const { dir, path } = writeFixture();
    expect((await captureRun(['add', path, '--metric', 'weight', '--value', '92.4', '--date', '2026-08-14'])).code).toBe(0);
    expect((await captureRun(['correct', path, '--id', 'm1', '--value', '2.1'])).code).toBe(0);
    expect((await captureRun(['add', path, '--test', 'ferritin', '--value', '210', '--unit', 'µg/L', '--date', '2026-08-14'])).code).toBe(0);

    const cloud = new MemoryCloud();
    cloud.files.set(ROADMAP_FILE_NAME, { json: readFileSync(path, 'utf8'), version: 1 });
    const store = await RoadmapStore.create(new MemoryAdapter(cloud));
    const latest = store.loadLatestMeasurements();
    const inputs = mergeLongitudinalInputs(latest.inputs, latest.previousMeasurements);

    expect(inputs.ldlC).toBe(2.1);
    expect(inputs.weightKg).toBe(92.4);
    expect(store.loadLabValues().map((l) => l.metricName)).toEqual(['ferritin']);
    expect(store.loadAllHistory().some((m) => m.value === 3.4)).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('US-31 AC10 — error discipline, and nothing that could reach the network', () => {
  it('exits 1 with one plain line and a hint, never a stack', async () => {
    const { dir, path } = writeFixture();
    for (const argv of [
      ['add', join(dir, 'absent.json'), '--metric', 'ldl', '--value', '2.1'],
      ['add', path, '--metric', 'ldl'],
      ['add', path, '--metric', 'ldl', '--value', 'banana'],
      ['add', path, '--metric', 'ldl', '--value', '2.1', '--wat', 'x'],
      ['add', path, '--metric', 'ldl', '--test', 'ferritin', '--value', '2.1'],
      ['delete', path, '--id', 'm1'],
    ]) {
      const result = await captureRun(argv);
      expect(result.code).toBe(1);
      expect(result.stderr).toMatch(/^edit_record: [^\n]+\n {2}\S/);
      expect(result.stderr).not.toMatch(/\n\s+at /);
      expect(result.stderr).not.toContain('This is a bug');
    }
    expect((await captureRun(['--help'])).code).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });

  it('strips control characters out of the record from anything it prints', async () => {
    const { dir, path } = writeFixture();
    const hostile = `Unob${String.fromCharCode(27)}[2Jtainium`;
    const result = await captureRun(['add', path, '--test', hostile, '--value', '1', '--unit', 'U/L', '--date', '2026-08-14']);

    expect(result.code).toBe(0);
    expect(result.stdout).not.toContain(String.fromCharCode(27));
    expect(result.stdout).toContain('unob[2jtainium');
    rmSync(dir, { recursive: true, force: true });
  });

  it('imports only health-core, node builtins and its sibling tools', async () => {
    const source = readCode(join(REPO_ROOT, 'tools/edit-record.ts'));
    const specifiers = [...source.matchAll(/\bfrom\s+'([^']+)'/g)].map((m) => m[1]);
    expect(specifiers.length).toBeGreaterThan(3);
    for (const spec of specifiers) {
      expect(spec).toMatch(/^(node:(fs|os|path|url|crypto)|\.\.\/packages\/health-core\/src\/[a-z-]+)$/);
    }
    expect(source).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket)\b/);
  });
});

describe('US-31 — adversarial review fixes', () => {
  it('F1: `correct --unit lbs` converts, instead of storing pounds as kilograms', async () => {
    const file = fixture();
    file.measurements.push(createMeasurement({
      id: 'w1', metricType: 'weight', value: 95, recordedAt: '2026-08-20',
      createdAt: '2026-08-20T08:00:00Z', source: 'manual',
    }));
    const { dir, path } = writeFixture(file);

    const result = await captureRun(['correct', path, '--id', 'w1', '--value', '203', '--unit', 'lbs']);
    expect(result.code).toBe(0);
    expect(read(path).measurements.find((m) => m.correctsId === 'w1')!.value).toBeCloseTo(92.08, 2);
    expect(result.stdout).toContain('Corrected weight 95.0 → 92.1 kg');

    expect((await captureRun(['correct', path, '--id', 'w1', '--value', '90', '--unit', 'stone'])).code).toBe(1);
    rmSync(dir, { recursive: true, force: true });
  });

  it('F2 / US-66 AC6: a core blood test under --test writes its core row; a vital is refused', async () => {
    const { dir, path } = writeFixture();
    const ldl = await captureRun(['add', path, '--test', 'LDL Cholesterol', '--value', '81', '--unit', 'mg/dL', '--date', '2026-08-14']);
    expect(ldl.code).toBe(0);
    expect(ldl.stdout).toContain('Added ldl 2.1 mmol/L on 2026-08-14');
    expect(coreRows(path).filter((l) => l.recordedAt === '2026-08-14')).toEqual([
      expect.objectContaining({ metricName: 'ldl', unit: 'mmol/L', value: expect.closeTo(81 / 38.67, 6) }),
    ]);
    const twice = await captureRun(['add', path, '--metric', 'ldl', '--value', '2.0', '--date', '2026-08-14']);
    expect(twice.code).toBe(1);
    expect(twice.stderr).toContain('ldl already has a value on 2026-08-14');
    expect((await captureRun(['add', path, '--test', 'HbA1c', '--value', '2.1', '--unit', 'mmol/L', '--date', '2026-08-14'])).code).toBe(1);
    const weight = await captureRun(['add', path, '--test', 'Weight', '--value', '2.1', '--unit', 'mmol/L', '--date', '2026-08-14']);
    expect(weight.code).toBe(1);
    expect(weight.stderr).toContain('core metric');
    const pressure = await captureRun(['add', path, '--test', 'blood pressure', '--value', '120', '--unit', 'mmHg', '--date', '2026-08-14']);
    expect(pressure.code).toBe(1);
    expect(pressure.stderr).toContain('A blood pressure needs both numbers. "blood pressure" is not a lab test');
    expect(pressure.stderr).toContain('Give both numbers: --metric systolic_bp --value <top> --diastolic <bottom>.');
    expect(read(path).labValues.filter((l) => !l.core)).toEqual([]);
    rmSync(dir, { recursive: true, force: true });
  });

  it('F4: valid JSON that is not a record is refused in words, never overwritten', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'edit-record-'));
    const path = join(dir, ROADMAP_FILE_NAME);
    writeFileSync(path, '[]');

    const result = await captureRun(['add', path, '--metric', 'hdl', '--value', '1.2', '--date', '2026-08-14']);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain('not a health-roadmap.json');
    expect(readFileSync(path, 'utf8')).toBe('[]');
    rmSync(dir, { recursive: true, force: true });
  });

  it('F8: a value that is not a plain decimal is refused, not coerced to zero', async () => {
    const { dir, path } = writeFixture();
    for (const value of ['', ' ', '0x10', '+2', '1e3', 'NaN']) {
      const result = await captureRun(['add', path, '--metric', 'hdl', '--value', value, '--date', '2026-08-14']);
      expect(result.code).toBe(1);
      expect(result.stderr).toContain('--value');
    }
    expect(read(path).measurements.length).toBe(1);
    expect((await captureRun(['add', path, '--test', 'ggt', '--value', '-0.5', '--unit', 'U/L', '--date', '2026-08-14'])).code).toBe(0);
    rmSync(dir, { recursive: true, force: true });
  });

  it('F9: a newline in a test name cannot forge a second output line', async () => {
    const { dir, path } = writeFixture();
    const forged = 'Unobtainium\nWrote /etc/passwd (backup: none)';
    const result = await captureRun(['add', path, '--test', forged, '--value', '1', '--unit', 'U/L', '--date', '2026-08-14']);

    expect(result.code).toBe(0);
    const lines = result.stdout.trimEnd().split('\n');
    expect(lines.length).toBe(2);
    expect(lines[1]).toContain(ROADMAP_FILE_NAME);
    rmSync(dir, { recursive: true, force: true });
  });

});

describe('US-31 AC8 — two people, or two agents, writing at once', () => {
  // Without the lock, writers can pass the same stamp check.
  // The last rename then discards writes that reported success.
  it('keeps every row when four processes add to one file at once', async () => {
    const { dir, path } = writeFixture();
    const adds = [['hdl', '1.2'], ['weight', '92.4'], ['triglycerides', '1.1'], ['apob', '0.9']];

    const runs = adds.map(([metric, value]) => new Promise<{ metric: string; code: number; stderr: string }>((resolve) => {
      const [bin, args] = tsxSpawn(['tools/edit-record.ts', 'add', path, '--metric', metric, '--value', value, '--date', '2026-08-14']);
      // Discard stdout so an unread pipe cannot block the child process.
      const child = spawn(bin, args, { cwd: REPO_ROOT, stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (c) => { stderr += String(c); });
      child.on('close', (code) => resolve({
        metric, code: code ?? 1, stderr: stderr.trimEnd().split('\n').slice(-5).join('\n'),
      }));
    }));
    const results = await Promise.all(runs);

    const file = read(path);
    const landed = [...file.measurements.map((row) => row.metricType), ...bloodTestRows(file).map((row) => row.metricType)];
    for (const result of results) {
      expect(result.code, `${result.metric}: ${result.stderr}`).toBe(0);
      expect(landed, `${result.metric} reported success`).toContain(result.metric);
    }
    expect(file.meta.lamport).toBeGreaterThanOrEqual(adds.length);
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);
});
