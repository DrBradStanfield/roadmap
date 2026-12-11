# sentry-fix loop — standing rules (Brad's file)

The rules that decide what a run closes, skips, discounts, gates or leaves out of its report, and Brad's
recorded rulings, each citing where he gave it (issue number, AC or commit). Facts and findings go in
LEARNINGS.md, never here. Every run reads this file at its start, right after the charter, and never edits it
(`tools/loop-push.mjs` refuses it). Want a rule changed? Say so in the run report with the evidence and open a
decision issue.

## Rulings

- **Router first-try timeouts get no code change** (Brad 2026-10-17, issue #157; moved here from LEARNINGS.md
  2026-12-11). The router's 5 s try and one retry stay; a timeout, probably upstream, is reported as a base rate,
  not fixed.
