import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';

// Regenerate with -u. Review the changed rows before changing the Swift count and hash.
export async function checkTable(table: string, replay: string, cases: { name: string; expected: unknown; phone?: unknown }[],
  extra: Record<string, unknown> = {}) {
  const root = join(__dirname, '../../..');
  const file = join(root, 'packages/health-core/src/__fixtures__', table + '-cases.json');
  expect(new Set(cases.map(row => row.name)).size).toBe(cases.length);
  for (const row of cases) {
    expect(row.phone !== undefined, row.name).toBe(/^difference \d+ /.test(row.name));
    if (row.phone !== undefined) expect(row.phone, row.name).not.toEqual(row.expected);
  }
  const json = JSON.stringify({ ...extra, cases }, null, 2).replace(/[\u007f-\uffff]/g, c =>
    '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  await expect(json + '\n').toMatchFileSnapshot(file);
  const swift = readFileSync(join(root, 'ios/HealthRoadmapTests', replay + 'TableTests.swift'), 'utf8');
  const hash = createHash('sha256').update(readFileSync(file)).digest('hex');
  expect(swift).toContain('static let tableSHA256 = "' + hash + '"');
}
