#!/usr/bin/env node
// Checks proofs/*.lean, then compares each model with the shipping code (US-64 AC63).
// Usage: LEAN_BIN=<path to lean> node tools/prove.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// Lean's own three. Any other one, sorryAx included, is a statement taken on trust.
const ALLOWED = new Set(['propext', 'Classical.choice', 'Quot.sound']);

export const proofs = () => readdirSync(join(root, 'proofs')).filter((file) => file.endsWith('.lean'));

/** @param {string} file the test that compares this proof's model with the shipping code */
export const modelTestOf = (file) => `packages/health-core/src/${file.replace('.lean', '').toLowerCase()}-model.test.ts`;

/** @param {string} text */
export const theoremsIn = (text) => [...text.matchAll(/^(?:private )?theorem (\S+)/gm)].map((m) => m[1]);

/**
 * @param {string[]} theorems
 * @param {string} output what `#print axioms` said about each
 * @returns {string[]} what is wrong, empty when every theorem is proved
 */
export function unproved(theorems, output) {
  const flat = output.replace(/\s+/g, ' ');
  return theorems.flatMap((name) => {
    if (flat.includes(`'${name}' does not depend on any axioms`)) return [];
    const used = flat.split(`'${name}' depends on axioms: [`)[1]?.split(']')[0];
    if (used === undefined) return [`${name}: Lean gave no answer`];
    const extra = used.split(', ').filter((axiom) => !ALLOWED.has(axiom));
    return extra.length ? [`${name} rests on ${extra.join(', ')}`] : [];
  });
}

/** @param {string} lean */
function prove(lean) {
  const scratch = mkdtempSync(join(tmpdir(), 'prove-'));
  try {
    return proofs().flatMap((file) => {
      const text = readFileSync(join(root, 'proofs', file), 'utf8');
      const theorems = theoremsIn(text);
      const copy = join(scratch, file);
      writeFileSync(copy, `${text}\n${theorems.map((name) => `#print axioms ${name}`).join('\n')}\n`);
      const run = spawnSync(lean, ['-DwarningAsError=true', copy], { encoding: 'utf8' });
      if (run.status !== 0) return [`${file}: ${run.error?.message ?? `${run.stdout}${run.stderr}`}`];
      console.log(`${file}: ${theorems.length} theorems checked`);
      return unproved(theorems, run.stdout).map((problem) => `${file}: ${problem}`);
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) {
  const lean = process.env.LEAN_BIN;
  const problems = lean ? prove(lean) : ['LEAN_BIN is not set'];
  for (const problem of problems) console.error(problem);
  const compared = problems.length ? null : spawnSync('npx', ['vitest', 'run', ...proofs().map(modelTestOf)], { cwd: root, stdio: 'inherit' });
  process.exitCode = compared?.status === 0 ? 0 : 1;
}
