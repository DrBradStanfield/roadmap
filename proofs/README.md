# Measurement merge

From the repository root with Lean 4.37.1 on PATH, run `lean proofs/Merge.lean`.
Only Lean's bundled library is used. The same file runs as a JSON-lines
filter with `lean --run proofs/Merge.lean`. The Vitest adapter accepts
`LEAN_BIN` pointing to the binary.

## What equality covers

Compare measurement maps by id, erased roots, coverage, erase instant,
epoch and Lamport clock. Array order, other record fields, wall-clock
metadata and the distinction between a missing list and an empty list
claiming no coverage are outside this projection.

* Use one sorted catalogue of all ids for every merge. Equal ids identify
  identical content except status, including the correction link. Use
  unique base ids within each input and no quarantine suffixes or NULs.
  These are assumptions. `unionRows` can also handle conflicts by renaming.
* Intern roots from `rootIdOf`, slots from metric and `dayOf`, and import
  keys from `crisisHalves`. Supply the source classification and threshold
  comparisons from `isImported` and `isBpCrisis`. Use explicit statuses and
  valid instants encoded above zero, with creation strings ordered like
  their instants (canonical UTC). Merge does not validate these inputs.
* Use natural counters and list starts from 1 through epoch + 1 as checked
  by migration. `buildErasedFile` lists seen roots. `mergeFiles` admits the
  lower copy's measurements when coverage reaches back to the next epoch
  after that copy, or individually at or after a known erase instant.
  `retained` and `marked` concern admitted rows.
* For the direct higher-epoch return, require one active row at most per
  slot in the surviving higher copy (`normalized`). `mergeSlotted` enforces
  this on the union path. `appendMeasurement` checks occupancy and
  `correctValue` retires the old row. For `self` also require no row named
  by its own erase list. These are caller conditions on arbitrary inputs.

## Three copies

`grouping` is an equivalence. Before the final slot elections both pools
must contain the same ids. An active candidate on just one side must be
beaten there. A candidate active on both sides must be beaten on both or
neither. These conditions alone characterize row equality (`election`).
For clock equality the outer clocks must match, the middle clock must be
at least both outer clocks, or some clock must be at least 999999999999, one below the
ceiling. Erase metadata needs no extra condition.

The shared random histories exercise manual edits, corrections and erases.
They check the projection against TypeScript, not a formal translation.
