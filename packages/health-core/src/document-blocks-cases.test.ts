/**
 * US-14 AC17: the case table that pins the iPhone's own markdown splitter (DocumentPage.swift
 * DocumentText.blocks, the fallback for an engine that sends no blocks). First written from that
 * splitter on main, run over the shared inputs. The Swift test's `tableSHA256` must equal the
 * committed table's hash, so a table changed without checking the phone fails here, in CI, which
 * runs no Swift.
 *
 * After a change: (1) regenerate with `npx vitest run <this file> -u`; (2) set `tableSHA256` in
 * DocumentBlocksPinTests.swift to `shasum -a 256` of the new table; (3) run that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MARKDOWN_INPUTS } from './__fixtures__/document-markdown-inputs';
import { documentBlocks, IPHONE_BLOCK_RULES, type DocumentBlock } from './document-blocks';

const TABLE = join(__dirname, '__fixtures__/document-blocks-cases.json');
const table = (): { cases: { name: string; md: string; title: string | null }[] } => JSON.parse(readFileSync(TABLE, 'utf8'));

/** The blocks as the iPhone's splitter gives them: one per list item. */
const asThePhoneDraws = (blocks: DocumentBlock[]) => blocks.flatMap((block): object[] => {
  if (block.kind === 'bullets') return block.items.map((text) => ({ kind: 'bullet', text }));
  if (block.kind === 'numbered') return block.items.map(({ marker, text }) => ({ kind: 'numbered', marker, text }));
  return [block];
});

describe('US-14 AC17: the document blocks cases', () => {
  it('holds every shared input, in order', () => {
    expect(table().cases.map(({ name, md, title }) => ({ name, md, title }))).toEqual(MARKDOWN_INPUTS);
  });

  it('is health-core documentBlocks with the iPhone rules, byte for byte the table written from the phone on main', async () => {
    const cases = MARKDOWN_INPUTS.map(({ name, md, title }) => ({ name, md, title, blocks: asThePhoneDraws(documentBlocks(md, title, IPHONE_BLOCK_RULES)) }));
    const reference = 'health-core document-blocks.ts documentBlocks(md, title, IPHONE_BLOCK_RULES), one block per list item as the iPhone draws them (DocumentPage.swift DocumentText.blocks)';
    await expect(`${JSON.stringify({ reference, cases }, null, 1)}\n`).toMatchFileSnapshot('./__fixtures__/document-blocks-cases.json');
  });

  it('the Swift copy was checked against this table (DocumentBlocksPinTests tableSHA256)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/DocumentBlocksPinTests.swift'));
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check the Swift copy against each changed case, then update tableSHA256').toBe(hash);
  });
});
