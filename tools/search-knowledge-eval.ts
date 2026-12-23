#!/usr/bin/env tsx
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadBlogIndex } from '../app/lib/blog-index.server';
import { buildIndex, MAX_K, search, VARIANTS, type Entry, type Weights } from '../app/lib/search-knowledge';

const ROUTER = { passed: 297, of: 304 };

const LIVE = 'tools/test-queries.json';
// Gate on a frozen snapshot because the chat-health loop edits LIVE weekly.
const SNAPSHOT = 'tools/fixtures/search-knowledge-fixtures.json';

export interface Fixture {
  query: string;
  expected?: string[];
  must_not_route?: string[];
  answer_handles?: string[];
  expected_classification?: string;
}

const readJson = (path: string): Fixture[] => JSON.parse(readFileSync(join(process.cwd(), path), 'utf8'));
export const loadFixtures = (): Fixture[] => readJson(LIVE);
export const loadSnapshot = (): Fixture[] => readJson(SNAPSHOT);

// Skip `expected: []` (route nothing) for recall; callers still check `must_not_route` on all fixtures.
export function recallFixtures(all: Fixture[]): (Fixture & { expected: string[] })[] {
  return all.filter((f): f is Fixture & { expected: string[] } => Array.isArray(f.expected) && f.expected.length > 0);
}

export function skipCounts(all: Fixture[]): { emptyExpected: number; classificationOnly: number; answerOnly: number } {
  const noExpected = all.filter((f) => !Array.isArray(f.expected));
  return {
    emptyExpected: all.filter((f) => Array.isArray(f.expected) && f.expected.length === 0).length,
    classificationOnly: noExpected.filter((f) => f.expected_classification !== undefined && !f.answer_handles).length,
    answerOnly: noExpected.filter((f) => f.answer_handles).length,
  };
}

export function snapshotOf(all: Fixture[]): Fixture[] {
  return all
    .filter((f) => Array.isArray(f.expected) && (f.expected.length > 0 || f.must_not_route?.length))
    .map(({ query, expected, must_not_route }) => ({ query, expected, ...(must_not_route ? { must_not_route } : {}) }));
}

// Tune on even indices and hold out odd ones. Neither half holds out the abbreviation map.
export function half<T>(fixtures: T[], which: 'even' | 'odd'): T[] {
  return fixtures.filter((_, i) => i % 2 === (which === 'even' ? 0 : 1));
}

export function evaluate(
  fixtures: Fixture[],
  entries: Entry[],
  weights: Weights,
): { n: number; top1: number; top3: number; top8: number; violations: number } {
  const index = buildIndex(entries, weights);
  const result = { n: 0, top1: 0, top3: 0, top8: 0, violations: 0 };
  for (const f of fixtures) {
    const handles = search(index, f.query, MAX_K).map((h) => h.handle);
    if (f.must_not_route?.some((h) => handles.includes(h))) result.violations++;
    if (!f.expected?.length) continue;
    const rank = handles.findIndex((h) => f.expected?.includes(h));
    result.n++;
    if (rank === 0) result.top1++;
    if (rank >= 0 && rank < 3) result.top3++;
    if (rank >= 0) result.top8++;
  }
  return result;
}

const pct = (hits: number, n: number) => `${hits}/${n} (${((100 * hits) / n).toFixed(1)}%)`;

function report(all: Fixture[], source: string): string {
  const entries = loadBlogIndex();
  const scored = recallFixtures(all);
  const halves = { even: half(scored, 'even'), odd: half(scored, 'odd'), all: scored };
  const rows = Object.entries(VARIANTS).flatMap(([name, weights]) => Object.entries(halves).map(([which, set]) => {
    const r = evaluate(set, entries, weights);
    return `| ${name} | ${which} | ${pct(r.top1, r.n)} | ${pct(r.top3, r.n)} | ${pct(r.top8, r.n)} |`;
  }));
  const skipped = skipCounts(all);
  const violations = Object.entries(VARIANTS).map(([name, weights]) => `${name} ${evaluate(all, entries, weights).violations}`);
  return [
    `Lexical ranker over ${entries.length} entries; ${source}, ${scored.length} fixtures with an expected handle.`,
    `Skipped: ${skipped.emptyExpected} with expected: [], ${skipped.classificationOnly} classification-only, ${skipped.answerOnly} answer-only.`,
    `must_not_route handles in a top 8: ${violations.join(', ')}.`,
    '',
    '| Ranker | Half | Top-1 | Top-3 | Top-8 |',
    '|---|---|---|---|---|',
    ...rows,
    `| live router (Sonnet 5.5, any expected in its set, incl. route-nothing) | all 304 | n/a | ${pct(ROUTER.passed, ROUTER.of)} | n/a |`,
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = process.argv[2];
  if (flag === '--write-snapshot') {
    writeFileSync(join(process.cwd(), SNAPSHOT), `${JSON.stringify(snapshotOf(loadFixtures()), null, 2)}\n`);
    process.stdout.write(`Wrote ${SNAPSHOT}\n`);
  } else {
    process.stdout.write(flag === '--live' ? report(loadFixtures(), LIVE) : report(loadSnapshot(), SNAPSHOT));
  }
}
