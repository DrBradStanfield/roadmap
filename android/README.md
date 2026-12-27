# android/

There is no Android app yet. This folder holds only what a later Android client will need from
the engine's bridge, generated so it never drifts from the iPhone's.

## What is generated

`bridge/generated/` is written by `npx tsx ios/scripts/gen-contract.ts` from
`ios/engine/contract.ts`, through the neutral `ios/engine/contract.schema.json` that the Swift
generator reads too (`ios/engine/contract-kotlin.ts` beside `contract-swift.ts`). Never edit it by
hand: `ios/engine/contract-kotlin.test.ts` fails in CI when it differs from what the contract
generates.

- `EngineContract.kt`: the bridge id, the contract hash, the doors the engine must have, the
  natives the host supplies, the events and values the engine publishes, and a
  kotlinx.serialization type for each edit, failure and conversion.
- `EngineScreen.kt`, `EngineDocuments.kt`, `EngineAnswers.kt`, `EngineMoveTest.kt`,
  `EngineAppleHealthDays.kt`, `EngineLibraryReading.kt`, `EngineOptionalAnswers.kt`,
  `EngineSupplements.kt`, `EngineInbox.kt` and `EngineUpload.kt` hold the remaining answer types.
- `EngineDoors.kt`: every door by name, with its kind (sync, promise, settle), whether it is
  optional, whether it answers the failure envelope, its arguments and its typed answer.

Decode answers with `Json { ignoreUnknownKeys = true }`. An optional field is nullable with a null
default, so an older engine that leaves it out still decodes; an open list of reasons is a string
value class, so a reason a later engine adds still decodes.

No Kotlin compiler runs in this repo. The output keeps to plain kotlinx.serialization, and the test
checks its structure (balanced brackets, no Swift left in it, every type declared), not a compile.
The contract types 39 of 52 door answers (25 of 32 required and 14 of 20 optional).
The client reads the other 13 as JSON text.

## How an Android client shares a rule

`ios/architecture.md` ("Sharing a state machine with the native clients", 2026-12-02) sets three
forms, and an Android client follows the same three:

1. **Stepped through an optional door.** A flow that waits on the engine anyway (the upload) keeps
   its state in health-core and steps it through an optional `*Json` door, off the main thread.
2. **Native port held to a generated table.** A union that claims a tap keeps a hand port in Kotlin,
   replayed against the committed `packages/health-core/src/__fixtures__/<flow>-cases.json` that
   the health-core `transition` generates.
3. **Native constants pinned by fixture.** Limits and words both clients hold are read from one
   committed fixture, never typed twice.

What Android still needs beyond this folder: a JavaScript host for the engine (there is no
JavaScriptCore), the natives over it, and a reader for each untyped door answer.
