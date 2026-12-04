/**
 * US-07 AC29: suggestions-frozen.ts is the freeze script's output for the
 * source it names, never a hand edit. The source is the gzipped fixture the
 * script writes beside the copy, so the check runs in a shallow clone too;
 * its git blob id must be the one the header names. In a full clone the test
 * also checks that blob is suggestions.ts at the commit the header names.
 * Skipped inside the weekly mutation run, as the differential test is:
 * Stryker's workers carry STRYKER_MUTATOR_WORKER.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { DOMAIN_ANCHORS, FROZEN_PATH, ROOT, SHARED_MODULES, SOURCE_FIXTURE_PATH, SOURCE_PATH, bodyHash, freeze, gitBlobId } from './freeze-suggestions';

const frozen = readFileSync(join(ROOT, FROZEN_PATH), 'utf8');
const source = gunzipSync(readFileSync(join(ROOT, SOURCE_FIXTURE_PATH))).toString('utf8');
const [, sha, blob] = frozen.match(/ at ([0-9a-f]{40}) \(blob ([0-9a-f]{40})\)\.\n/) ?? [];
const HEADER_LINES = 4;
/**
 * The one source the copy may be frozen from: suggestions.ts after PR 2510 (main 375f6f19d). A re-freeze from any
 * other source fails here until this constant is changed on purpose, in a reviewed PR, for an owner-approved
 * clinical change that lands before split PR 1. A split PR never touches it or any suggestions-frozen.* file.
 */
const ALLOWED_SOURCE_BLOB = '44ab95739061b9f3ff289e2fc3a680d1f24e567e';
const UNDER_MUTATION_RUN = process.env.STRYKER_MUTATOR_WORKER !== undefined;

/** The blob of suggestions.ts at `sha`, or null in a clone that lacks the commit (CI's shallow checkout). */
function blobAtCommit(): string | null {
  try {
    return execFileSync('git', ['rev-parse', `${sha}:${SOURCE_PATH}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}
const committed = UNDER_MUTATION_RUN ? null : blobAtCommit();

describe.skipIf(UNDER_MUTATION_RUN)('US-07 AC29: the frozen generateSuggestions is the script\'s output', () => {
  it('the source fixture is the blob the header names, and the copy is exactly the script\'s output from it', () => {
    expect(sha, 'the header names the commit').toMatch(/^[0-9a-f]{40}$/);
    expect(blob, 'the copy was frozen from a source other than the pinned one').toBe(ALLOWED_SOURCE_BLOB);
    expect(gitBlobId(source)).toBe(blob);
    expect(frozen).toBe(freeze(source, sha));
    const body = frozen.split('\n').slice(HEADER_LINES).join('\n');
    expect(frozen).toContain(`// Body sha256: ${bodyHash(body)}\n`);
  });

  it.skipIf(committed === null)('that blob is suggestions.ts at the commit the header names (full clones)', () => {
    expect(committed).toBe(blob);
  });

  it('imports exactly the live modules it may share, and nothing from suggestions.ts or the split\'s new files', () => {
    const modules = [...frozen.matchAll(/^import (?:type )?\{[^}]*\} from '([^']+)';$/gm)].map((m) => m[1]);
    expect([...new Set(modules)].sort()).toEqual([...SHARED_MODULES].sort());
    expect(frozen).not.toMatch(/from '\.\.\/suggestions/);
    expect(frozen.match(/^export /gm)).toEqual(['export ']);
    expect(frozen).toMatch(/^export function generateSuggestions\(/m);
  });

  it('refuses a source that imports a module outside the list, or lacks a domain\'s card', () => {
    const split = source.replace("import { SUGGESTION_EVIDENCE } from './evidence';", "import { SUGGESTION_EVIDENCE } from './evidence';\nimport { buildSkinCards } from './suggestions-skin';")
      .replace('suggestions.push(\n    {\n      id: \'skin-moisturizer\'', 'suggestions.push(...buildSkinCards(), \n    {\n      id: \'skin-moisturizer\'');
    expect(split).not.toBe(source);
    expect(() => freeze(split, sha)).toThrow(/outside the modules the frozen copy may share/);
    expect(() => freeze(source.replace(/'bp-crisis'/g, "'bp-x'"), sha)).toThrow(/not the whole generateSuggestions: no bp-crisis/);
    expect(DOMAIN_ANCHORS.length).toBeGreaterThan(10);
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
    const out = freeze(toy, 'f'.repeat(40), ['../x', '../y'], []);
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
