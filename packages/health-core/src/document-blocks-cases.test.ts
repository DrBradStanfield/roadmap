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
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MARKDOWN_INPUTS } from './__fixtures__/document-markdown-inputs';

const TABLE = join(__dirname, '__fixtures__/document-blocks-cases.json');
const table = (): { cases: { name: string; md: string; title: string | null }[] } => JSON.parse(readFileSync(TABLE, 'utf8'));

describe('US-14 AC17: the document blocks cases', () => {
  it('holds every shared input, in order', () => {
    expect(table().cases.map(({ name, md, title }) => ({ name, md, title }))).toEqual(MARKDOWN_INPUTS);
  });

  it('the Swift copy was checked against this table (DocumentBlocksPinTests tableSHA256)', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readFileSync(join(__dirname, '../../../ios/HealthRoadmapTests/DocumentBlocksPinTests.swift'), 'utf8');
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check the Swift copy against each changed case, then update tableSHA256').toBe(hash);
  });
});
