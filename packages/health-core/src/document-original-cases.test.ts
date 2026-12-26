/**
 * US-14 AC9: a document's delete and "View original file" flows, as one table every client replays. The table
 * (__fixtures__/document-original-cases.json) names each state x event and the state that follows; the web's
 * DocumentLightbox runs these functions (its own tests, widget-src/src/components/DocumentLightbox.test.tsx), and the
 * iPhone's DocumentPage replays the original rows (ios/HealthRoadmapTests/DocumentOriginalTableTests.swift).
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deleteTransition, originalTransition, type DeleteStep, type OriginalView } from './document-original';

interface Row<S, E> { state: S; event: E; next: S }
const table: { delete: Row<DeleteStep, 'press' | 'settled' | 'refused'>[]; original: Row<OriginalView, 'open' | 'opened' | 'missing'>[] } =
  JSON.parse(readFileSync(join(__dirname, '__fixtures__/document-original-cases.json'), 'utf8'));

const product = <S, E>(states: S[], events: E[]) => states.flatMap((state) => events.map((event) => `${state} ${event}`)).sort();
const keys = (rows: Row<unknown, unknown>[]) => rows.map((r) => `${r.state} ${r.event}`).sort();

describe('US-14 AC9: the document original and delete table', () => {
  it('names every state x event once', () => {
    expect(keys(table.delete)).toEqual(product(['idle', 'confirming', 'deleting', 'failed'], ['press', 'settled', 'refused']));
    expect(keys(table.original)).toEqual(product(['idle', 'opening', 'failed'], ['open', 'opened', 'missing']));
  });

  it('matches the hash the Swift replay was checked against', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/document-original-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/DocumentOriginalTableTests.swift'));
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1], 'the table changed: check the Swift port, then update tableSHA256').toBe(hash);
  });

  it.each(table.delete)('delete: $state + $event -> $next', ({ state, event, next }) => {
    expect(deleteTransition(state, event)).toBe(next);
  });

  it.each(table.original)('original: $state + $event -> $next', ({ state, event, next }) => {
    expect(originalTransition(state, event)).toBe(next);
  });
});
