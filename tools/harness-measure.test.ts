// Harness measure (docs/harness-measure-2026-12.md): the pure computation behind the before/after comparison.
import { describe, it, expect } from 'vitest';
import { pickWindow, measure, totals, format } from './harness-measure.mjs';

const at = (h: number) => new Date(Date.parse('2026-12-01T00:00:00Z') + h * 3_600_000).toISOString();
const pr = (number: number, openH: number, mergedH: number, extra: Record<string, unknown> = {}) => ({
  number, title: `PR ${number}`, body: '', createdAt: at(openH), mergedAt: at(mergedH),
  commits: [{}, {}], headRefName: `claude/b${number}`, ...extra,
});

describe('pickWindow', () => {
  const prs = [pr(5, 0, 50), pr(1, 0, 10), pr(2, 0, 20), pr(9, 0, 30), pr(3, 0, 40)];
  it('takes the PRs merged just before the anchor, oldest first, by merge time not number', () => {
    expect(pickWindow(prs, 9, 'before', 2).map((p) => p.number)).toEqual([1, 2]);
  });
  it('takes the PRs merged just after the anchor', () => {
    expect(pickWindow(prs, 9, 'after', 5).map((p) => p.number)).toEqual([3, 5]);
  });
  it('refuses an anchor that is not in the list', () => {
    expect(() => pickWindow(prs, 77, 'before', 2)).toThrow(/PR 77/);
  });
});

describe('measure', () => {
  const p = pr(100, 0, 6);
  it('counts commits, hours open, and only the failed runs while the PR was open', () => {
    const runs = [
      { conclusion: 'failure', createdAt: at(1) },
      { conclusion: 'timed_out', createdAt: at(2) },
      { conclusion: 'success', createdAt: at(3) },
      { conclusion: 'cancelled', createdAt: at(3) },
      { conclusion: 'failure', createdAt: at(-5) }, // an older PR on the same branch name
      { conclusion: 'failure', createdAt: at(9) }, // after the merge
    ];
    expect(measure(p, runs, [])).toEqual({ number: 100, commits: 2, hours: 6, failedRuns: 2, namedBy: [] });
  });
  it('lists later merged PRs that name it by #n or PR n, not earlier ones or a longer number', () => {
    const later = [
      pr(101, 7, 8, { body: 'Fixes a bug from #100.' }),
      pr(102, 7, 9, { title: 'Follow-up to PR 100' }),
      pr(103, 7, 10, { body: 'See #1000 and PR 1001' }),
      pr(99, 0, 2, { body: 'Precedes #100' }),
    ];
    expect(measure(p, [], later).namedBy).toEqual([101, 102]);
  });
});

describe('totals and format', () => {
  const rows = [
    { number: 1, commits: 1, hours: 2, failedRuns: 0, namedBy: [] },
    { number: 2, commits: 4, hours: 10, failedRuns: 3, namedBy: [7] },
    { number: 3, commits: 2, hours: 4, failedRuns: 1, namedBy: [] },
  ];
  it('sums, takes the median of hours and counts PRs with a failure or a later mention', () => {
    expect(totals(rows)).toEqual({
      prs: 3, commits: 7, hours: 16, medianHours: 4, failedRuns: 4, prsWithFailedRun: 2, prsNamedLater: 1,
    });
  });
  it('prints one row per PR and a totals row', () => {
    const lines = format(rows).split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[3]).toBe('| 2 | 4 | 10 | 3 | 7 |');
    expect(lines[5]).toBe('| **3 PRs** | 7 | 16 (median 4) | 4 (2 PRs) | 1 PRs |');
  });
});
