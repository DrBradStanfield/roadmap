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
  const last = all.at(-1);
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
