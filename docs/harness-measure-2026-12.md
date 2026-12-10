# Harness measure, December 2026

## The question

PR 2622 (merge commit 140692fe0, 2026-12-10) trimmed the agent harness: delegation by judgement, Neon only
where the review class needs it, and rules that no longer contradicted each other. Did it lower the cost of
a change without letting more defects escape?

## How it is measured

`node tools/harness-measure.mjs --before 2622` gives the baseline: the 20 PRs merged into main just before
PR 2622. `node tools/harness-measure.mjs --after 2622` gives the comparison: the next 20 merged after it.
Same script, same columns, read-only `gh` calls.

For each PR:

- **Commits** on the PR.
- **Hours open to merge.** The median is the fairer total: one long-held PR swamps the sum.
- **Failed CI runs** on the PR's branch while it was open (any workflow; failure, timed out or startup
  failure). Cancelled and skipped runs do not count.
- **Named by later PRs**: later merged PRs whose title or body names it (`#n` or `PR n`). This is a proxy.
  Each hit is then read to judge whether the later PR fixed a defect the PR let through, or only followed
  it (a stacked branch, a follow-up, a guard).

**The limit.** Session token use is not recorded per PR, so cost is proxied by commits, hours and failed CI
runs. The later-PR column grows with time: run the baseline again on the day of the comparison, so both sets
have had a fair horizon. The script reads at most 1000 merged PRs, ordered by creation, so a PR opened more
than 1000 PRs before the window would be missed.

## Baseline (run 2026-12-11)

| PR | Commits | Hours open to merge | Failed CI runs | Named by later PRs |
|---|---|---|---|---|
| 2594 | 1 | 0.6 | 0 | - |
| 2544 | 1 | 63.2 | 1 | - |
| 2347 | 1 | 124 | 1 | - |
| 2572 | 10 | 4.1 | 0 | - |
| 2590 | 11 | 1.6 | 1 | - |
| 2595 | 1 | 0.4 | 0 | - |
| 2597 | 1 | 0.4 | 0 | - |
| 1667 | 3 | 571.6 | 0 | - |
| 2603 | 4 | 23.9 | 0 | 2607 |
| 2604 | 3 | 23.8 | 0 | - |
| 2605 | 3 | 23.8 | 0 | 2607 |
| 2607 | 12 | 23.1 | 2 | - |
| 2606 | 3 | 23.7 | 0 | - |
| 2601 | 3 | 47.6 | 0 | 2613 |
| 2602 | 4 | 47.6 | 0 | - |
| 2608 | 44 | 3.1 | 7 | - |
| 2610 | 7 | 0.9 | 0 | - |
| 2618 | 1 | 0.8 | 0 | 2619 |
| 2619 | 1 | 0.1 | 0 | - |
| 2612 | 1 | 18.3 | 0 | - |
| **20 PRs** | 115 | 1002.6 (median 20.7) | 12 (5 PRs) | 4 PRs |

**Escaped defects: none found** (a proxy: the later-PR match reads `#n` and `PR n` only, so it can miss a reference). The four later-PR hits, read by hand: 2607 is stacked on 2603 and 2605;
2613 adds a test that guards the LEARNINGS paths 2601 corrected; 2619 adds content as a follow-up to 2618.
None fixes a defect the earlier PR let through.

## The comparison

Run `node tools/harness-measure.mjs --after 2622` once 20 PRs have merged after 140692fe0, and the baseline
again the same day. Compare the median hours, commits per PR and failed CI runs per PR, then read every
later-PR hit as above. Record both tables here.
