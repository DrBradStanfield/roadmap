---
name: untangle
description: This repo's method for untangling code so a change lands in one place and agents break less without noticing. Use when splitting a busy file, surveying an area for hidden links or special cases, turning flags, refs and timers that encode a mode into one named state, or planning an untangle PR. Small Lane A PRs, bugs first, Brad's yes on clinical and workflow items. Adapted from caldoai's untangle-codebase skill (MIT).
---

# Untangle

Adapted from the untangle-codebase skill in github.com/caldoai/skills (MIT, copyright 2026 Maze).
We kept its one question and its three kinds of error. We replaced its one-pass,
whole-codebase refactor with Brad's terms: small PRs, one area at a time.

## The one question

Should these pieces change together? Every tangle answers it wrongly in one of
three ways.

- **Hidden links.** Pieces must change together, and nothing shows it: copied
  logic or values, a module that reads state another module sets, a feature
  scattered across folders, a call order callers must just know.
- **Needless links.** Pieces are tied, yet change for different reasons:
  callers that reach into internals, stable code importing volatile code, a
  general function with a parameter only one caller understands, a shallow
  module whose interface moves with its insides.
- **Surplus.** Pieces with no reason of their own to change: pass-through
  wrappers, config for things that never vary, dead code.

**Special cases** are the best clue. An `if` for one value, a parameter for one
caller, a swallowed error, a retry or sleep, a skipped test: each is a
requirement the design never planned for. Read them to learn what the system
needs, then fix the design so most of them go.

## Brad's terms (these override the source skill)

- Small Lane A PRs, one per fix. Each cites a US-xx AC and lands a test that
  failed first (CLAUDE.md, Development Pathway).
- Order: bugs first, then scripted moves of the busy files, then quiet sections.
- Comments follow the root CLAUDE.md rule (Brad 2026-12-23): keep the why, traps and units; cut history and
  retelling. A comment-only PR proves the code is unchanged,
  and one reader checks the deleted lines (docs/review-format.md).
- A test is removed only from a list Brad approved.
- Brad's yes first on clinical items and on workflow changes.
- Announce a section lock in the agent channel (docs/agent-channel.md) before
  work starts there. No repo-wide freeze.
- A PR may be batched (reviewed together, released together) only if BOTH
  hold: (1) it touches no guarded path: packages/health-core, ios/engine,
  ios/scripts, the clinical files (health_roadmap_algorithm.md, evidence*.ts,
  roadmap_text.html), merge and record-edit code, auth and server routes
  (app/), .github/workflows, tools/merge-gated.sh; (2) it provably changes
  nothing a person sees: docs or tests only, or a pure move or type-only
  change whose built output is byte-identical before and after (the PR body
  shows the check). Anything else passes its own gate, however small.
  Batching never skips a PR's own CI and review (docs/git-workflow.md).
  (Brad 2026-11-23)

## Per area: the steps

1. **Survey (read-only).** Change nothing. List the implicit states (below),
   the special cases, and every hidden or needless link, each with file:line.
2. **Redesign (required).** Before any per-lead PR, ask: what one fix sits
   behind several of these leads? It often looks nothing like them. Design as
   if today's requirements were known from the start. Check each fix: what
   changes together ends up together, nothing else is tied, and everything
   depends on what changes less.
3. **Bugs first.** Each bug lead is its own Lane A PR: AC, failing test, fix.
4. **Pin before a move.** Before moving code, add tests that pin what the
   caller sees today. They must fail if the moved code is broken or dropped.
   A converted check must also pin where the value must not apply. When a
   test moves to a better route (CSS read through the cascade, say), it is
   easy to keep the positive case and drop the negative. Reviewers caught
   this twice (PRs 1170, 1179). Assert at a width, state or element where the
   value must be absent too.
5. **Move.** One move per PR, with its pins kept and green.
   Before you move a literal, find who reads the source as text. A build
   step, a guard test or a script may match a string where it is spelled,
   not where it is used, so naming it once can silently unhook that reader.
   In PR 1201 the dev build rewrote the server URL in source; the new
   constant no longer matched, so localhost would have called production.
   CI caught it, two reviews did not. Grep `tools/`, `scripts/`, the vite
   configs and the tests for the literal first.

## Implicit state machines

A flow with modes (saving, reading, sending, reviewing) often holds its mode in
scattered pieces: an `isX` boolean, a ref, a timer. They drift apart, and the
drift is the bug. Make them one discriminated union that carries its own data:

```ts
type Glow = { phase: 'still' } | { phase: 'glowing'; ids: Set<string> } | { phase: 'fading'; ids: Set<string> };
```

- Change it only through a pure `transition(state, event)`.
- Test it with a table: each state x event row names the state that follows.
- A transition table that needs events in a set order has a hidden link. If
  A reaches C only when event x comes before y, the order is an unwritten
  rule. Carry the fact on one event (`saved{attempt}`, not `saveWritten`
  then `saved`), so any order is safe (PR 1181).
- **Warranted** where async work races: upload, chat send, saves, erase.
- **Not warranted** for plain view state: a tab, a toggle.
- **Synchronous claim refs stay.** A ref set in the same turn as a click,
  so a second press sees the claim before React re-renders, is not a mode.
- Convert one machine per PR, with its pins kept.

Examples in this repo:

- `widget-src/src/hooks/useHighlights.ts`: the `Glow` union (settling, still,
  held, glowing, fading), data and baseline inside each phase, changed only by its
  exported `transition`; the hook sends events and runs the timers the phase asks
  for. `useHighlights.test.tsx` has the table (US-07 AC3).
- `widget-src/src/lib/remote-replay.ts`: one named state
  (`loading | loading-held | idle | held`), changed only by its exported pure
  `transition`, which returns the read to run; each method sends one event.
  `remote-replay.test.ts` has the table (US-34 AC4).
- `widget-src/src/hooks/useErase.ts`: runs on the erase machine
  (`widget-src/src/lib/erase-machine.ts`): one `EraseState` union
  (`idle | erasing`, carrying the read, the erase shown and heard), a pure
  `transition` with a table test, and effects run through doors.

A new machine follows the same shape; keep it small.

### Composition

Hooks talk to each other: one hook's event drives another's transition. Survey
that protocol too. Write it as a table of events x machines (who sends, who
reacts, in what order) and test the pairs that can race.

## Completeness by type

Some rules must hold at every call or raise site: every store write carries
its erase; every storage failure names its outcome. Review cannot prove
"every". The compiler can. Make the argument or field required in the type
and delete the default, so a site that forgets it does not compile.

Do it in three PRs, so each one is reviewable:

1. Tests pass the value explicitly while it is still optional (tests only).
2. Make it required.
3. Remove the fallback.

Evidence: the erase-by-type series (PRs 2070, 2081, 2096, 2104, 2105, 2106).
In the storage-outcome series (PRs 2063, 2085, 2086, 2108), each review found
one more raise site, until the plan became "make it required".

## When a rewrite keeps failing review

If two reviews in a row each find one more case the replacement misses, stop.
The old code and the new are different kinds of thing. Keep the old detector
and combine: a union that refuses what either one finds is correct by
construction. Gate it with a generated test whose oracle is the old code on
main: a frozen corpus of what main refused, plus a property. Evidence: the
feedback check (PR 2071 closed after two refutations; PR 2090 merged).

A pure move or "no visible change" proved by snapshots needs snapshots
written on today's main, in their own commit, first. A proof made against an
older base is void once main moves (PR 2088 closed, PR 2092 merged).

## Properties before the screen

Brad 2026-11-21. A screen that saves health data is built in two PRs, in order:

1. The engine rule and its generated (property) test land first, in their own PR.
2. The screen PR then only draws what the engine exposes. It adds no rule of its own.

Each property has an oracle that does not read the value under test. Show each
property failing against a named mutation: the PR body says what you broke and
how the property failed.

Why: the web upload grid failed ten reviews because the UI was built first.

## Split by what changes together

Split a file by what changes together, never by line count alone. A feature's
files belong together by domain. A folder move is one pure-move PR per domain,
with Brad's yes first; this skill prescribes no layout.

Empty slots: a slot that may be empty returns `null`, never an element that
renders nothing. An element is truthy even when its component renders null, so
a parent that draws a section for any truthy slot draws an empty one
(docs/gotchas.md, 2026-11-09).

## When an area is done

- Few special cases left. The count is the best gauge of progress.
- A typical change lands in one place.
- Imports point from volatile to stable code, never the reverse.
- Git co-change agrees: files that change together in `git log` sit together.
- Behaviour is unchanged apart from the bugs fixed, checked by the pins.

Line counts are a vital sign, not the goal (CLAUDE.md, Code entropy).

`node tools/untangle-measures.mjs <files or folders>` counts what a regex
can: size, mode flags (refs, boolean state, timers), special cases,
co-change and fan-in/out. It cannot see a mode kept as a string, and the
rest (a typical change lands in one place, import direction, unchanged
behaviour) are still judged by reading and by the tests. Run it on the area before the
first PR and after the last, with the same `--since` both times, or the date
the area's work started. Add `--json` to compare runs. Put both sets of
numbers in the PR body. They are trend numbers from regexes, not verdicts.

## Decision log

The log lives in `docs/untangle/`, the ledger every untangle PR updates, one file per lead
(its README says how). Write each fix above the
problems it solves, so a reader sees why it exists. The shape (names made up):

```md
- One send state carries the message it sends, so the flag and the timer go.
  - `Composer.tsx:40` sets `isSending` and a ref; they disagree after a retry.
  - `Thread.tsx:88` waits 200 ms for the flag to clear.
```

The repo is public. No unfixed security lead goes in the log; report it to the
orchestrator instead.

## Tips

- Survey with a skeleton: function signatures only, so an area fits in context.
- Script an import graph and rerun it after each move.
- `git log --name-only` shows how often files change and what changes with them.
- Check the lead's code still exists before triage ranks it.

## Licence of the adapted source

The untangle-codebase skill (github.com/caldoai/skills) is used under this licence:

```text
MIT License

Copyright (c) 2026 Maze

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
