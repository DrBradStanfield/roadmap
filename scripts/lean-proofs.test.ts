import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { modelTestOf, promisesIn, proofs, theoremsIn, unproved } from '../tools/prove.mjs';
import { ROOT } from './file-size-baseline.mjs';

// Dr Brad, 2027-01-02: Lean is for merging, erasing and syncing, and for nothing else.
const SUBJECTS = ['proofs/Erase.lean', 'proofs/Merge.lean', 'proofs/Sync.lean'];
// A theorem leaves this list only with the owner's word.
const PROMISES: Record<string, string[]> = {
  'Erase.lean': [
    'countStep', 'epoch', 'failedRead', 'heardEpoch', 'hidden', 'latest', 'once', 'ownFailed', 'readyStep', 'retry', 'saidOnce', 'saveGate', 'throughRetries',
  ],
  'Merge.lean': ['comm', 'epoch', 'erased', 'gateComm', 'live', 'marked', 'normalized', 'retained', 'self', 'unique'],
  'Sync.lean': [
    'attempts', 'bounded', 'change', 'fresh', 'lostAnswer', 'lostUpdate', 'merged', 'readConflict', 'refused', 'retry', 'saved', 'stale', 'unclear', 'verified', 'writeConflict',
  ],
};

describe('US-64 AC63: Lean holds the merge, erase and sync rules', () => {
  it('no other part of the repo is proved in Lean', () => {
    const files = execFileSync('git', ['ls-files', '*.lean'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
    expect(files.filter((file) => !SUBJECTS.includes(file.replace('proofs/statements/', 'proofs/')))).toEqual([]);
  });

  it('each proof keeps its promises and has a test that compares it with the shipping code', () => {
    expect(proofs().sort()).toEqual(Object.keys(PROMISES).sort());
    for (const file of proofs()) {
      const theorems = theoremsIn(readFileSync(join(ROOT, 'proofs', file), 'utf8'));
      const statements = readFileSync(join(ROOT, 'proofs/statements', file), 'utf8');
      const names = promisesIn(statements);
      expect(names.sort()).toEqual(PROMISES[file]);
      expect(theorems).toEqual(expect.arrayContaining(PROMISES[file] ?? []));
      expect(existsSync(join(ROOT, modelTestOf(file)))).toBe(true);
    }
  });

  it('refuses an unfinished proof, an invented axiom and a theorem Lean did not answer for', () => {
    const output = `'sound' depends on axioms: [propext,\n Classical.choice, Quot.sound]
'plain' does not depend on any axioms
'gap' depends on axioms: [sorryAx]
'cheat' depends on axioms: [propext, trustMe]`;
    expect(unproved(['sound', 'plain'], output)).toEqual([]);
    expect(unproved(['gap', 'cheat', 'lost'], output)).toEqual([
      'gap rests on sorryAx', 'cheat rests on trustMe', 'lost: Lean gave no answer',
    ]);
  });
});

const plain = 'theorem plain : True := trivial';
const passed = { numPassedTests: 1, numPendingTests: 0, numTodoTests: 0 };
const lean = process.env.LEAN_BIN;

function fixture(source = plain, report = passed) {
  const dir = mkdtempSync(join(tmpdir(), 'lean-test-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'tools'));
  mkdirSync(join(dir, 'proofs/statements'), { recursive: true });
  copyFileSync(join(ROOT, 'tools/prove.mjs'), join(dir, 'tools/prove.mjs'));
  writeFileSync(join(dir, 'proofs/Test.lean'), source);
  writeFileSync(join(dir, 'proofs/statements/Test.lean'), 'example : True := @plain');
  writeFileSync(join(dir, 'npx'), `#!/bin/sh
echo "$@" > compared
echo '${JSON.stringify(report)}'
`, { mode: 0o755 });
  const stub = join(dir, 'lean');
  writeFileSync(stub, `#!/bin/sh
printf '%s\\n' "$@" > args
echo "'plain' does not depend on any axioms"
`, { mode: 0o755 });
  function run(bin: string | null = stub) {
    return spawnSync(process.execPath, ['tools/prove.mjs'], {
      cwd: dir, encoding: 'utf8', env: { ...process.env, LEAN_BIN: bin ?? undefined, PATH: dir + ':' + process.env.PATH },
    });
  }
  return { dir, stub, run };
}

describe('US-64 AC63: prove.mjs', () => {
  it('requires LEAN_BIN and stops before comparisons on Lean errors or extra axioms', () => {
    const { dir, stub, run } = fixture();
    const missing = run(null);
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain('LEAN_BIN is not set');
    writeFileSync(stub, '#!/bin/sh\nexit 2');
    expect(run().status).toBe(1);
    writeFileSync(stub, `#!/bin/sh\necho "'plain' depends on axioms: [trustMe]"`);
    const result = run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('plain rests on trustMe');
    expect(existsSync(join(dir, 'compared'))).toBe(false);
  });

  it('checks with the kernel and warnings as errors, cleans up and requests JSON', () => {
    const { dir, run } = fixture();
    expect(run().status).toBe(0);
    const args = readFileSync(join(dir, 'args'), 'utf8').trim().split('\n');
    const copy = args.pop()!;
    expect(copy).toMatch(/prove-[^/]+\/Test\.lean$/);
    expect(existsSync(dirname(copy))).toBe(false);
    expect(args).toEqual(['-DwarningAsError=true', '-Ddebug.skipKernelTC=false']);
    expect(readFileSync(join(dir, 'compared'), 'utf8')).toContain('--reporter=json');
  });

  it.each([{ numPassedTests: 0 }, { numPendingTests: 1 }, { numTodoTests: 1 }])('refuses incomplete comparisons %j', (counts) => {
    expect(fixture(plain, { ...passed, ...counts }).run().status).toBe(1);
  });

  it.each(['axiom', 'sorry', 'run_cmd', '#eval', 'macro', 'elab', 'skipKernelTC', 'warningAsError', 'native_decide',
    'run_meta', 'macro_rules', 'elab_rules', 'syntax', 'notation', 'infixl', 'implemented_by', 'extern', 'csimp', 'unsafe', 'initialize',
    'infix', 'infixr', 'prefix', 'postfix', 'attribute', '@[instance', 'instance'])(
    'refuses %s before running Lean', (word) => {
      const { dir, run } = fixture(plain + '\n' + word);
      const result = run();
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Test.lean: forbidden ' + word);
      expect(existsSync(join(dir, 'args'))).toBe(false);
    },
  );

  it('ignores comments and asks about modified declarations', () => {
    const source = `/- sorry /- theorem fake -/ axiom -/
-- theorem fake
private theorem secret : True := trivial
namespace Box
protected theorem rule : True := trivial
end Box
@[simp] theorem simple : (0 : Nat) + 0 = 0 := rfl`;
    expect(theoremsIn(source)).toEqual(['secret', 'Box.rule', 'simple']);
    const { stderr } = fixture(plain + '\n' + source).run();
    for (const name of ['secret', 'Box.rule', 'simple']) expect(stderr).toContain(name + ': Lean gave no answer');
  });

  it.each([`/- ${plain} -/`, `def note := "\n${plain}\n"`])('refuses a definition beside %s', (decoy) => {
    const result = fixture(decoy + '\ndef plain : True := trivial').run();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing theorem plain');
  });

  it.skipIf(!lean)('accepts private, protected and attributed theorems', () => {
    const result = fixture(`private ${plain}
protected theorem Box.rule : True := trivial
@[simp] theorem zeroRule (n : Nat) : n + 0 = n := rfl`).run(lean);
    expect(result.status, result.stderr).toBe(0);
  });

  it.skipIf(!lean).each(proofs())('checks the real statements of %s', (file) => {
    const { dir, run } = fixture();
    for (const folder of ['proofs', 'proofs/statements']) {
      copyFileSync(join(ROOT, folder, file), join(dir, folder, 'Test.lean'));
    }
    const result = run(lean);
    expect(result.status, result.stderr).toBe(0);
  });

  it.skipIf(!lean).each(['True := trivial', 'True → 0 = 0 := fun _ => rfl'])('rejects a weakened statement %s', (type) => {
    const { dir, run } = fixture('theorem plain : ' + type);
    writeFileSync(join(dir, 'proofs/statements/Test.lean'), 'example : 0 = 0 := @plain');
    expect(run(lean).status).toBe(1);
  });
});
