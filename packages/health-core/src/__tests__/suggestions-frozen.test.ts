/**
 * US-07 AC29: suggestions-frozen.ts is the freeze script's output for the
 * source it names, never a hand edit. The source is read from the working
 * tree while suggestions.ts is unchanged, else from git by its blob id; a
 * shallow clone without that blob skips the full check, and the body hash
 * still catches an edit. Skipped inside the weekly mutation run, as the
 * differential test is: Stryker's workers carry STRYKER_MUTATOR_WORKER.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FROZEN_PATH, ROOT, SOURCE_PATH, bodyHash, freeze, gitBlobId } from './freeze-suggestions';

const frozen = readFileSync(join(ROOT, FROZEN_PATH), 'utf8');
const [, sha, blob] = frozen.match(/ at ([0-9a-f]{40}) \(blob ([0-9a-f]{40})\)\.\n/) ?? [];
const HEADER_LINES = 4;
const UNDER_MUTATION_RUN = process.env.STRYKER_MUTATOR_WORKER !== undefined;

function recordedSource(): string | null {
  const live = readFileSync(join(ROOT, SOURCE_PATH), 'utf8');
  if (gitBlobId(live) === blob) return live;
  try {
    return execFileSync('git', ['cat-file', 'blob', blob], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 26 });
  } catch {
    return null;
  }
}
const source = blob && !UNDER_MUTATION_RUN ? recordedSource() : null;

describe.skipIf(UNDER_MUTATION_RUN)('US-07 AC29: the frozen generateSuggestions is the script\'s output', () => {
  it('names its source commit and blob, and its body matches the hash in its header', () => {
    expect(sha, 'the header names the commit').toMatch(/^[0-9a-f]{40}$/);
    const body = frozen.split('\n').slice(HEADER_LINES).join('\n');
    expect(frozen).toContain(`// Body sha256: ${bodyHash(body)}\n`);
  });

  it.skipIf(source === null)('is exactly what the script writes from that source', () => {
    expect(frozen).toBe(freeze(source!, sha));
  });

  it('reads nothing from the live suggestions.ts', () => {
    expect(frozen).not.toMatch(/from '\.\.\/suggestions'/);
    expect(frozen.match(/^export /gm)).toEqual(['export ']);
    expect(frozen).toMatch(/^export function generateSuggestions\(/m);
  });

  it('keeps what generateSuggestions reaches and drops the rest, imports and exports included', () => {
    const toy = [
      "import { a, b, type C } from './x';",
      "import type { D } from './y';",
      '/** used */',
      'const helper = (n: C) => a(n);',
      'export const unused = b;',
      'export function other(): D { return helper(1) as D; }',
      'export function generateSuggestions(): number { return helper(2); }',
      'function withEvidence() { return 0; }',
    ].join('\n');
    const out = freeze(toy, 'f'.repeat(40));
    const body = out.split('\n').slice(HEADER_LINES).join('\n');
    expect(body).toBe([
      "import { a, type C } from '../x';",
      '',
      '/** used */',
      'const helper = (n: C) => a(n);',
      'export function generateSuggestions(): number { return helper(2); }',
      '',
    ].join('\n'));
    expect(out).toContain(`(blob ${gitBlobId(toy)})`);
  });
});
