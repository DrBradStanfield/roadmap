/**
 * US-83 AC4, the US-25 AC43 pattern: the table DocumentPage.swift (DocumentTextTableTests.swift) and Android's
 * DocumentText.kt (DocumentTextTest.kt) are held to. Generated from document-inline.ts, never written by hand.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) check the Swift and the Kotlin against each
 * changed row; (3) set `tableSHA256` in DocumentTextTableTests.swift to `shasum -a 256` of the new table; (4) run both tests.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCode } from '../../../tests/source-code.mjs';
import { inlineRuns, stackedRows, type InlineRun } from './document-inline';

// The original whole-pattern scan with the US-14 AC19 escape correction.
const REFERENCE = /\\([!-/:-@[-`{-~])|`([^`]+)`|\[([^\]]+)\]\([^()\s]*\)|~~(?=\S)([\s\S]+?)(?<=\S)~~|(?<!\w)(_{1,3})(?=[^\s_])([\s\S]+?)(?<![\s_])\5(?!\w)|(\*{1,3})(?=[^\s*])([\s\S]+?)(?<![\s*\\])\7(?!\*)/g;

function referenceRuns(text: string, style: Omit<InlineRun, 'text'> = {}): InlineRun[] {
  const runs: InlineRun[] = [];
  let at = 0;
  const plain = (words: string) => { if (words) runs.push({ text: words, ...style }); };
  for (const match of text.matchAll(REFERENCE)) {
    plain(text.slice(at, match.index));
    at = match.index + match[0].length;
    const [, escaped, code, link, strike, low, lowWords, star, starWords] = match;
    if (escaped) plain(escaped);
    else if (code) runs.push({ text: code, ...style, code: true });
    else if (link) runs.push(...referenceRuns(link, style));
    else if (strike) runs.push(...referenceRuns(strike, { ...style, strike: true }));
    else {
      const marker = low ?? star;
      const words = lowWords ?? starWords;
      if (!marker || !words) throw new Error('Emphasis needs a marker and text');
      const marks = marker.length;
      runs.push(...referenceRuns(words, { ...style, ...(marks > 1 && { bold: true }), ...(marks !== 2 && { italic: true }) }));
    }
  }
  plain(text.slice(at));
  return runs;
}

const INLINE = [
  '', 'Plain words.', '**Patient:** Sample Person\n**Date:** 2026-01-15', 'See [the clinic](https://example.test/x) and **bold**',
  '*slanted* and _slanted_', '__bold__ then ***both***', '**bold with *slanted* inside**', '*slanted with **bold** inside*',
  'Take `one_tablet` daily', '~~crossed out~~ kept', '2 * 3 * 4', 'snake_case_name and a_b', '5 < 6 and <3.0', '**not closed', 'a ** b ** c',
  '\\*not slanted\\*', '**[bold link](https://example.test)**', '[no address]', 'Result: 2.4 mmol/L (range 0-3)', '**A** and **B**', '100%* of target',
];
const TABLES = [
  [], [['Test', 'Result']], [['Test', 'Result', 'Range'], ['LDL cholesterol', '2.4 mmol/L', '<3.0'], ['HDL', '1.3']],
  [['', 'Now'], ['Weight', '80 kg', 'extra']], [['Name', ''], ['A', 'b']], [['One'], ['a'], []],
];

/** Pieces that look alike are one, as the iPhone gives them. */
const joined = (runs: InlineRun[]) => runs.reduce<InlineRun[]>((all, { text, ...style }) => {
  const last = all[all.length - 1];
  if (!last || JSON.stringify({ ...last, text: '' }) !== JSON.stringify({ text: '', ...style })) return [...all, { text, ...style }];
  return [...all.slice(0, -1), { ...last, text: last.text + text }];
}, []);

const generate = () => ({
  reference: 'packages/health-core/src/document-inline.ts',
  inline: INLINE.map((text) => ({ text, runs: joined(inlineRuns(text)) })),
  stacked: TABLES.map((rows) => ({ rows, stacked: stackedRows(rows) })),
});

const TABLE = join(__dirname, '__fixtures__/document-text-cases.json');

describe('US-83 AC4: the words of a document', () => {
  it('US-14 AC19 keeps escaped stars inside italics', () => {
    const rows = JSON.parse(readFileSync(join(__dirname, '__fixtures__/document-escapes.json'), 'utf8')) as { text: string; runs: InlineRun[] }[];
    for (const row of rows) expect(joined(inlineRuns(row.text))).toEqual(row.runs);
  });

  it('preserves every run on the table and seeded mixtures of marks', () => {
    let seed = 8314;
    const pieces = ['a', ' ', '\n', '*', '**', '***', '_', '__', '___', '~~', '~', '\\*', '\\', '`', '[', ']', '](x)', '[]()', '(', '9', '!', 'é'];
    const pick = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return pieces[(seed >>> 16) % pieces.length];
    };
    for (const text of INLINE) expect(inlineRuns(text)).toEqual(referenceRuns(text));
    for (let i = 0; i < 2000; i++) {
      const text = Array.from({ length: i % 64 }, pick).join('');
      expect(inlineRuns(text), text).toEqual(referenceRuns(text));
    }
  });

  it('searches once per unclosed marker, including nested opening brackets', () => {
    for (const size of [1, 256, 1024]) {
      const text = '*a **b ***c _d __e ___f ~~g [h '.repeat(size);
      let searches = 0;
      expect(inlineRuns(text, {}, () => searches++)).toEqual([{ text }]);
      expect(searches).toBe(8);
    }
  });

  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 1)}\n`).toMatchFileSnapshot('./__fixtures__/document-text-cases.json');
  });

  it('keeps no address, and styles only what is marked', () => {
    expect(inlineRuns('See [the clinic](https://example.test/x) and **bold**').map(({ text }) => text).join('')).toBe('See the clinic and bold');
    expect(inlineRuns('2 * 3 * 4')).toEqual([{ text: '2 * 3 * 4' }]);
  });

  it('the Swift copy was checked against this table (DocumentTextTableTests tableSHA256)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/DocumentTextTableTests.swift'));
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check the Swift copy against each changed case, then update tableSHA256').toBe(hash);
  });
});
