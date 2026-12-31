/**
 * US-12 AC34: package.json names every health-core module that acts as it loads. A build drops any other module
 * whose exports nobody uses, and what it did on loading goes with it, with no error.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const SRC = dirname(fileURLToPath(import.meta.url));
const LISTED: string[] = JSON.parse(readFileSync(join(SRC, '../package.json'), 'utf8')).sideEffects;
/** Their top-level statements compare types, or fill a table of their own that only their exports read. */
const OWN_ONLY = ['./src/lab-extraction-units.ts', './src/library/figures/waist-height.ts', './src/upload-schema.ts'];
const DECLARES = [ts.isVariableStatement, ts.isFunctionDeclaration, ts.isClassDeclaration, ts.isEnumDeclaration,
  ts.isInterfaceDeclaration, ts.isTypeAliasDeclaration, ts.isExportDeclaration];
/** A top-level statement that is no declaration (a call, an assignment, an if, a loop, a try), or an import for its effect alone. */
function acts(code: string): boolean {
  return ts.createSourceFile('m.ts', code, ts.ScriptTarget.Latest).statements.some((s) =>
    ts.isImportDeclaration(s) ? !s.importClause : !DECLARES.some((is) => is(s)));
}

describe('US-12 AC34: the modules that act on loading', () => {
  it('are the ones package.json lists, and the three whose statements stay inside their own file', () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.ts$/.test(f) && !/\.(test|test-helpers|d)\.ts$/.test(f));
    expect(files.length).toBeGreaterThan(200);
    const found = files.filter((f) => acts(readFileSync(join(SRC, f), 'utf8'))).map((f) => `./src/${f}`);
    expect(found.sort(), 'a module that changes anything outside itself as it loads belongs in "sideEffects" in packages/health-core/package.json; one that only fills its own table belongs in OWN_ONLY here')
      .toEqual([...LISTED, ...OWN_ONLY].sort());
  });

  it('are seen by the check (the control)', () => {
    expect([`config({});`, `import './zod';`, `globalThis.x = 1;`, `if (!x) { globalThis.x = 1; }`, `for (const k of keys) register(k);`].map(acts)).toEqual([true, true, true, true, true]);
    expect([`export const a = f();`, `import { z } from './zod';`].map(acts)).toEqual([false, false]);
  });
});
