import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { ROOT, generatedFiles, sorted } from './file-size-baseline.mjs';

export const BASELINE_PATH = join(ROOT, 'scripts/explicit-any-baseline.json');

export function countExplicitAny(sourceText, fileName) {
  if (!/\bany\b/.test(sourceText)) return 0;
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  let n = 0;
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) n++;
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(fileName, sourceText, ts.ScriptTarget.Latest, false, kind));
  return n;
}

export const readBaseline = () => JSON.parse(readFileSync(BASELINE_PATH, 'utf8'));
export const isScanned = (f) => /\.[cm]?tsx?$/.test(f);
export function scannedFiles() {
  const generated = new Set(generatedFiles());
  return execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, maxBuffer: 1 << 26 }).toString().split('\0')
    .filter((f) => isScanned(f) && !generated.has(f) && existsSync(join(ROOT, f)));
}

export function anyCounts() {
  return Object.fromEntries(scannedFiles()
    .map((f) => [f, countExplicitAny(readFileSync(join(ROOT, f), 'utf8'), f)])
    .filter(([, n]) => n > 0));
}

export const grown = (files, now, label = 'explicit any', advice = 'Give it a real type or unknown.') => Object.entries(files)
  .filter(([f, recorded]) => (now[f] ?? 0) > recorded)
  .map(([f, recorded]) => `${f}: recorded ${recorded} ${label}, now ${now[f]}. ${advice}`);

export const fresh = (files, now, label = 'explicit any', advice = 'Give it a real type or unknown.') => Object.entries(now)
  .filter(([f]) => !(f in files))
  .map(([f, n]) => `${f}: ${n} ${label} and not in the baseline. ${advice}`);


if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (!args.includes('--write')) {
    console.error('usage: node scripts/explicit-any-baseline.mjs --write [--allow-new]');
    process.exit(2);
  }
  const allowNew = args.includes('--allow-new');
  const old = existsSync(BASELINE_PATH) ? readBaseline() : { exceptions: {}, files: {} };
  const next = {};
  const problems = [];
  for (const [f, n] of Object.entries(anyCounts())) {
    if (!(f in old.files)) {
      if (!allowNew) problems.push(`${f}: ${n} explicit any, not in the baseline. Type it; --allow-new adds entries only at creation.`);
      else next[f] = n;
    } else if (n > old.files[f]) problems.push(`${f}: ${n} explicit any, recorded ${old.files[f]}. Refusing to raise an entry.`);
    else next[f] = n;
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
  writeFileSync(BASELINE_PATH, JSON.stringify({ exceptions: old.exceptions, files: sorted(next) }, null, 2) + '\n');
  console.log(`baseline: ${Object.keys(next).length} files, ${Object.values(next).reduce((a, b) => a + b, 0)} explicit any`);
}
