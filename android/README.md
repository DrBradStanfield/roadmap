# android/

The start of the Android app: a thin Kotlin host that runs the iPhone's own `health-engine.js` in QuickJS, and My
health, read only, over the iPhone's made-up `--demo-sample` record. It saves nothing and sends nothing.

## Run it

```bash
node ios/scripts/build-engine.mjs                                      # the engine both phones run
android/scripts/emu-run.sh -- android/gradlew -p android installDebug  # boots the shared emulator if it is off
android/scripts/shot.sh /tmp/android.png
HR_SHOT_NIGHT=yes android/scripts/shot.sh /tmp/scrolled.png "input swipe 540 1900 540 900 600"
```

It needs Java 21 in `JAVA_HOME`, the Android SDK's path in `android/local.properties` (`sdk.dir=...`), and `npm install`.
The tests are `connectedDebugAndroidTest`, through `emu-run.sh`, and `testDebugUnitTest`. `EngineParityTest` holds every
door to the answer Node gives for the same bundle (`android/scripts/engine-answers.ts`).

## How it runs

`EngineHost` owns one thread and one QuickJS context. `engine-host.js` loads first: it keeps JavaScript's callbacks under
an id, because the library cannot pass a function to Kotlin, and turns bytes into the arrays it can pass. `EngineNatives`
answers the bridge's natives, `EngineHttp` is the iPhone's list of allowed requests, and `EngineClient` types the doors.
With no `HttpSender` given, as in the app today, every request is refused.

## The screens

`health/` holds what is on screen and `ui/` draws it. `RecordReader` asks the engine off the main thread. The engine
sends My health's layout (`health-layout.ts`): its topics, cards, lines and their words. `HealthLines` finds what each
line names and decides nothing about place. With no layout it can read, the app says it cannot show the record.
`HealthState.on(event)` is the only place the screen changes. Controls that write are drawn grey and off. The debug build takes its record from `ios/HealthRoadmap/App/DemoSample.swift`; a release build has none yet
and says so.

Kotlin holds one rule, one check and four words of health-core's: the trend's range, which addresses are links, and
`SharedWords`. `SharedRulesTest` holds each to health-core. `strings.xml` holds the app's own words: its name, the
title My health, Loading, and the sentence for when nothing can be shown. Chart colours are read from the packed
`shared-constants.json`. The symbols in `res/drawable` are Google's Material Symbols (Apache 2.0); the artery is our own.

`HealthSpeedTest` logs its times under `HealthSpeed`.

## What is generated

`bridge/generated/` is written by `npx tsx ios/scripts/gen-contract.ts` from
`ios/engine/contract.ts`, through the neutral `ios/engine/contract.schema.json` that the Swift
generator reads too (`ios/engine/contract-kotlin.ts` beside `contract-swift.ts`). Never edit it by
hand: `ios/engine/contract-kotlin.test.ts` fails in CI when it differs from what the contract
generates.

- `EngineContract.kt`: the bridge id, the contract hash, the doors the engine must have, the
  natives the host supplies, the events and values the engine publishes, and a
  kotlinx.serialization type for each edit, failure and conversion.
- `EngineScreen.kt`, `EngineAnswers.kt` and `EngineOptionalAnswers.kt` hold the remaining answer types.
- `EngineDoors.kt`: every door by name, with its kind (sync, promise, settle), whether it is
  optional, whether it answers the failure envelope, its arguments and its typed answer.

Decode answers with `Json { ignoreUnknownKeys = true }`. An optional field is nullable with a null
default, so an older engine that leaves it out still decodes; an open list of reasons is a string
value class, so a reason a later engine adds still decodes.

CI does not compile this Kotlin; its test checks structure only.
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

What Android still needs: a store that saves through `record/RecordFile`, which nothing calls yet, a reader for each untyped door answer, the guides' drawings, and every
screen that writes.
