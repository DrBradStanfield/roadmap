/**
 * docs/agent-access.md tells an outside agent the highest `schemaVersion` the app reads and to
 * stop before writing a file stated above it. When US-77 raised CURRENT_SCHEMA_VERSION to 4
 * (f3bbb5157) the doc still said 3, so an agent following it would refuse to write every record
 * that holds a screening test. This pins the doc's two numbers and the published JSON Schema's
 * enum to the constant, so the next bump has to update all three in the same change.
 * Housekeeping (no user-facing behaviour).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CURRENT_SCHEMA_VERSION } from './roadmap-file';

const ROOT = join(__dirname, '../../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const doc = read('docs/agent-access.md');

describe('docs/agent-access.md and the JSON Schema name the current schema version', () => {
  it('"Current `schemaVersion`" is CURRENT_SCHEMA_VERSION', () => {
    const m = doc.match(/Current `schemaVersion`: \*\*(\d+)\*\*/);
    expect(m, 'the "Current `schemaVersion`: **N**" line is missing').not.toBeNull();
    expect(Number(m![1])).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('"How to read" step 2 stops above CURRENT_SCHEMA_VERSION', () => {
    const m = doc.match(/Check `schemaVersion`\. If it is greater than (\d+), stop/);
    expect(m, 'the "If it is greater than N, stop" step is missing').not.toBeNull();
    expect(Number(m![1])).toBe(CURRENT_SCHEMA_VERSION);
  });

  it('the published schema allows versions 1 to CURRENT_SCHEMA_VERSION', () => {
    const schema = JSON.parse(read('docs/health-roadmap-file.schema.json'));
    const expected = Array.from({ length: CURRENT_SCHEMA_VERSION }, (_, i) => i + 1);
    expect(schema.properties.schemaVersion.enum).toEqual(expected);
  });
});
