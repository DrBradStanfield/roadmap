/**
 * US-33 — the command-line guide, run as written.
 *
 * `docs/guides/command-line.md` tells a reader to type these commands, in this
 * order, against the sample record. This runs them as real subprocesses, so
 * argv parsing and exit codes are covered, and then asserts the guide still
 * contains every command string it ran. Rename a flag and this fails, rather
 * than leaving a published page telling people to type something gone.
 */
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeLongitudinalInputs } from '@roadmap/health-core/mappings';
import { migrateFile } from '@roadmap/health-core/migrate';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { RoadmapStore } from '../widget-src/src/storage/roadmap-store';
import { MemoryAdapter, MemoryCloud } from '../packages/health-core/src/memory-adapter';
import { ROADMAP_FILE_NAME } from '../packages/health-core/src/adapter';
import { REPO_ROOT } from './test-helpers';

const GUIDE = readFileSync(join(REPO_ROOT, 'docs/guides/command-line.md'), 'utf8');
const SAMPLE = join(REPO_ROOT, 'docs/examples/health-roadmap.sample.json');

/** The path the guide uses; the run swaps in a temp copy of the sample. */
const GUIDE_PATH = '~/health-roadmap.json';

/**
 * Run one command exactly as the guide writes it, and pin that the guide still
 * says so. It is spawned, not imported, so argv parsing and the exit code are
 * what the reader would get.
 */
function guideRun(command: string, record: string, htmlOut: string) {
  expect(GUIDE, `guide no longer contains: ${command}`).toContain(command);
  // Load the local tsx without the CLI's IPC socket so the walkthrough also runs offline in a sandbox.
  const args = command.replace(GUIDE_PATH, record).replace('~/plan.html', htmlOut).split(' ');
  expect(args.slice(0, 2)).toEqual(['npx', 'tsx']);
  const result = spawnSync(process.execPath, ['--import', 'tsx', ...args.slice(2)], { cwd: REPO_ROOT, encoding: 'utf8' });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('US-33 AC1/AC2 — the guide runs as written', () => {
  it('walks the whole sequence against a copy of the sample record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'walkthrough-'));
    const record = join(dir, ROADMAP_FILE_NAME);
    const html = join(dir, 'plan.html');
    expect(GUIDE).toContain(`cp docs/examples/health-roadmap.sample.json ${GUIDE_PATH}`);
    copyFileSync(SAMPLE, record);

    const text = guideRun(`npx tsx tools/get-plan.ts ${GUIDE_PATH}`, record, html);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('YOUR HEALTH PLAN');
    expect(text.stdout).toContain('LDL cholesterol');

    const json = guideRun(`npx tsx tools/get-plan.ts ${GUIDE_PATH} --json`, record, html);
    expect(json.code).toBe(0);
    expect(Object.keys(JSON.parse(json.stdout))).toContain('suggestions');

    const page = guideRun(`npx tsx tools/get-plan.ts ${GUIDE_PATH} --html ~/plan.html`, record, html);
    expect(page.code).toBe(0);
    expect(readFileSync(html, 'utf8')).toContain('<h1>Your health plan</h1>');

    const add = guideRun(
      `npx tsx tools/edit-record.ts add ${GUIDE_PATH} --metric weight --value 67.8 --date 2026-08-25`, record, html);
    expect(add.code).toBe(0);
    expect(add.stdout).toMatch(/^Added weight 67\.8 kg on 2026-08-25 — new row \S+/);

    // The one step the guide documents as a refusal, and the correction after it.
    const clash = guideRun(
      `npx tsx tools/edit-record.ts add ${GUIDE_PATH} --metric ldl --value 3.1 --date 2026-05-12`, record, html);
    expect(clash.code).toBe(1);
    expect(clash.stderr).toContain('edit_record: ldl already has a value on 2026-05-12');
    expect(clash.stderr).toContain('sample-ldl-2026-05-12');

    const fix = guideRun(
      `npx tsx tools/edit-record.ts correct ${GUIDE_PATH} --id sample-ldl-2026-05-12 --value 3.1`, record, html);
    expect(fix.code).toBe(0);
    expect(fix.stdout).toContain('Corrected ldl 3.6 → 3.1 mmol/L on 2026-05-12');

    const lab = guideRun(
      `npx tsx tools/edit-record.ts add ${GUIDE_PATH} --test tsh --value 2.4 --unit mIU/L --date 2026-08-25`, record, html);
    expect(lab.code).toBe(0);
    expect(lab.stdout).toContain('Added tsh 2.4 mIU/L on 2026-08-25');

    // The correction appended; it never edited the row it superseded.
    const file: RoadmapFile = JSON.parse(readFileSync(record, 'utf8'));
    // LDL is a core row in labValues (US-66 AC1).
    const old = file.labValues.find((l) => l.id === 'sample-ldl-2026-05-12')!;
    const now = file.labValues.find((l) => l.correctsId === 'sample-ldl-2026-05-12')!;
    expect(old).toMatchObject({ core: true, status: 'entered-in-error', value: 3.6 });
    expect(now).toMatchObject({ core: true, metricName: 'ldl', status: 'active', value: 3.1, recordedAt: '2026-05-12' });

    // AC8 as the guide states it: a .bak sibling per write, the newest 3 kept.
    expect(readdirSync(dir).filter((n) => n.includes('.bak-')).length).toBe(3);
    expect(GUIDE).toContain('health-roadmap.json.bak-');

    const again = guideRun(`npx tsx tools/get-plan.ts ${GUIDE_PATH}`, record, html);
    expect(again.stdout).toContain('3.1 mmol/L    2026-05-12');
    expect(again.stdout).toContain('2.4 mIU/L     2026-08-25');
    rmSync(dir, { recursive: true, force: true });
  }, 120_000);
});

describe('US-33 AC3 — the sample is a record the app can read', () => {
  const sample: RoadmapFile = JSON.parse(readFileSync(SAMPLE, 'utf8'));

  it('loads in the widget data layer with its values current', async () => {
    const cloud = new MemoryCloud();
    cloud.files.set(ROADMAP_FILE_NAME, { json: JSON.stringify(sample), version: 1 });
    const latest = (await RoadmapStore.create(new MemoryAdapter(cloud))).loadLatestMeasurements();
    const inputs = mergeLongitudinalInputs(latest.inputs, latest.previousMeasurements);
    expect(inputs).toMatchObject({ ldlC: 3.6, hba1c: 38, systolicBp: 128, weightKg: 68.5, heightCm: 165, sex: 'female' });
    expect(latest.medications.map((m) => m.medicationKey)).toContain('statin');
  });

  // The sample keeps its blood tests in `measurements` on purpose: it is the
  // old-shape input the iPhone parity fixtures and the US-66 AC7 golden start
  // from. Migrate moves them, adds the empty screening history every record holds (US-77), and changes nothing
  // else (US-66 AC2).
  it('passes through migrateFile with only its blood tests moved and the version stamped 3 (US-66 AC15)', () => {
    const ctx = { deviceId: 'us33_test', now: '2026-09-02T00:00:00Z' };
    const migrated = migrateFile(JSON.parse(JSON.stringify(sample)), ctx);
    expect(migrated.schemaVersion).toBe(3);
    expect({ ...migrated, measurements: [], labValues: [] }).toEqual({ ...sample, schemaVersion: 3, screeningHistory: [], medicationRecords: [], medicationDecisions: [], measurements: [], labValues: [] });
    expect(migrated).toEqual(migrateFile(JSON.parse(JSON.stringify(migrated)), ctx));
    expect(toOldShape(migrated).measurements).toEqual(expect.arrayContaining(sample.measurements));
  });
});
