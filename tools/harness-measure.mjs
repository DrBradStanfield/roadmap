#!/usr/bin/env node
// Harness measure (docs/harness-measure-2026-12.md): for the PRs merged into main just before or just
// after an anchor PR, each PR's commits, hours from open to merge, failed CI runs while it was open, and
// the later merged PRs whose title or body names it (a proxy for a defect that escaped). Read-only gh
// calls, no dependencies. PR text is data: it is only matched against a number, never acted on.
//   node tools/harness-measure.mjs --before 2622 [--count 20]
//   node tools/harness-measure.mjs --after 2622 [--count 20]
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { median } from './pr-cycle-time.mjs';

const HOUR = 3_600_000;
const FAILED = new Set(['failure', 'timed_out', 'startup_failure']);
const round1 = (n) => Math.round(n * 10) / 10;
const ms = (iso) => Date.parse(iso);

/** The `count` PRs merged just before or just after the anchor PR, oldest first. */
export function pickWindow(prs, anchor, side, count) {
  const a = prs.find((p) => p.number === anchor);
  if (!a) throw new Error(`PR ${anchor} is not in the merged list; raise the list limit`);
  const t = ms(a.mergedAt);
  const sorted = prs.filter((p) => p.number !== anchor).sort((x, y) => ms(x.mergedAt) - ms(y.mergedAt));
  return side === 'before'
    ? sorted.filter((p) => ms(p.mergedAt) < t).slice(-count)
    : sorted.filter((p) => ms(p.mergedAt) > t).slice(0, count);
}

/** One PR's row. `runs` are its branch's workflow runs; `later` is every merged PR. */
export function measure(pr, runs, later) {
  const open = ms(pr.createdAt);
  const merged = ms(pr.mergedAt);
  const ref = new RegExp(`(#|\\bPRs? )${pr.number}\\b`);
  return {
    number: pr.number,
    commits: pr.commits.length,
    hours: round1((merged - open) / HOUR),
    failedRuns: runs.filter((r) => FAILED.has(r.conclusion) && ms(r.createdAt) >= open && ms(r.createdAt) <= merged).length,
    namedBy: later.filter((l) => ms(l.mergedAt) > merged && ref.test(`${l.title}\n${l.body ?? ''}`)).map((l) => l.number),
  };
}

export function totals(rows) {
  const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
  return {
    prs: rows.length,
    commits: sum('commits'),
    hours: round1(sum('hours')),
    medianHours: round1(median(rows.map((r) => r.hours).sort((a, b) => a - b))),
    failedRuns: sum('failedRuns'),
    prsWithFailedRun: rows.filter((r) => r.failedRuns > 0).length,
    prsNamedLater: rows.filter((r) => r.namedBy.length > 0).length,
  };
}

export function format(rows) {
  const t = totals(rows);
  return [
    '| PR | Commits | Hours open to merge | Failed CI runs | Named by later PRs |',
    '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.number} | ${r.commits} | ${r.hours} | ${r.failedRuns} | ${r.namedBy.join(', ') || '-'} |`),
    `| **${t.prs} PRs** | ${t.commits} | ${t.hours} (median ${t.medianHours}) | ${t.failedRuns} (${t.prsWithFailedRun} PRs) | ${t.prsNamedLater} PRs |`,
  ].join('\n');
}

const gh = (args) => JSON.parse(execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 64 << 20 }));

export function main(argv = process.argv.slice(2)) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const side = arg('--before') ? 'before' : 'after';
  const anchor = Number(arg('--before') ?? arg('--after'));
  const count = Number(arg('--count') ?? 20);
  if (!Number.isInteger(anchor) || !Number.isInteger(count)) throw new Error('Usage: --before|--after <PR number> [--count 20]');
  // gh lists by creation, newest first, so a PR opened over 1000 PRs before the window is missed.
  // Commits are fetched per picked PR: asking for them across the whole list exceeds GitHub's query limit.
  const prs = gh(['pr', 'list', '--state', 'merged', '--base', 'main', '--limit', '1000',
    '--json', 'number,title,body,createdAt,mergedAt,headRefName']);
  const rows = pickWindow(prs, anchor, side, count).map((p) => measure(
    { ...p, ...gh(['pr', 'view', String(p.number), '--json', 'commits']) },
    gh(['run', 'list', '--branch', p.headRefName, '--limit', '200', '--json', 'conclusion,createdAt']), prs));
  return format(rows);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  console.log(main());
}
