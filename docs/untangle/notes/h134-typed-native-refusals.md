# H134: a typed reason from Swift in place of matched words

Design note, lead H134 (root fix R6: every storage failure carries a typed reason set where it is
raised). No code yet. Written 2026-12-02 against main 385b789a3 plus M8 (US-25 AC31).

## The flow today

The engine's cloud adapters run in JavaScript. Every network call and every token goes through Swift.

1. A call: health-core's `fetchOrFail` calls the shim's `fetch` (`ios/engine/shim.ts:203`), which
   calls `__native.http`. Swift (`EngineNatives.swift:80`) answers through one callback,
   `done(status, statusText, headers, body, error)`.
2. Swift answers `error` words in three cases, all through that same callback:
   - its allow-list refuses the call: "This app does not send that request." (`EngineNatives.swift:84-92`);
   - the token swap gets no token, for any reason: "Not signed in." (`EngineNatives.swift:106-108`);
   - URLSession fails: the error's `localizedDescription` (`EngineNatives.swift:135-139`).
3. The shim rejects every one of them as `new TypeError(words)` (`shim.ts:220`).
4. A token the engine asks for (`cloud-adapters.ts:55-69`) comes from `CloudSync.accessToken`
   (`CloudSync.swift:422-431`), which passes `OAuthClient.Failure` on as words plus `signIn`.
   `OAuthClient.post` words every URLSession failure "<cloud> did not answer." (`OAuthClient.swift:221`).
   The engine marks a token failure as an outage only if the words match ` did not answer\.` (`cloud-adapters.ts:64`).
5. `eraseFailure` (`cloud-adapters.ts:291`) sorts a failed save of an erase into transient, definite
   or unknown. `noAnswer` (`:304-313`) calls any shim `TypeError` an outage unless its words are in
   `NATIVE_REFUSALS` (`:77`).
6. On Disconnect, `CloudSync.disconnectOutcome` (`CloudSync.swift:243`) asks `cloudEraseHeld`
   (`cloud.ts:394`). Only "transient" holds; the person then sees `EraseText.unsent` and nothing
   closes. The hold ends after 24 hours from the first failed send (`holdsStill`, `cloud.ts:415`).

So the engine tells Swift's refusals from real outages by their English words.

## Real causes and what the person sees today

Each row: an erase made on the phone, not yet sent, then Disconnect.

| Cause | What Swift sends | Read as | Person sees |
|---|---|---|---|
| Airplane mode, no signal | URLError notConnectedToInternet | transient | erase sentence; Disconnect held (right) |
| Cellular data off for the app | URLError dataNotAllowed | transient | held until data or Wi-Fi returns, at most 24 h |
| Captive Wi-Fi, not signed in | TLS failure (secureConnectionFailed, serverCertificateUntrusted) | transient | held while on that Wi-Fi, at most 24 h |
| Captive Wi-Fi answering a redirect | a 3xx status (redirects are refused) | definite | Disconnect goes ahead; cloud copy unerased |
| Phone clock far wrong | certificate date errors | transient | held until the clock is fixed, at most 24 h |
| Token endpoint silent | `did not answer.` words (5 s since M8) | transient | held (right) |
| Token expires between the engine's token ask and the call, offline | "Not signed in." | unknown | Disconnect goes ahead; cloud copy unerased |
| Allow-list refusal (an engine asks for a call this build will not send) | "This app does not send that request." | unknown | Disconnect goes ahead (right: it never mends) |
| A bug in the shim's own code throws a TypeError | the TypeError | transient | held, at most 24 h |

Two faults stand out. A Swift string reworded in a later build flips a refusal into an outage, with
no test failing on the Swift side. And the offline token swap reads as a refusal, so the one case
the hold exists for (the network is down) can let Disconnect go.

## Proposed: one typed reason, set where Swift raises it

Swift passes a short code beside the words. The engine reads the code; the words stay for display.

```ts
type NativeFailure =
  | { kind: 'refused' }                       // allow-list or quarantine: never sent
  | { kind: 'no-token'; cause: TokenCause }   // the token swap gave no token: never sent
  | { kind: 'network'; code: number };        // URLSession failed: URLError code
type TokenCause = 'sign-in' | 'no-answer' | 'other'; // other: Keychain, a status not 400/401
```

- `http`'s `done` gains a sixth argument, the `NativeFailure` as JSON (null on an answer).
- `accessToken`'s `done` gains a fourth, the `TokenCause`. `OAuthClient.Failure.unreachable`
  splits into `noAnswer(String)` (URLSession threw) and `unreachable(String)` (a bad status);
  `TokenAnswer.failed` carries the cause. The words shown do not change.
- The shim rejects a native failure as `NativeError extends TypeError` holding `native`. It stays a
  TypeError, so `fetchOrFail` and every message the person reads are unchanged.
- `noAnswer` reads only `NativeError.native` and AbortError/TimeoutError. A plain TypeError (shim
  bug) becomes unknown. When `native` is undefined (an engine on builds 11-13, whose Swift sends no
  code), it falls back to today's words, unchanged.

Classification, one pure function `nativeOutcome(f: NativeFailure): 'transient' | 'unknown'`,
with a table test:

| Input | Outcome |
|---|---|
| refused | unknown |
| no-token, sign-in | unknown (no hold, as today) |
| no-token, no-answer | transient (today: unknown) |
| no-token, other | unknown |
| network: notConnectedToInternet, networkConnectionLost, timedOut, cannotConnectToHost, cannotFindHost, dnsLookupFailed | transient |
| network: dataNotAllowed, internationalRoamingOff | transient (Q2) |
| network: TLS and certificate codes | Q1 |
| network: any other code | unknown |

This is a classification, not a mode: no state changes. The held erase stays one value in
`cloud.ts` (`Open.held`), changed as today.

## What changes for Disconnect and erase

- Disconnect: `CloudSync.disconnectOutcome` is unchanged; it still reads "transient". What changes
  is which failures answer it: an offline token swap now holds, a shim bug no longer does.
- Erase: `eraseFailure` changes only inside `noAnswer` and the token mark. The erase itself, its
  save, `cloudEraseHeld`, the 24-hour bound and `EraseText.unsent` are untouched.
- Untouched and not needed: `DataEraser*`, `HealthSyncMemory.swift`, `cloud.ts` (busy in another PR),
  every user-facing string.
- Touched by the build: `EngineNatives.swift`, `OAuthClient.swift`, `CloudSync.swift` (the token
  mapping, 3 lines), `shim.ts`, `cloud-adapters.ts`, US-25 AC16i's text. Possibly
  `bridge-contract.json` (Q3).

## Tests that would prove it

- `shim.test.ts`: a native failure rejects as a TypeError carrying its `native` reason; an answer has none.
- `cloud-erase-held.test.ts`: the table above, one row per input, through `eraseFailure`; a reworded
  refusal with a `refused` code stays unknown; a legacy failure with no code keeps today's answers
  (the existing (i), (ii), (iii) cases, unchanged); the offline token swap holds.
- Swift `ShimTests.swift` / `EngineFenceTests.swift`: each of Swift's three paths sends its code
  (the allow-list, a `.failed` token, a `StubHTTP` failure with a given URLError code).
- Swift `SignInTests.swift`: a hung or offline token POST throws `noAnswer`; a 302 or 500 throws `unreachable`.
- The bridge test that pins the id (`cloud-erase-held.test.ts:249`), whichever way Q3 goes.

## Open questions for the orchestrator

**Q1. Do TLS and certificate failures hold Disconnect?** A wrong clock or a captive Wi-Fi gives
these. (a) Transient, as today: the person cannot disconnect while the cause lasts, at most 24
hours, and sees the erase sentence, which stays true. (b) Unknown, as the ledger proposed:
Disconnect goes ahead and the cloud copy stays unerased, with no notice yet (part 2's words).
Recommend (a). The erase is what the person asked for; a held Disconnect is an annoyance with a
24-hour cap, an unerased cloud copy is a broken promise. The ledger worried about a trap, but the
cap already bounds it.

**Q2. Cellular data off for this app?** (a) Transient: it mends when data or Wi-Fi returns.
(b) Unknown. Recommend (a), for the same reason.

**Q3. Does the extra callback argument change the bridge id?** `bridge-contract.json` describes
`http` and `accessToken`. (a) Leave the file as is; the extra argument is optional both ways (an
old engine ignores it, a new engine on old Swift falls back to words), as the optional door
`cloudEraseHeld` kept the id. Document it in ios/architecture.md. (b) Amend the contract; the id
changes and engines released for the old id stop reaching new builds. Recommend (a).

**Q4. The captive Wi-Fi redirect (3xx, definite today).** (a) Leave it: most captive portals break
TLS on HTTPS rather than redirect, so this is rare (realism bar). (b) Read a 3xx on an engine call
as transient. Recommend (a).

**Q5. One PR or two?** (a) One PR: Swift codes, shim error and engine reader together. (b) Swift
and shim first (codes sent, nothing reads them), then the reader. Recommend (a): (b)'s first half
changes no behaviour and cannot be tested from the caller's side. It is a live write path, so it
takes the adversary and Neon review whatever its size.
