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

const forbidden = /\b(?:axiom|sorry|run_cmd|run_meta|macro(?:_rules)?|elab(?:_rules)?|syntax|notation|infix[lr]?|prefix|postfix|implemented_by|extern|csimp|unsafe|initialize|skipKernelTC|warningAsError|native_decide)\b|#eval\b|\battribute\b|@\[instance|\binstance\b(?![^\n]*: Decidable \()/;

/** @param {string} text */
function uncomment(text, keepStrings = false) {
  let depth = 0;
  let code = '';
  for (let i = 0; i < text.length;) {
    if (text.startsWith('/-', i)) {
      depth++;
      code += ' ';
      i += 2;
    } else if (depth && text.startsWith('-/', i)) {
      depth--;
      i += 2;
    } else if (depth) i++;
    else if (text.startsWith('--', i)) {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (text[i] === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i++;
      code += keepStrings ? text.slice(start, i) : '""';
    } else code += text[i++];
  }
  return code;
}

/** @param {string} text */
export function theoremsIn(text) {
  const names = [];
  const scope = [];
  for (const line of uncomment(text).split('\n')) {
    const command = line.trim().replace(/^(?:@\[[^\]]*\]\s*)+/, '');
    if (/^namespace\s/.test(command)) scope.push(command.split(/\s+/)[1]);
    if (/^section\b/.test(command)) scope.push('');
    if (/^end\b/.test(command)) scope.pop();
    const name = command.match(/^(?:(?:private|protected)\s+)?theorem\s+([^\s:({]+)/)?.[1];
    if (name) names.push([...scope, name].filter(Boolean).join('.'));
  }
  return names;
}

/** @param {string} text */
export const promisesIn = (text) => [...uncomment(text).matchAll(/:= @(\S+)$/gm)].map((m) => m[1]);

/**
 * @param {string[]} theorems
 * @param {string} output what `#print axioms` said about each
 * @returns {string[]} what is wrong, empty when every theorem is proved
 */
export function unproved(theorems, output) {
  const flat = output.replace(/'_private\..*?\.\d+\./g, "'").replace(/\s+/g, ' ');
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
      const word = uncomment(text, true).match(forbidden)?.[0];
      if (word) return [`${file}: forbidden ${word} outside comments`];
      const statements = readFileSync(join(root, 'proofs/statements', file), 'utf8');
      const theorems = theoremsIn(text);
      const promised = promisesIn(statements);
      if (!promised.length) return [`${file}: no statements`];
      const missing = promised.filter((name) => !theorems.includes(name));
      if (missing.length) return [`${file}: missing theorem ${missing.join(', ')}`];
      const copy = join(scratch, file);
      writeFileSync(copy, `${text}\n${statements}\n${theorems.map((name) => `#print axioms ${name}`).join('\n')}\n`);
      const run = spawnSync(lean, ['-DwarningAsError=true', '-Ddebug.skipKernelTC=false', copy], { encoding: 'utf8' });
      if (run.status !== 0) return [`${file}: ${run.error?.message ?? `${run.stdout}${run.stderr}`}`];
      console.log(`${file}: ${theorems.length} theorems checked`);
      return unproved(theorems, run.stdout).map((problem) => `${file}: ${problem}`);
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function compare() {
  const run = spawnSync('npx', ['vitest', 'run', '--reporter=json', ...proofs().map(modelTestOf)], {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  });
  if (run.status !== 0) return [run.error?.message ?? run.stdout];
  const result = JSON.parse(run.stdout);
  if (result.numPassedTests > 0 && result.numPendingTests === 0 && result.numTodoTests === 0) return [];
  return ['Expected at least one passing comparison and none skipped'];
}

const entry = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (entry === realpathSync(fileURLToPath(import.meta.url))) {
  const lean = process.env.LEAN_BIN;
  const problems = lean ? prove(lean) : ['LEAN_BIN is not set'];
  if (!problems.length) problems.push(...compare());
  for (const problem of problems) console.error(problem);
  process.exitCode = problems.length ? 1 : 0;
}
