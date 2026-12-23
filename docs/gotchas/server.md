# Server

## Daily cron ran twice after restart

- **2026-11-11 a daily cron ran a second time the same day after a deploy or restart (US-28 AC9).** Symptom: trending ran twice on 2026-11-11, once before a deploy and once after it, with no error. Root cause: `tryAcquireCronLock`'s verify read accepted the machine's own row for today as a win (it checked only `locked_by` and `lock_date`), and nothing recorded that the run had finished, so a restarted machine re-won a day it had already run. Fix: `cron_lock.run_state` (`running`, `finished`, `failed`) and `finished_at`; a finished day (or a legacy NULL row) is refused to every machine, the one that ran it included; the verify also checks `run_state` and the `locked_at` this call wrote, compared as an instant. A later fix in the same PR made the not-won answer three-way (`won`, `closed`, `busy`), so a machine that meets another machine's fresh run keeps trying instead of ending its day. A third keyed the end write by the run's `locked_at` too, so a delayed `failed` from a stalled run cannot overwrite a restarted run's `finished` (Codex R2), and made the reminder pass re-read its lock row before each send and stop once it no longer holds it (US-23 AC15). Evidence: commit 18d488fe and this PR's fix commits (PR 1279).

## Supabase DROP TABLE left cached OIDs

- **NEVER DROP TABLE on Supabase** — PostgREST caches OIDs. Use `ALTER TABLE ADD COLUMN IF NOT EXISTS`. Fix: restart Supabase project.

## Deleted users stayed cached

- **In-memory user cache**: After deleting profiles/auth users, restart Fly.io machine to clear cache.

## Supabase already registered race

- **`getOrCreateSupabaseUser` resilience**: Handles "already registered" and race conditions by falling back to email lookup.

## CREATE TABLE skipped new columns

- **`CREATE TABLE IF NOT EXISTS` is a no-op on existing tables — easy to ship a column the production DB doesn't have.** If you add a column to a `CREATE TABLE IF NOT EXISTS` for a table that already exists in production, the column is silently NOT added. Symptom: PostgREST/Supabase JS returns the row but the column is undefined; or a `.eq('new_col', ...)` filter errors with `42703 column does not exist`. Fix: always pair `CREATE TABLE` additions with a matching `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. This bit us on `lab_values.status` after the FHIR redesign — the column was in the CREATE TABLE statement but never landed in prod.

## PostgREST update select returned empty rows

- **`.update().select()` after a self-mutating WHERE returns empty data even when the UPDATE committed.** PostgREST evaluates the WHERE filter against the row *after* the update is applied, then returns only rows that still match. If your filter is on the column you're updating (e.g. atomic CAS pattern: `UPDATE ... WHERE lock_date != today` then `SET lock_date = today`), the updated row no longer matches, so `data` comes back as `[]`. `data?.length > 0` reads false → caller thinks the UPDATE didn't happen → silent skip. Symptom: row state in DB advances correctly, but the function returns false and downstream code never runs. No errors, no Sentry. This silently broke trending_cron + reminder_cron for weeks (commit `076807d`, 2026-05-25). Fix: drop the `.select()`. Do the UPDATE alone, then a separate verify SELECT that reads back whatever identifies "we won the CAS"; for the cron lock that is `locked_by`, `lock_date`, `run_state` and the `locked_at` this call wrote (US-28 AC9). See `tryAcquireCronLock` in [app/lib/supabase-cron-lock.server.ts](../../app/lib/supabase-cron-lock.server.ts).

<!-- Original relative reference before the move
See `tryAcquireCronLock` in [app/lib/supabase-cron-lock.server.ts](../app/lib/supabase-cron-lock.server.ts).
-->

## Sentry free text scrub

- **2026-09-10 Sentry free-text scrub (US-09 AC7):** the key-based scrub redacted an `ldl` FIELD but never read a sentence, so a ChatGPT audit of the server `beforeSend` got "My LDL is 3.2 mmol/L and I have diabetes" through three ways at once — the exception value, an `extra.message` string and console breadcrumb arguments. Silent: no error, no test looked at free text. Fix: one shared `scrubEventText` (health-core `sentry-scrub.ts`, mirrored in the pre-bundle `instrument-scrub.mjs`) over every free-text field of an event on both the server and the widget — number+unit and number-next-to-a-metric-name → `[value]`, emails → `[email]`, stack frames and error classes untouched; the server also drops the Console breadcrumb integration and any `extra` string over 200 characters. Limits, stated rather than implied: condition and drug words in prose are NOT scrubbed ("diabetes" survives — no short word list reads a sentence reliably), and a bare number with no unit and no nearby metric name is left alone. The unit/metric vocabularies are literals in two files because the `.mjs` loads before the bundle and cannot import `units.ts`; `instrument-scrub-parity.test.ts` compares both implementations and fails when `UNIT_DEFS` or `METRIC_LABELS` grows past the lists. Evidence: `sentry-scrub.test.ts`, `instrument-scrub-parity.test.ts`, `widget-src/src/lib/sentry-scrub.test.ts`.

## Clarity kept rendered text

- **2026-09-10 Microsoft Clarity's default masking hides form FIELDS and keeps rendered text (US-09 AC8):** the widget was recorded with Clarity's defaults, so typed inputs were masked but the results page — where the values are rendered back as text — reached session recordings intact. Silent: no error, no test, and recordings only appear about an hour later. Fix: `data-clarity-mask="true"` on the widget root AND on every panel that portals out of it (floating chat, upload review, history dialog) — a portalled node is not a DOM descendant of the root, so the root attribute alone misses exactly the surfaces carrying the most values. Clicks and scrolls still record. Evidence: commit `7bf840e`, `widget-src/src/components/clarity-masking.test.tsx`.

## Schema missed second entry point

- **2026-09-11 a validation schema that guards one of two entry points reads as if it guards both (US-32 AC29).** `product-events.server.ts` opened with "Metadata is a closed allow-list: no free text, no health values, everything else rejected by `.strict()`". True only of `parseProductEvent`, which guards the BROWSER route. `recordServerEvent` called `recordProductEvent` straight through to the Supabase insert with no validation at all, so all nine server-originated counters wrote whatever the caller passed — including `mcp_tool_call`'s `reason`, an undeclared key, live since AC29 shipped 2026-09-09. Silent in every direction: nothing errored, the data was in fact fine (every emit site passes a closed vocabulary), and the file's own comment is what made it invisible — a reader who checks the guarantee finds a `.strict()` and stops. Fix: a `serverMetadataSchema` extending the browser one with `reason` (server-only, so the browser allow-list is NOT widened — `parseProductEvent` still rejects it), `recordServerEvent` validating against it, bad metadata DROPPED while the event still records, and a Sentry warning naming the event and the offending KEYS, never a value. **The trap in the fix:** `metadataSchema` is `z.object().strict()`, and `safeParse(undefined)` on that returns `success: false` — four families pass no metadata at all (`report_email_sent`, `report_email_clicked`, `report_email_complained`, `report_email_bounced`), so validating them against the bare schema would have silently deleted the entire US-22 email funnel. The regression guard is a test pinning all four. Rule: a guarantee written in a comment is scoped to the code path it sits on; when two paths reach one insert, either both validate or the comment names the one that does. Evidence: `app/lib/product-events.server.test.ts`.

## Null token caused reminder cancel 400

- **2026-10-14 zod `.optional()` rejects `null`: every tokenless reminder cancel was a 400 for five weeks (US-17 AC1b/AC4).** Symptom: none visible on most paths. "Turn off" on Dropbox, GitHub or Drive without a silent ID token showed "Could not turn reminders off (400)"; the cloud switch and "Delete all my data" failed silently, and the server row stayed active. Those three were the live failures. The hidden-tab cancel (the age gate's keepalive) came later, in d9020aad (2026-10-14), was never deployed, and was fixed before it shipped.
  Root cause: the client posted `{op:'cancel', token, idToken: null}` when it had no Google proof (since c2d4192e, 2026-09-10); the route's `idToken: z.string()…optional()` accepts a missing key, not null, so it answered "Invalid input". The client test pinned the null body and the route test sent no key, so each side passed alone. Fix: the client leaves the key out (`postCancel`); the server is unchanged. A test now feeds the client's exact body into the real route (`app/routes/api.reminders-v2.client-contract.test.ts`). Evidence: this commit.

## Cloud switch ignored refused cancellation

- **2026-10-14 the cloud switch ignored a refused cancel and orphaned the old reminder row (US-17).** Symptom: none visible. After a switch (Drive to Dropbox) the abandoned inbox kept getting reminders, and nothing in the widget could stop them.
  Root cause: `autoEnrolReminders` awaited the old row's cancel without reading the reply, then enrolled the new cloud, which wrote the new token over the old one, the only key to that row. Any 4xx, 5xx or 429 lost it for good (with the null-`idToken` bug above, every tokenless switch did). Fix: a cancel that is not ok stops the switch; the file keeps the old opt-in and the next visit retries the cancel. The erase's cancel already threw and the erase went ahead; now the alert also says reminders may still arrive and names the email's off link (`ERASE_REMINDERS_NOT_OFF`). Evidence: this commit. (Removed 2026-10-15, Brad: not needed; a failed cancel on erase now goes to Sentry only.)

## Same email cloud switch looped

- **2026-10-14 a cloud switch to the same email looped forever and could end in an opt-out nobody chose (US-17 AC12).** Symptom: none visible. Every load on the new cloud posted a cancel and an opt-in; after five a day the limiter answered 429, and the next schedule push could 404 and flip the file to `cancelled` for good.
  Root cause: server rows are keyed by email, so the new cloud's address-lane opt-in met the row the old token owned, got `{refreshed:true}` with no token, and wrote nothing. The file kept the old provider, so the next load ran the switch again. The load-time push ran beside the switch, so it could also race the cancel. Fix: before cancelling, compare the new cloud's address with the file's (trimmed, lower-cased); when they match, keep the row and token and write only the new provider. `pushReminderSchedule` now takes the backend and holds off while a switch is pending; a refused switch cancel goes to Sentry with its status code only. Evidence: this commit.

## Verified reminder could be rewritten

- **2026-10-20 anyone could rewrite a Google-verified reminder schedule by email alone (US-23 AC7).** Symptom: none visible; an outside scanner found it, and the story claimed "a typed write can never touch a provider-verified row". Root cause: `enrolByEmail` found an existing row by email and updated its schedule with no provider check; the address lane needs only an email and a schedule, and the Origin allow-list is not authentication. A test even expected the refresh on the verified row. Fix: the refresh UPDATE filters `provider <> 'google-drive'` in the query, so the reply and round trips stay identical (no new oracle) and a verified write after the lookup is covered too. Rule: put an authorization condition in the write's own WHERE, not in a branch after a read. Evidence: this commit.

## Supabase user lookup returned 500

- **2026-10-21 Supabase `listUsers` and `getUserById` answer 500 for the June-purge rows (US-09 AC27).** Symptom: `auth.admin.listUsers` fails with "Database error finding users" on any page that reaches row ~300 (per_page 100: pages 1-3 work, 4+ fail; per_page 1000 always fails), and `getUserById` answers "Database error loading user" for each of the 1,193 scrubbed users. Root cause: `supabase/data-purge-2026-06.sql` section 5 set `email_change` and `email_change_token_new` to NULL; GoTrue scans those columns as non-null strings. Silent: the old `listUsers()` fallback read only the first 50 users and failed quietly, and PR #207's paged scan would have answered 500 to every caller. Fix: identity code uses `getUserById` on linked rows only (all 35 readable); never `listUsers`. Repair (Brad's call, production write): set both columns to `''` where NULL. Evidence: read-only probes 2026-10-21, branch `claude/pr207-identity`.

## HealthInputs key missed two allow lists

- **2026-11-02 a new `HealthInputs` key slipped past two allow-lists (US-12 AC20).** Symptom: none shipped; a chat test sent a forged `limits` object and the context printed "undefined 1" for LDL, and the iPhone's chat allow-list (`ChatClient.contextKeys`) dropped `limits` but kept `ldlC`, the plan's hidden representative, as an exact value. Root cause: `sanitizeInputs` passes every key the schema does not know through unchanged, so the chat builder read the client's `limits` raw; and a client allow-list that strips an unknown key leaves its sibling field standing. Fix: the builder drops the client's `limits`, re-reads it through an allow-list (four codes, finite bound) and grades it again; `chatContextOf` sends a limit as `limits` only, never the field's representative, so a stripped `limits` loses the value instead of misreporting it. Rule: a key that changes what a sibling field means travels without the sibling, and every builder re-validates it. Evidence: this commit.

## Audit logs purge missed rows

- **2026-11-02 the June purge's `audit_logs` step covered only `user_id` (US-15 AC50).** Symptom: none; the purge's own checks (4a, 4b) count `user_id` only. Root cause: step 2d nulled `user_id`; identifiers and v1 health details live in `resource_id` and `metadata`, which no check read. Fix: `USER_CREATED` writes no customer id; `supabase/audit-logs-residue-2026-11.sql` clears the rest with an allow-list check. Evidence: 29393d9c.
