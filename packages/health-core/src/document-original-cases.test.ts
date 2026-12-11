/**
 * US-14 AC9: a document's delete and "View original file" flows, as one table every client replays. The table
 * (__fixtures__/document-original-cases.json) names each state x event and the state that follows; the web's
 * DocumentLightbox runs these functions (its own tests, widget-src/src/components/DocumentLightbox.test.tsx).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { deleteTransition, originalTransition, type DeleteStep, type OriginalView } from './document-original';

interface Row<S, E> { state: S; event: E; next: S }
const table: { delete: Row<DeleteStep, 'press' | 'settled'>[]; original: Row<OriginalView, 'open' | 'opened' | 'missing'>[] } =
  JSON.parse(readFileSync(join(__dirname, '__fixtures__/document-original-cases.json'), 'utf8'));

const product = <S, E>(states: S[], events: E[]) => states.flatMap((state) => events.map((event) => `${state} ${event}`)).sort();
const keys = (rows: Row<unknown, unknown>[]) => rows.map((r) => `${r.state} ${r.event}`).sort();

describe('US-14 AC9: the document original and delete table', () => {
  it('names every state x event once', () => {
    expect(keys(table.delete)).toEqual(product(['idle', 'confirming', 'deleting'], ['press', 'settled']));
    expect(keys(table.original)).toEqual(product(['idle', 'opening', 'failed'], ['open', 'opened', 'missing']));
  });

  it.each(table.delete)('delete: $state + $event -> $next', ({ state, event, next }) => {
    expect(deleteTransition(state, event)).toBe(next);
  });

  it.each(table.original)('original: $state + $event -> $next', ({ state, event, next }) => {
    expect(originalTransition(state, event)).toBe(next);
  });
});
