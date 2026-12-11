/**
 * US-09 AC7m: the last scrub's passes (FINAL_PASSES in scrub-vocabulary.ts) on text with
 * brackets in it, a range in a pair, and long adversarial runs. Checked on the browser's
 * scrubEventText, the server's source and its generated copy. Synthetic strings only.
 */
import { describe, it, expect } from 'vitest';
import * as source from './sentry-scrub';
import * as serverSource from './sentry-scrub-server';
import { FINAL_PASSES } from './scrub-vocabulary';
// @ts-expect-error -- plain .mjs script with no declarations; this test only needs its runtime exports.
import * as copy from '../../../instrument-scrub.mjs';

type Pass = readonly [RegExp, (taken: string, ...parts: string[]) => string, string?];
const lastScrubs = [source, serverSource, copy] as Array<{ scrubEventText: (event: { message: string }) => void }>;
const finalScrub = (impl: (typeof lastScrubs)[number], text: string) => { const event = { message: text }; impl.scrubEventText(event); return event.message; };
const scrubsTo = (cases: string[][]) => {
  for (const impl of lastScrubs) for (const [text, scrubbed] of cases) expect(finalScrub(impl, text), JSON.stringify(text)).toBe(scrubbed);
};
const runPasses = (passes: readonly Pass[], text: string) =>
  passes.reduce((t, [re, to, needs]) => (needs && !t.includes(needs) ? t : t.replace(re, to)), text);

// The passes as they were before brackets could sit in a line-break gap and a range could
// take a pair: rebuilt from today's sources, so the comparison below has a fixed "before".
const GAP = String.raw`(?:(?!\[value\])\D)`;
const LINE_GAP = String.raw`(?:(?!\[value\])[^\d\n])`;
const RANGE = String.raw`(?:-\d+(?:[.,]\d+)?)?`;
const unlook = (src: string) => { const at = src.lastIndexOf('(?='); return src.slice(0, at) + src.slice(at + 3, -1); };
const BEFORE: readonly Pass[] = FINAL_PASSES.map(([re, to], i) => {
  const src = i < 2 ? re.source.split(GAP).join('[^\\d[]').split(LINE_GAP).join('[^\\d\\n[]') : unlook(re.source.replace(RANGE, ''));
  expect(src, `pass ${i} rebuilt`).not.toBe(re.source);
  return [new RegExp(src, re.flags), to, i < 2 ? '\n' : undefined] as const;
});
const before = (text: string) => runPasses(BEFORE, source.scrubText(text));

/** True when `full` is `base` with some characters turned into "[value]" (each 1 to 7 characters). */
const onlyAddsValues = (base: string, full: string): boolean => {
  const at = Array.from({ length: full.length + 8 }, () => new Set<number>());
  at[0].add(0);
  for (let j = 0; j < full.length; j += 1) {
    for (const i of at[j]) {
      if (base[i] === full[j]) at[j + 1].add(i + 1);
      if (full.startsWith('[value]', j)) for (let k = i + 1; k <= Math.min(i + 7, base.length); k += 1) at[j + 7].add(k);
    }
  }
  return at[full.length].has(base.length);
};

describe('US-09 AC7m: the last scrub across brackets and ranges', () => {
  it('a bracket that is not "[value]" may sit between a name, a line break and its value', () => {
    // The rebuilt passes left each of these as it was.
    for (const text of ['LDL [mmol/L]\n3.2', '"LDL": [\n  3.2]', '3.2\n[fasting] LDL']) expect(before(text)).toBe(text);
    scrubsTo([['LDL [mmol/L]\n3.2', 'LDL [mmol/L]\n[value]'], ['"LDL": [\n  3.2]', '"LDL": [\n  [value]]'],
      ['3.2\n[fasting] LDL', '[value]\n[fasting] LDL'], ['LDL\n[3.2]', 'LDL\n[[value]]'],
      // A "[value]" already written is never crossed, in any case, and the 20-character limit stands.
      ['LDL 5 mg\n3.2', 'LDL [value]\n3.2'], ['LDL [VALUE]\n3.2', 'LDL [VALUE]\n3.2'], ['3.2\n[value] LDL', '3.2\n[value] LDL'],
      [`LDL [${'x'.repeat(20)}]\n3.2`, `LDL [${'x'.repeat(20)}]\n3.2`]]);
  });

  it('a range on one side of a pair, and a pair after a pair, lose every number', () => {
    expect(before('120-140 / 90 BP')).toBe('120-140 / [value] BP');
    expect(before('120 / [value] / 80')).toBe('[value] / [value] / 80');
    scrubsTo([['120-140 / 90 BP', '[value]-[value] / [value] BP'], ['120 / [value] / 80', '[value] / [value] / [value]'],
      ['BP 120 / 80 / 70', 'BP [value] / [value] / 70'], ['on 2026-12-11 / [value]', 'on 2026-12-11 / [value]']]);
  });

  it('every digit the passes hid before is still hidden, and no text is shorter', () => {
    const names = ['LDL', 'BP', 'blood pressure', 'HbA1c', 'B12', 'ferritin', 'T4', '25(oh)d', 'IGF 1', 'IGF-1'];
    const parts = ['[', ']', '[mmol/L]', '[value]', '[VALUE]', '"LDL": [', '\n', '\r\n', ' / ', ' over ', '-', ': ', ' ',
      '3.2', '140', '90', '120-140', '7f3e', '12345678.9', 'id', 'mg'];
    let seed = 20261212;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
    const texts = ['LDL [mmol/L]\n3.2', '"LDL": [\n  3.2]', '3.2\n[fasting] LDL', 'BP 140 / 90', 'LDL\n3.2', '3.2\nLDL',
      ...Array.from({ length: 3000 }, () => Array.from({ length: 3 + Math.floor(rnd() * 6) }, () => pick(rnd() < 0.3 ? names : parts)).join(''))];
    let added = 0;
    for (const text of texts) {
      const was = before(text);
      for (const impl of lastScrubs) {
        const now = finalScrub(impl, text);
        expect(onlyAddsValues(was, now), `${JSON.stringify(text)}: ${JSON.stringify(was)} then ${JSON.stringify(now)}`).toBe(true);
        if (impl === source && now !== was) added += 1;
      }
    }
    // The inputs reach the change, so the check above is not vacuous.
    expect(added).toBeGreaterThan(10);
  });

  // Growth, not speed (an absolute budget fails on a loaded machine, docs/gotchas.md):
  // 4x the text must take under 12x the time (quadratic would be 16x), each size the fastest of
  // three runs. The sizes are large enough that the small run is well over a millisecond.
  it('long runs of brackets, line breaks and digits stay linear, on both copies', () => {
    const SIZES = [200_000, 800_000];
    const runs = [
      (n: number) => ('LDL [\n[ ' + '1'.repeat(40) + ' [').repeat(n / 50).slice(0, n),
      (n: number) => ('9'.repeat(30) + '\n[ [ [\n[valu ldl ').repeat(n / 50).slice(0, n),
      (n: number) => ('[\n'.repeat(12) + 'ferritin ').repeat(n / 33).slice(0, n),
      (n: number) => ('1-2 / [value] / ' + '3'.repeat(20) + '[[').repeat(n / 50).slice(0, n),
      (n: number) => 'ldl'.padEnd(n, '\n['),
      (n: number) => '1'.repeat(n / 2) + '-' + '1'.repeat(n / 2) + 'x [',
      (n: number) => '[value] / ' + '1'.repeat(n) + 'a',
    ];
    for (const [name, passes] of [['source', FINAL_PASSES], ['copy', copy.TEST_ONLY_FINAL_PASSES]] as Array<[string, readonly Pass[]]>) {
      runs.forEach((build, r) => {
        const fastest = (text: string) => {
          let best = Infinity;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const start = performance.now();
            runPasses(passes, text);
            best = Math.min(best, performance.now() - start);
          }
          return best;
        };
        const [small, large] = SIZES.map((size) => fastest(build(size)));
        expect(large, `${name} run ${r} at ${SIZES[1]}`).toBeLessThan(5_000);
        expect(large / Math.max(small, 1), `${name} run ${r}: growth from ${SIZES[0]} to ${SIZES[1]}`).toBeLessThan(12);
      });
    }
  }, 60_000);
});
