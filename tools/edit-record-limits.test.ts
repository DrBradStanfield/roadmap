import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { expect, it, vi } from 'vitest';
import { createEmptyFile, createLabValue } from '../packages/health-core/src/roadmap-file';
import { run } from './edit-record';

const date = '2026-10-01';
async function command(action: string, ...args: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'edit-limits-'));
  const path = join(dir, 'health-roadmap.json');
  const now = '2026-10-02T00:00:00Z';
  const file = createEmptyFile({ deviceId: 'cli', now });
  file.labValues = [{ ...createLabValue({ id: 'hdl', metricName: 'hdl', value: 1.5, comparator: '>', unit: 'mmol/L',
    recordedAt: date, createdAt: now, source: 'lab_import' }), core: true }];
  const out = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const err = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  try {
    writeFileSync(path, JSON.stringify(file));
    const code = await run([action, path, '--value', '1.6', ...args]);
    return { code, stdout: out.mock.calls.map(([s]) => s).join(''), stderr: err.mock.calls.map(([s]) => s).join('') };
  } finally {
    out.mockRestore();
    err.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
}

it('US-12 AC20 — the correction names the saved limit', async () => {
  const result = await command('correct', '--id', 'hdl');
  expect(result.stdout).toContain('Corrected hdl > 1.5 → 1.6 mmol/L');
  expect(result.code).toBe(0);
});
it('US-12 AC20 — the occupied day names the saved limit', async () => {
  const result = await command('add', '--metric', 'hdl', '--date', date);
  expect(result.stderr).toContain('That day holds > 1.5 (row hdl, 2026-10-01)');
  expect(result.code).not.toBe(0);
});
