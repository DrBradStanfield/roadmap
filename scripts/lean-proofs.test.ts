import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { modelTestOf, proofs, theoremsIn, unproved } from '../tools/prove.mjs';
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
    expect(files.filter((file) => !SUBJECTS.includes(file))).toEqual([]);
  });

  it('each proof keeps its promises and has a test that compares it with the shipping code', () => {
    expect(proofs().sort()).toEqual(Object.keys(PROMISES).sort());
    for (const file of proofs()) {
      const theorems = theoremsIn(readFileSync(join(ROOT, 'proofs', file), 'utf8'));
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
