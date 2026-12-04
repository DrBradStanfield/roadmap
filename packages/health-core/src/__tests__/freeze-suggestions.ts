/**
 * Freezes generateSuggestions as it stands on a git ref into a test-only copy
 * (A2-2, PR 0 of the suggestions split). The copy is the reference the
 * old-against-new test compares the live function with while the split lands.
 *
 * It keeps generateSuggestions and every top-level declaration it reaches,
 * nothing else: imports keep only the names those use, and point one folder
 * up. Only generateSuggestions stays exported. Mechanical, so a clinical change
 * that lands on suggestions.ts before the split is re-frozen, never hand-copied.
 *
 * Re-freeze rule: only for an owner-approved clinical change that lands on
 * suggestions.ts BEFORE split PR 1. Once the split starts, never: the script
 * refuses a source that imports a module outside SHARED_MODULES (the split's
 * new builder files) or whose kept code lacks any domain's anchor card.
 * It also writes the source it froze, gzipped, beside the copy, so the copy
 * can be checked against it in a shallow clone.
 *
 *   npx tsx packages/health-core/src/__tests__/freeze-suggestions.ts            # freeze origin/main
 *   npx tsx packages/health-core/src/__tests__/freeze-suggestions.ts --ref <r>  # freeze another ref
 *   npx tsx packages/health-core/src/__tests__/freeze-suggestions.ts --check    # compare, write nothing
 *
 * Test support only; suggestions-frozen.test.ts checks the copy is this
 * script's output for the source it names.
 */
import ts from 'typescript';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';

export const SOURCE_PATH = 'packages/health-core/src/suggestions.ts';
export const FROZEN_PATH = 'packages/health-core/src/__tests__/suggestions-frozen.ts';
export const SOURCE_FIXTURE_PATH = 'packages/health-core/src/__tests__/suggestions-frozen.source.gz';
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The live modules the frozen copy shares with the live code. A change to any of them is invisible to the check. */
export const SHARED_MODULES = [
  '../types', '../evidence', '../bp-tier', '../bmi-thresholds', '../screening-rules', '../colonoscopy-schedule', '../psa-schedule',
  '../medication-cascades', '../calculations', '../card-wording', '../lab-limits', '../units', '../units-display',
] as const;

/** One card id per domain block: the kept code must hold every one, or the source is not the whole function. */
export const DOMAIN_ANCHORS = [
  'adults-only', 'measure-waist', 'fiber', 'weight-glp1', 'hba1c-diabetic', 'apob-very-high', 'lpa-elevated', 'total-chol-high',
  'hdl-low', 'trig-very-high', 'bp-crisis', 'screening-endometrial-bleeding', 'supplement-micronutrient-base', 'skin-sunscreen', 'add-birth-year',
] as const;

/** Git's id for a file's content (`git hash-object`), so a test can find the source without git. */
export function gitBlobId(text: string): string {
  const body = Buffer.from(text, 'utf8');
  return createHash('sha1').update(`blob ${body.length}\0`).update(body).digest('hex');
}

export const bodyHash = (body: string): string => createHash('sha256').update(body, 'utf8').digest('hex');

/** The names a top-level statement declares. */
function declaredNames(st: ts.Statement): string[] {
  if (ts.isVariableStatement(st)) return st.declarationList.declarations.flatMap((d) => (ts.isIdentifier(d.name) ? [d.name.text] : []));
  if ((ts.isFunctionDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st) || ts.isClassDeclaration(st)) && st.name) return [st.name.text];
  return [];
}

/** Identifiers a statement reads: not a property name after a dot or before a colon. */
function referencedNames(st: ts.Node): Set<string> {
  const out = new Set<string>();
  const walk = (n: ts.Node): void => {
    if (ts.isIdentifier(n)) {
      const p = n.parent;
      const propertyName = (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isQualifiedName(p) && p.right === n)
        || ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p)) && p.name === n)
        || (ts.isBindingElement(p) && p.propertyName === n);
      if (!propertyName) out.add(n.text);
    }
    ts.forEachChild(n, walk);
  };
  walk(st);
  return out;
}

/** The frozen copy of `source` (suggestions.ts at commit `sha`). Throws on a source the rule above refuses. */
export function freeze(source: string, sha: string, allowed: readonly string[] = SHARED_MODULES, anchors: readonly string[] = DOMAIN_ANCHORS): string {
  const sf = ts.createSourceFile('suggestions.ts', source, ts.ScriptTarget.Latest, true);
  const imports: ts.ImportDeclaration[] = [];
  const declarations = new Map<string, ts.Statement>();
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) imports.push(st);
    else for (const name of declaredNames(st)) declarations.set(name, st);
  }
  if (!declarations.has('generateSuggestions')) throw new Error(`${SOURCE_PATH} at ${sha} has no generateSuggestions`);

  const kept = new Set<ts.Statement>();
  const used = new Set<string>();
  const visit = (name: string): void => {
    const st = declarations.get(name);
    if (!st || kept.has(st)) return;
    kept.add(st);
    for (const ref of referencedNames(st)) {
      used.add(ref);
      visit(ref);
    }
  };
  visit('generateSuggestions');

  const importLines = imports.flatMap((imp) => {
    const bindings = imp.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings) || imp.importClause?.name) throw new Error('only named imports are expected');
    const names = bindings.elements.filter((e) => used.has(e.name.text)).map((e) => e.getText(sf));
    const from = (imp.moduleSpecifier as ts.StringLiteral).text.replace(/^\.\//, '../');
    if (names.length && !allowed.includes(from)) {
      throw new Error(`${SOURCE_PATH} at ${sha} imports ${from}, outside the modules the frozen copy may share: the split has started, or a change added a module. Re-freeze only before split PR 1.`);
    }
    return names.length ? [`import ${imp.importClause.isTypeOnly ? 'type ' : ''}{ ${names.join(', ')} } from '${from}';`] : [];
  });

  const chunks = sf.statements.filter((st) => kept.has(st)).map((st) => {
    const exported = (ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined)?.find((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const keepExport = declaredNames(st).includes('generateSuggestions');
    const text = exported && !keepExport
      ? source.slice(st.getFullStart(), exported.getStart(sf)) + source.slice(exported.getEnd(), st.getEnd()).replace(/^\s+/, '')
      : source.slice(st.getFullStart(), st.getEnd());
    return text;
  });

  const keptText = sf.statements.filter((st) => kept.has(st)).map((st) => st.getText(sf)).join('\n');
  const missing = anchors.filter((id) => !keptText.includes(`'${id}'`));
  if (missing.length) throw new Error(`${SOURCE_PATH} at ${sha} is not the whole generateSuggestions: no ${missing.join(', ')}. Re-freeze only before split PR 1.`);

  // Each statement keeps the blank lines and comments before it, so the copy reads like the source.
  const body = `${importLines.join('\n')}\n\n${chunks.join('').replace(/^\n+/, '')}\n`;
  return [
    `// Frozen reference: generateSuggestions from ${SOURCE_PATH} at ${sha} (blob ${gitBlobId(source)}).`,
    '// Test-only (A2-2 split, PR 0). Do not edit: re-freeze with',
    '//   npx tsx packages/health-core/src/__tests__/freeze-suggestions.ts --ref origin/main',
    `// Body sha256: ${bodyHash(body)}`,
    body,
  ].join('\n');
}

const git = (...args: string[]) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const refAt = args.indexOf('--ref');
  const ref = refAt >= 0 ? args[refAt + 1] : 'origin/main';
  if (!ref || ref.startsWith('-')) throw new Error('--ref needs a git ref');
  const sha = git('rev-parse', '--verify', `${ref}^{commit}`).trim();
  const source = git('show', `${sha}:${SOURCE_PATH}`);
  const out = freeze(source, sha);
  const target = join(ROOT, FROZEN_PATH);
  if (args.includes('--check')) {
    const same = readFileSync(target, 'utf8') === out && gunzipSync(readFileSync(join(ROOT, SOURCE_FIXTURE_PATH))).toString('utf8') === source;
    console.log(same ? `${FROZEN_PATH} is the freeze of ${sha}` : `${FROZEN_PATH} differs from the freeze of ${sha}`);
    process.exit(same ? 0 : 1);
  }
  writeFileSync(target, out);
  writeFileSync(join(ROOT, SOURCE_FIXTURE_PATH), gzipSync(Buffer.from(source, 'utf8'), { level: 9 }));
  console.log(`wrote ${FROZEN_PATH} from ${sha}`);
}
