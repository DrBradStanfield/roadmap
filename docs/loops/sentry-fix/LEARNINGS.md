# sentry-fix — learnings index

(Constitution rules: ≤200 lines/25KB, dedup by tag+subsystem, depth to `notes/`.)

## Triage priors (seeded from the repo's known noise, 2026-08-10)

- `[noise][server]` Dev-mode react-router frames in server stacks are EXPECTED
  residue, not a bug signal — react-router-serve runs the dev build in prod
  (docs/gotchas.md, react-router exports entry). Don't chase.
- `[noise][widget]` Foreign-origin errors: drstanfield.com runs Horizon —
  errors with frames only in theme assets are not ours; same for injected
  scripts (in-app-browser/TV-browser overlays) in either shape:
  native-frames-only unhandled rejections, or onerror with a single
  `<anonymous>` frame (our bundles always load from real CDN URLs). When the
  minified symbol/pattern greps to nothing in our bundles — ledger-on-sight
  (08-25 Ba`prod; 09-03 Ka`prod; 10-29 La`, 11-12 Ma`prod (source grep), GSA; 09-04 n.data.split, Tizen TV; 09-10
  `window.webkit.messageHandlers` in `unload`, GSA's WKWebView; 09-20 zaloJSV2).
  An AbortError's stack names who ABORTED, not who leaked: re-run the
  watch-loop Chromium repro before ledgering one not-ours (11-11, 7K).
- `[prior][widget]` iOS WebKit-only layout/interaction bugs are a known class
  (docs/gotchas.md: content-box flex default, 280px input min-content, sticky
  in max-content parents). If a fix touches layout, the escape analysis should
  ask "would tools/webkit-verify have caught this?"
- `[prior][process]` Blanket rewrites regressed (08-07): fix ONE issue, measure.

## Run learnings

- `[class][widget]` 2026-08-12 — A 5xx whose body isn't our handler's JSON is
  the proxy/edge answering (machine restart / cold start), not an application
  answer; client code must not treat it as final. Fixed for chat via one-shot
  retry (US-15 AC3, PR #11); same class likely reachable on the other
  `PROXY_PATH` endpoints — extend only on Sentry evidence. Residuals, not
  defects: a retry can duplicate the user row or cost one extra LLM spend.
- `[expected][sentry]` 2026-08-12 — "Chat transient upstream 5xx, retrying once"
  (info) is PR #11's retry trend: `wontfix` on sight, read, never fix. Same for
  self-probes (`level=info`, non-production `environment`; ids: [2026-09-07-bundle-filter-probe.md](2026-09-07-bundle-filter-probe.md)).
- `[process][review]` 2026-08-12 — Verify a safety claim at the CALL SITE that enforces
  it, not the helper (round-1 REJECT: sound dedup helper, gated by `if (conversationId)`).
- `[gotcha][sentry-api]` 2026-08-12 — Issues-list `count` is LIFETIME and
  `statsPeriod` shapes only `stats` (''/24h/14d): rank by summing buckets,
  test newness by `lastSeen` vs the ledger. Corrected 11-03: `/issues/<id>/events/`
  pages (`full=true`: 10 a page; 11-27): follow Link rel=next to the end, not just `latest`.
- `[noise][server]` 2026-08-12, again 12-18 (Supabase 525) — youtube-bot `logTickError` (handled=yes,
  tag `feature=youtube-bot`) relays upstream Google failures as the exception
  value: OAuth 500s, Cloudflare HTML pages, and (confirmed again 2026-09-08) a
  Data API 503 from `listReplies` in the follow-up pass. Catch topology: the
  per-thread loops catch and `continue`, a `claimComment` throw returns
  pre-post (12-18); token refresh and the top-level list abort the tick; a `processFollowUps` throw drops the rest of that pass.
  Every direction is no-post and the next tick re-scans, so a single event is
  transient upstream → `wontfix` on sight. Grouping: HTML-page bodies once
  split one cause into two issues; the API paths now truncate to 200-300
  chars. Worth a look only on several events in one day, if the caught value
  feeds a cap or lock decision (PGRST303 entry), or if it is the sticky
  `resolveHandle` null (one failure disables @handle addressing until restart).
- `[class][widget]` 2026-08-14 — Any DESIGNED "log it and carry on" failure
  path is a silent-data-at-risk candidate: cloud persist failures were
  memory-only by design, so no test could flag the loss (US-09 had no AC).
  Fixed for the roadmap file via marker-gated on-device mirror (PR #19);
  chat-history shares the machinery unmirrored (declared best-effort — flip
  needs a product call). The PR #11 transient-upstream class confirmed again
  in cross-origin form: an edge 5xx without CORS headers surfaces as an
  immediate fetch REJECTION, not a status code.
- `[defect][widget]` 2026-08-14 — `standalone/connect.ts` migrateLocalInto /
  copyDownToDevice were type-broken and silently no-oped (US-09 AC3 dead in
  source, no Sentry signal — silence was the symptom). Fixed same day on
  Brad's authorization (`connect-migrate.test.ts`); both tsconfigs burned down
  36→0 and gated in ci.yml, which surfaced a second latent crash (Object.hasOwn
  on iOS WebKit <15.4 → hasOwnProperty.call, floors kept at ES2020). app/ is
  gated too now (`typecheck:server` in `typecheck:all`, run by ci.yml).
- `[noise][server]` 2026-08-23, sharpened 12-01 — Probe errors: OAuth `exitIframe=javascript:`
  → "Refusing to redirect"; misses → "No route matches URL" (7X since 12-03, 72 before; chunk renames re-home it: read each new event),
  POST / → 76, OPTIONS → 7F. Sentry keeps only host/UA/content-type/length/accept
  (instrument-scrub KEPT_HEADERS): no Origin, no ACRM, no body. Wontfix ONLY if unsigned AND
  a named tool UA (curl, Go-http-client, fasthttp, l9scan) or a secret/config/GraphQL guess
  path; never a `/.well-known/*` miss on mcp (7V: a 405 POST to the served doc, MCP Accept). Ours: proxy path + browser UA (73: a real Chrome admin
  action read as a probe), or POST / or OPTIONS from one non-scanner UA repeating over days.
- `[gap][sentry]` 2026-09-07 — Widget no-op days before 09-08 are lower bounds (PR #73); a `release` tag = side bundle, none = health-plan-v2; adapters put document titles in thrown messages: READ before quoting.
- `[gotcha][chat]` 2026-11-06 — A chat fallback's raw `err.message` is in `chat_messages.error_detail` (+ `is_fallback`, `failure_mode`): read it before calling a Sentry `errorKind` indeterminate. Fast path: a rule-bearing `lastSeen` that moved is never a no-op (11-02 and 11-05 both missed 72's events). Every-run Supabase rules (test each, list each in the report): 7791728518 router (chat_match_events, a full 7-day window), 7768377301 openFailed (upload_outcome) and no_files (upload_extract_failed: no_files is not an upload_outcome key) (dropped 11-06..11-16 and 11-22). Sentry event lists truncate silently: follow the Link `results="true"` cursor to the end before counting (11-13 and 11-17 both under-counted 72); even then `issues/<id>/events/` can hold fewer events than `count` (12-19: 70 of 90 new, the off-mcp ones missing): list every event with Discover, `organizations/dr-brad-inc/events/?query=issue.id:<id>&dataset=errors&field=id&field=url&statsPeriod=2d`, then fetch each by id.
- `[base-rate][server]` 2026-10-14, met 10-16 — Router (Sonnet 5.5): 5 s a try, one
  retry on timeout; a double timeout reads `latencyMs` ~11 000, text in `router_error`
  (Supabase only; Sentry sees /api/chat alone). 104 turns 09-29..10-16: good p95 3.5 s;
  3 first-try timeouts 10-14..10-16, PROBABLY upstream (ruling: RULES.md).
  6Z also pools PARSE failures (prose, no JSON, cut at the 200 cap: 10-24, 11-19, 12-05, 12-06; both models); token stats: drop `router_error` rows first (12-07: outage 0s faked a Haiku trend).
- `[class][widget]` 2026-09-17, root-fixed 2026-09-20 — Anything `main()`
  awaits before `createRoot` is a blank-widget path: an unhandled rejection
  there leaves the mount empty and the user reloads (1-4 loads per session in
  6G/6K). The Drive case: Google's granular consent lets the Drive box stay
  unticked, the grant carries openid+email only, tokens exist and refresh, so
  `isConnected()` passes and every lookup answers 403 (three browsers, 09-10,
  09-15, 09-20, each a fresh consent). Net: `startOnBackend` (US-09 AC13,
  PR #106). Root: Google NAMES the granted scopes — `scope=` on the redirect
  URL beside `code`/`state`, and `scope` in the popup token response — so the
  grant is refused before any token is kept (US-09 AC15). Rule: before adding
  a probe request to learn a fact, check whether the provider already handed
  it over (URL params, token-response fields); the /simplify altitude pass
  found this after a first draft probed Drive and special-cased 401/403. Still
  true for any OTHER 403: `liftLocalInto` swallows it and
  `cloud_connect_success` fires (a refused grant counts as a success). Closed 09-24 (6T, US-09 AC16, PR #121): the
  remembered-backend key now goes through the safe accessors on every path;
  a "nothing will be kept" notice is still owed. Reading tells: a same-second PAIR (handled `cloud-connect
  op=migrate-up` + a second capture) is one page load; an exchange POST plus a
  `navigation` crumb before it is a fresh consent, not a refresh.
  2026-10-19 (PR #160 + follow-up, US-09 AC6b/AC6c): that pair tell is stale.
  The lift now reports `area=cloud-sync op=migrate-up`, the OAuth exchange
  `area=cloud-connect`, both with fixed text and two closed-list tags:
  `errorClass` (StorageError/ConflictError/SchemaTooNewError/RecordShapeError/
  other) and `httpStatus` (401/403/404/409/429/4xx/5xx/none). Status comes
  only from a StorageError that carries one: Drive and Dropbox set it on every
  throw beside a response, the OAuth exchange and Dropbox's token refresh
  included. Drive's refresh-path errors ("retry later", "needs to be
  reconnected") read `none`: overlapping refreshes would race on a shared
  status. GitHub, WebDAV and a network failure read `none` too. Two 403s (scope vs a
  Drive rate limit) no longer read apart: the reason text is gone.
- `[class][widget]` 2026-09-24 — Storage-blocked browsers come in three shapes
  and the field sent all three inside ten days: `localStorage` missing (Safari
  26.6, ReferenceError), the getter throwing SecurityError (Chrome Mobile),
  the property `null` (old WebView). One bare read on the path `main()` awaits
  is a blank widget for every shape; `lib/storage.ts`' safe accessors already
  covered them, and the remembered-backend key was the one caller that
  bypassed them (6T/6N/6J, US-09 AC16, PR #121). Escape: every standalone test stubs a
  WORKING localStorage (again 12-13, 80: canvas `measureText` answered nothing on one iOS 26 Safari, typed non-null; every test stubs a working canvas). Audit shortcut: `grep -rn "localStorage\." widget-src
  --include=*.ts* | grep -v test` — anything outside lib/storage.ts and a
  try/catch is this class again. A scrub keeping only closed tags can still
  carry the error NAME value-free (`cause`), but needs a CLASS beside it: 77 (6M regrouped) read `other`;
  PR #288 (10-27, AC28) adds `causeClass` + dedupes per wrapped name; its first event (10-28) read other: a closed list's catch-all must hold only shapes no code path makes, so PR #295 (AC29) names StorageError (after-write), DOMException, Error; other = thrown non-Error. On Drive (11-10) causeClass StorageError does NOT mean landed: `uncertain()` also wraps a failed pre-PATCH version GET; persist sends no httpStatus. Upload `no_files` (6W): read product_events `upload_outcome` openFailed first.
- `[class][widget]` 2026-10-02 — Bundled DEPENDENCIES escape our ES2020 floor:
  tsc checks our source only, and pdfjs-dist 4.9 ships 41 bare
  `Promise.withResolvers` calls (ES2024) in health-upload.js, so every PDF fails
  on Safari <17.4 (adversary find, not yet tied to an event). Audit: grep built
  `assets/*.js` for post-floor APIs (`withResolvers`, `Object.groupBy`,
  `Array.prototype.findLast`, `structuredClone`) before trusting a floor.
- `[defect][widget][merge]` 2026-09-18 — The 09-17 fallback (PR #106) ran the
  session on the device copy at `eraseEpoch` 0; `mergeFiles` hands a higher
  epoch the whole file, so the next good load of a once-erased record silently
  dropped every fallback edit, and the marker cleared on that same save. Drive
  had it already; the fix widened it to every provider. Fixed outside the
  loop's grant (merge.ts is health-core); Dropbox/GitHub/WebDAV get "could not
  be reached", not the guest pitch (US-09 AC14). Since 10-20 the merge decides
  by the row ids an erase lists (`erasedRows`, US-09 AC23); past an erase that
  listed none, the losing copy keeps only rows created at or after
  `meta.erasedAt` (AC20). Lesson: a fix changing WHICH FILE a session runs on
  must be checked against the merge that brings it back (eraseEpoch, LWW,
  marker timing); a guest view for a signed-in user is a fork, not a fallback,
  and our tests proved only the fallback.
- `[gotcha][supabase]` 2026-09-24, missed 10-15, 10-22..10-24, 10-26, 10-28, 11-09..11-12, 11-22, 11-24, 12-18 (LEARNINGS read only in part: read it WHOLE) — `SUPABASE_PRODUCT_HEALTH_KEY` is a Bearer
  JWT, not an API key: send `apikey: $SUPABASE_ANON_KEY` (a publishable key)
  + `Authorization: Bearer $SUPABASE_PRODUCT_HEALTH_KEY` (role
  `product_health_ro`, valid to 2027-08-07; the product-health charter has
  the recipe). The JWT in `apikey` answers 401 "Invalid API key": every
  "key rejected" gap this loop reported (08-28, 09-17, 09-20) was that
  misuse, not a dead key (bit again 10-15). Funnel column: `event_name`. Reads
  product_events, ab_events, feedback, chat_* and reminder_optin_v2 (emails):
  counts and event names only into a public report, never rows.
- `[gotcha][process]` 2026-08-14, missed 12-01 (read as a rewrite) — Clones are SHALLOW (local main can read ahead/behind origin): `git log -S` blames graft-boundary
  commits; `git fetch --deepen=400`. Live-bundle proof: the event's debug id, grepped in
  committed `assets/` (10-02: edu-96 = 73291a90).
- `[gotcha][server]` 2026-10-29 — Server events inherit background crumbs from the default scope
  (a 15:44Z burst sat in two 16:00Z turns). Cut at the request's own first call; after it the
  count names the path (75: 3 calls = trigger-race lockout, Supabase Auth sets app_metadata post-INSERT).
- `[class][server]` 2026-09-10 — Shopify's `appProxy` rejects an unsigned
  request by THROWING a 400 Response, and react-router returns a thrown
  Response as-is without `handleError`, so a route catch-all that captures it
  turns the framework's silent 400 into a Sentry error + 500 (PR #99, US-15
  AC9: rethrow `instanceof Response`). Audit: `appProxy` called INSIDE a `try`
  (only chat was). Triage: a fixed-message capture ("Chat: Action failed")
  pools unrelated causes under one id — a bare Fly host, empty query string
  and curl UA is an unsigned probe, not a widget turn.
- `[defect][server][platform]` 2026-08-27 — Supabase `PGRST303 "JWT issued at
  future"` hit ~1/3 of requests from one Fly machine starting 08-26 with NO
  deploy on our side. A legacy-style JWT (fixed old iat, e.g. the
  product-health key) never failed in 25 probes while the failing paths use
  the service key — with new-format `sb_*` keys the gateway mints a
  per-request JWT whose iat can outrun the project's PostgREST clock, so
  intermittent PGRST303 is platform-side: check the key format before our code
  (08-28; deploys regroup it under NEW ids: check the ledger). The defect class it exposed,
  now fixed twice (PR #30/US-27 caps; PR #35/US-28 cron locks): a "handled"
  degradation value (0 / empty map / false) feeding a SAFETY or SCHEDULING
  decision is fail-open — such reads must fail distinguishably (throw), never
  resolve to a value that also has a legitimate meaning ("nothing counted",
  "another machine won"). Audit shortcut: grep `return false` / `return 0` /
  `return {}` inside catch/error branches of anything a cron or cap gate calls.
- `[class][server]` 2026-10-07 — A UTF-16 `.slice(0, n)` that splits an emoji
  leaves a lone surrogate; JSON.stringify emits `"\ud83d"` and PostgREST
  rejects the whole body: PGRST102 "Empty or invalid json" (probed live). So
  that dbError on an insert means a cut, not a bad payload shape. 6Y lost a
  YouTube conversation row this way. Stored cuts use `cutText`; routeQuery
  replaces lone surrogates in V8's JSON.parse error text (US-15 AC27).
