// US-07 AC33: evidence.ts and card-wording.ts are split by card family. Two rules
// hold the split: the general files load neither the medicine nor the flag code,
// and every family map is joined into SUGGESTION_EVIDENCE once, with no key in two maps.
import { readCode } from '../../../tests/source-code.mjs';
import { describe, it, expect } from 'vitest';
import { SUGGESTION_EVIDENCE } from './evidence';
import * as general from './evidence-general';
import * as flags from './evidence-flags';
import * as medicines from './evidence-medicines';
import * as screening from './evidence-screening';

const GENERAL_FILES = ['evidence-general.ts', 'card-wording-general.ts'];
const FORBIDDEN = ['evidence-flags.ts', 'evidence-medicines.ts', 'card-wording.ts'];

/** The local files a file loads at run time (type-only imports are erased), followed transitively. */
function valueImports(file: string, seen = new Set<string>()): Set<string> {
  const source = readCode(new URL(`./${file}`, import.meta.url));
  for (const [, kind, spec] of source.matchAll(/^(?:import|export)\s+(type\s+)?[^;]*?from\s+'(\.\/[\w.-]+)'/gm)) {
    const target = `${spec.slice(2)}.ts`;
    if (kind || seen.has(target)) continue;
    seen.add(target);
    valueImports(target, seen);
  }
  return seen;
}

describe('evidence and card wording split by family (US-07 AC33)', () => {
  it('the general files load neither the flag nor the medicine files', () => {
    for (const file of GENERAL_FILES) {
      const loaded = [...valueImports(file)];
      expect(loaded.filter((f) => FORBIDDEN.includes(f) || f === 'evidence.ts'), file).toEqual([]);
    }
  });

  it('the scan sees a value import: flags loads general, medicines loads flags', () => {
    expect([...valueImports('evidence-flags.ts')]).toContain('evidence-general.ts');
    expect([...valueImports('evidence-medicines.ts')]).toEqual(expect.arrayContaining(['evidence-flags.ts', 'evidence-general.ts']));
  });

  it('every family map is joined into SUGGESTION_EVIDENCE, and no key sits in two maps', () => {
    const maps = [general, flags, medicines, screening].flatMap((m) =>
      Object.entries(m).filter(([name, v]) => name.endsWith('_EVIDENCE') && !Array.isArray(v)).map(([, map]) => map as Record<string, unknown>));
    const keys = maps.flatMap((m) => Object.keys(m));
    expect(maps.length).toBeGreaterThan(4);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
    expect([...keys].sort()).toEqual(Object.keys(SUGGESTION_EVIDENCE).sort());
  });
});
