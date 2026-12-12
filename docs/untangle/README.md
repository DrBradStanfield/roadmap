# Untangle ledger

Two ledgers track the untangle work (method: `.claude/skills/untangle`).

- `leads/`: where each item of the November 2026 structural audit stands on `main`.
- `state-leads/`: the leads from our own surveys of implicit state in the web widget.
- `test-audit/`: the test-suite audit of 2026-11-13 (ledger row `leads/TA-1.csv`); its many rows live here, outside the one-row-per-file ledgers.
- [ROOT-FIXES.md](ROOT-FIXES.md): the ranked root fixes from the owner's triage of 2026-11-25, each above the state leads it closes.
- [sharing-scorecard-2026-12-07.md](sharing-scorecard-2026-12-07.md): what the web and iPhone share, and what an Android client would inherit (7 Dec 2026).
- [sharing-scorecard-2026-12-12.md](sharing-scorecard-2026-12-12.md): the same counts redone on 12 Dec 2026, with the twelve moves' status.

## One file per lead

Each lead is its own file, `<ledger>/<id>.csv`: the header line, then that
lead's row. Several sessions edit the ledgers at once. In one shared CSV,
two PRs that each append a row conflicted on GitHub, and a conflicting PR
gets no CI run (PRs 1225 and 1250 each lost about 90 minutes). Now two
sessions collide only when they touch the same id, which is a real conflict.

- **Add a lead:** add one file named by its id, say `state-leads/C7.csv`,
  with that ledger's header line and your row.
- **Change a lead:** edit only its file.
- **Never** recreate a single `leads.csv` or `state-leads.csv`.
  `tools/untangle-ledger.test.ts` fails if one comes back, or if a file
  holds more than one row, a different header, or an id unlike its name.

Print a whole ledger as one table:

```bash
d=docs/untangle/state-leads; { head -1 "$(ls $d/*.csv | head -1)"; tail -q -n +2 $d/*.csv; }
```

## leads/

The audit is a private report by an outside contributor, taken at commit
`263053b` on 2026-11-06. Bug leads are
`B-1` to `B-9`. Fixes keep the audit's ids (`T-1`, `S-4`, `A1-1`, `W1-2`
and so on).

Status was set from the code and git history on 2026-11-10 (`main` at
`7c63ecf8`). Nobody tracked these ids while the refactor ran, so no status
was assumed from a PR title alone. Three rows say "Inferred, unverified":
the audit's detail for them was not to hand, so the match to code is a guess.

| Column | Meaning |
|---|---|
| `id`, `section` | Audit id and section |
| `title` | Short neutral summary, our words |
| `status` | See the vocabulary below |
| `evidence` | The file and line that shows the status |
| `pr` | PR numbers that did the work, `;`-separated |
| `durability_check` | The test or lint that fails if the copy or link comes back, or `none` |
| `needs_brad` | `yes` when the item touches clinical rules, the privacy scrubber, merge or sync, auth, CORS, workflows or deploy, or the audit named it as Brad's decision |

Status vocabulary:

- **done**: the end state exists on `main`. Evidence names the file or symbol.
- **partial**: some of it exists. Evidence says what is left.
- **in progress**: a PR or branch is doing it now. Evidence names it.
- **not started**: the old state is still in the code. Evidence cites it.
- **closed**: finished without code: the code it refers to is gone (superseded),
  the owner decided to leave it, or no change is needed. Evidence gives the reason.
- **cannot tell**: the audit gave too little to check. Evidence says what was looked at.

No other word: `tools/untangle-ledger.test.ts` refuses any status outside
the list, so a typo cannot count as done. Detail (which deploy, which PR)
goes in `evidence`, not `status`.

### Some rows are added later

This repo is public, and the audit is not. The ledger keeps our own columns
only, and a row may be added after its work ships. Brad holds the full list.

### When a fix lands

1. Set `status` and replace `evidence` with the file or symbol that now shows it.
2. Add the PR number to `pr`.
3. Name the check that stops the copy coming back in `durability_check`.
   A fix without one gets `none`, and that is worth a follow-up: at this
   repo's pace, an unchecked copy tends to return.

### Counts

Count from the files; no copy is kept here, since every fix PR would have to
edit it and two PRs would collide:

```bash
node tools/untangle-progress.mjs
```

It prints both ledgers by status and section, and percent done: done and
closed count 1, partial 0.5, the rest 0.

## state-leads/

Since 2026-11-08 the refactor has split `HealthTool`, `ResultsPanel` and
the upload flow into state hooks. The audit has no id for that work. Each
area was surveyed first for modes held in flags, refs and timers; the
leads are `D` (onboarding), `R` (record read), `P` (plan view), `U`
(upload), `H` (composition, the machines meeting in `HealthTool`), `M`
(phone mirrors: values and rules the iPhone keeps beside the engine's or the
web's; `M4`-`M16` are the iPhone survey's copied-logic leads L1-L13), `S`
(implicit state in the iPhone app, from the same survey on 2026-11-11) and `C`
(the server: chat prompt `C1`, chat purge `C2`-`C4`, crons and reminders from
`C5`; `C9` is web chat after an erase; `C14`-`C20` are the server rows of the
2026-11-12 survey), `A` (the web app and the shared sync layer, from that
survey), `T` (agent tooling: the CLI and stdio writes, review and wait
scripts, from the same survey) and `RB` (leads from the review of the
record-first iPhone build, US-77, December 2026).
This ledger has no `durability_check` column: a done row names its check in
`evidence`.

**Finish line (owner, 2026-11-25).** Surveys find leads faster than PRs close
them, so the programme has an end. It ends when (1) no known bug risks
privacy, data loss or a wrong health value, (2) every async flow with modes
is one named state, and (3) logic lives once in health-core. A new lead that
serves none of these is closed at birth, not filed.
After this README, a new session reads [ROOT-FIXES.md](ROOT-FIXES.md) and [docs/decisions-for-brad.md](../decisions-for-brad.md).

Status here comes from the survey sessions' notes and the merged PR list
on 2026-11-10. It was not rechecked line by line against the code. Rows may be
added later, as above.

Extra status words: **decided: change** (Brad or the owner chose a change;
it still needs its PR) and **awaits Brad**. A lead decided to leave is
**closed**, with the decision in `evidence`.

`kind` says what the lead is: a bug, a hidden link (two places that must
change together with nothing saying so), an implicit state, surplus code,
a behaviour for Brad to choose, or a note.

Still to survey: `BloodTestTimeline` as a whole. The composition in
`HealthTool` (section `composition`, 33 rows) and chat send (`web chat` rows;
`packages/health-core/src/chat-turn.ts`) are surveyed.
