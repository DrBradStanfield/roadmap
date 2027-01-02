# Merge, erase and sync

From the repository root run `LEAN_BIN=<path to Lean 4.37.1> node tools/prove.mjs`.
Both the proof check and the TypeScript comparisons need `LEAN_BIN`.
The runner appends each file in `statements/` to a temporary copy of its proof.
Lean checks the full statements and reports the axioms each theorem uses.
A definition used in a statement can still be weakened. Its text is not pinned.
`answer` only translates for the comparison. A rule belongs in the model.
The refused words stop accidents and the known tricks. They do not stop an author
set on faking a proof, so read a proof's diff as you would read code.
The command fails if no comparison passes or any comparison is skipped.

## Merge

Compare measurement and lab rows by id, the erase list, coverage, erase instant,
epoch and Lamport clock. Array order, other record fields, wall-clock
metadata and the distinction between a missing list and an empty list
claiming no coverage are outside this projection.

* Use one sorted catalogue of all ids for every merge. Equal ids identify
  identical content except status, including the correction link. Use
  unique base ids within each input and no quarantine suffixes or NULs.
  These are assumptions. `unionRows` can also handle conflicts by renaming.
* The model excludes lab rows recognised by `isFoldRow` (including `#core`)
  and seed ids with `#si` or `#mv-` suffixes.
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

## Random histories

The 20,000 random histories exercise manual edits, corrections and erases.
They also put one ordinary or crisis-range imported blood pressure pair
opposite typed values on the same day. Neither imported half is corrected.
They check the projection against TypeScript, not a formal translation.

## Erase steps

`erase-model.test.ts` compares every state, hidden flag, first-load save
gate and ordered effect in 20,000 seeded histories.
The model is `erase-machine.ts`, what the screen shows and when an erase counts.
It is not `buildErasedFile`, which empties the file and writes its erase list.

The proofs cover epoch order and ties, hiding through retries and Delete,
the first load, refusal recovery, failed Delete and counting each remote
identity at most once on commit. Identities pair an integer epoch with an
opaque stamp. Supply the epoch from `epochOf` and preserve identity equality.
The model starts at dispatch. It leaves out parsing, store and network I/O,
the caller's stale-read checks, React timing and actual write acceptance.

## Sync

`sync-model.test.ts` compares the save result, ordered writes and final store
with SyncManager on 5,000 seeded scripts and a table of edge cases.

US-10 AC4, AC4c, AC6a and AC16 cover fresh reads and merges, the five
attempts, verification and uncertain writes. Revisions are opaque numbers
with zero for absence. Each turn can replace the file before the read,
at the revision check, before upload and before verification. The proof
uses the adapter's actual uploaded body and typed outcomes. It concerns
the instant of upload and the verification read, with no later durability
claim. For an unchanged upload, `change` uses `Merge.lean`'s retention
rule for an admitted row whose root neither copy lists.

A conflict answer for a moved revision is an assumption about the adapter.
Merge's retention rule is taken as a premise, with no link to `Merge.lean`.

The comparison edits a fixed local copy with append-only ids and two
ordered fields. The proofs parameterize merge and the document checks.
They take files after migration and compare canonical bodies. Parsing,
in-place edits during save, observers, warning text and provider I/O are
outside the model.
