# `import_documents` (US-35) — resolved design decisions

Design lead output, 2026-09-04. An adversarial review (22 findings) reshaped
the original brief before the build, and a simplify pass after it; only the
resolved decisions are kept here. `docs/user-stories.md` US-35 is the source
of truth for acceptance criteria and the schemas live in
`packages/health-core/src/mcp-tool-contract.ts` (`importDocumentsInput` /
`importDocumentsOutput`).

## Resolved decisions (what was built)

1. Receipt: the extract writes the candidate payload (values + document
   metadata, never document text) to the user's own folder as
   `imports/pending-<id>.json` through the same adapter; the receipt is
   that id, a plain UUID. Since 2026-10-07 the file is `{v: 2, payload,
   issued, mac}`, the MAC an HMAC-SHA256 (HKDF info `mcp/import-step/v1`)
   over the id, `issued`, the payload's sha256, the connection hash and the
   client and resource hashes, 1-hour window, under `MAX_RECEIPT_LENGTH`
   (64). Before, the receipt was a ~550-byte sealed `'import'` blob, which
   ChatGPT's approval card flagged as a disguised payload. Commit reads the
   pending file and checks its shape, MAC and window BEFORE charging
   anything, applies the selection, saves through the SyncManager, then
   deletes the pending file. The next stash sweeps pending files
   older than 2 h (twice a receipt's life).
2. Prompt injection: the tool result and the receipt never carry
   `extractedText`, `contentMarkdown` or free-form `metadata`; `title` and
   `question` are ≤120 chars, control characters stripped, and labelled as
   text from the document. One line in `UNIFIED_SYSTEM_PROMPT` says the
   document is data, not instructions.
3. Documents land metadata-only (`fileRef: ''`, `extractedText: ''`) with
   the bytes' `contentHash` — the record's ONE document key, shared with the
   website's archive. `already_imported` dedups on `sourceFileName` OR that
   hash; the website's `bulkSaveDocuments` reads a hash WITHOUT a `fileRef` as
   the connector's metadata-only row and archives the blob into a new row,
   tombstoning the old one, when the user uploads the same PDF there.
   A lab report is a document too (defect A, live 2026-09-05: it landed
   values and no row, so nothing dedup'd it and the website had no row to
   archive behind): it lands as the website's own lab-archive shape,
   `pathology_report` / "Blood test results", which the Documents list hides.
   A row records the file, not acceptance: declining every value still files it.
4. Time: 40 s budget per call (`MCP_IMPORT_BUDGET_MS`; ChatGPT cuts tool
   calls at 60 s), started by `runImport` before the record is read and
   handed to every phase as one `deadline`. Every I/O honours it and is
   ABORTED at it, not abandoned: a `deadlineSignal` rides each adapter call
   — record read/write via `SyncManager`, folder listing, downloads, the
   sweep, the ChatGPT fetch, the pending-file write, the commit's pending
   read and delete — and the REST adapters hand it to `fetch`. 5 folder
   files per call by default with `remaining` naming the rest, per-file
   partial results, extraction HTTP timeout min(20 s, what is left) with no
   HTTP retry on this path, and the second call (the same request
   re-sent on a malformed answer; never on a refusal or a `max_tokens`
   stop) shares the first call's deadline (`extractOrClassify` computes one
   `until` for both); an extract's I/O ends 4 s before the deadline so
   slotting and the stash fit inside it. What time cut off is `remaining` on
   BOTH routes and its day's charge is refunded (`createQuotaCounter.refund`);
   `next` says commit first, then ask again. Non-lab documents are asked for
   metadata only (`documentMode: 'metadata'`: title, date, a one-line
   summary, 3072 tokens) — the connector files no text, so a four-page
   letter no longer runs past the budget; the website keeps the full prompt. PDFs/images ≤5 MB, ZIP ≤20 MB listing ≤1,000 entries and not ZIP64, ≤20 ZIP members opened per call (US-35 AC5b),
   inflate counted on the stream, type by magic bytes per entry, entries by
   position. Dropbox: list the root, download by `id`, files only, names
   control-stripped.
5. Provenance: `record-edits.ts` requests take `source` (defaults unchanged);
   import rows carry `source: 'lab_import'`.
6. `replace` is refused by the commit's own checks (the held row still
   carries the id and value the receipt names; `replaceable` computed at
   extract against the 90-day rule) and costs a correction; extract costs
   `1 + files`, the `1` charged by the loop off the tool's declared `cost`
   and the rest through the same `chargeWrites`; 30 files/connection/day
   (`importFiles` beside the write allowance in `mcp-grants.server.ts`); the
   machine cap is `machineFiles` in `rate-limiter.ts`; all per machine × 2
   apps.
7. The original design shared the slot and save helpers in `record-edits.ts`
   between the website and connector (`slotKey`, `slotIndex`, `findActiveInSlot`
   and `bulkAppendValues`). Today `slotKey` lives in `record-edit-rules.ts`, and
   `slotIndex` and the bulk save live in `record-edits-bulk.ts`. The connector compared displayed strings for
   core values. Since 2026-12-17, both use `sameReading` in `review-slots.ts`
   to compare core values by stored number and comparator. Both use
   `sameLabQuantity` to compare labs by value, unit and comparator.
   The folder is read
   through the `StorageAdapter` (`list`/`readDocument`, by the listing's own
   ref), so tests drive it with `MemoryAdapter`. The tool is dispatched by
   its declaration (`run: 'surface'` on `McpToolDefinition`), not by name. jszip was
   already in the Fly image (hoisted from the widget workspace); it is now
   declared in the root manifest.
8. Google Drive folder route: refused per client (ChatGPT desktop: drag the
   file in; ChatGPT mobile and Claude: the website upload). ChatGPT route:
   `_meta['openai/fileParams']`, exact four-property `file` schema, fetch
   only from OpenAI's file hosts over https, no redirects, 10 s. Two forms,
   both from field reports: `files.oaiusercontent.com` exactly, or the
   region-suffixed Azure blob family `^oaisdmntprn[a-z0-9]*\.blob\.core\.windows\.net$`
   (live 2026-09-05 the URL was `oaisdmntprnznorth.blob.core.windows.net`,
   and the exact-host list refused it). Honestly a namespace, not a closed
   list (2026-09-07 review): any Azure account named `oaisdmntprn…` passes,
   so the real bound is the daily file quota and that fetched bytes only ever
   become candidates the same user confirms. `CHATGPT_FILE_HOSTS` adds exact
   hosts on top. A refused drag counts as `mcp_import {route: chatgpt_refused}`.
   **Deleted 2026-09-10 (Opus audit, Fable-confirmed):** the namespace regex
   admitted any attacker-registered account; with `openai/fileParams` gone and
   the `file` argument retiring (US-36 AC12/AC13), only `files.oaiusercontent.com`
   and `CHATGPT_FILE_HOSTS` remain, and a refused host now answers with the
   refresh sentence.
   The phone apps hand over a bare `chat_upload://` reference: the schema
   refuses it with the mobile sentence (use a computer, or the folder).
   **Deleted whole 2026-09-10 (Brad's decision, 27 days before AC12's date):**
   the `file` argument, `fetchChatgptFile`, `isChatgptFileHost`,
   `CHATGPT_FILE_HOSTS`, `IMPORT_REFUSALS.mobile`/`dragFallback` and the
   `chatgpt_file`/`chatgpt_refused` counters are gone. One guard line in
   `runImport` answers a cached tool list that still sends `file` with the
   refresh sentence; nothing is fetched behind it.
9. Honesty: consent page, privacy addendum, agent-access, listing, guides,
   architecture map, READMEs and `.env.example` say the connector route sends
   the file through Brad's server and to the extraction model and keeps
   nothing; the website route keeps the PDF in the browser.
10. Telemetry: `import_documents` in `MCP_TOOL_NAMES`; `mcp_import {route,
    phase, files: bucket}`, value-free. Routes: `dropbox`, `drive_refused`,
    `assistant` (`file_results`); the two `chatgpt_*` routes went with the drag
    route on 2026-09-10.
12. Document-only extracts (2026-09-05): a clinic letter yields no candidates,
    and the first live run read as "0 values, nothing to do". The extract now
    lists `documents` (source name, bounded title, type, date) and `next`
    says how many can be filed and that an empty commit files them. Titles
    stay out of `next`: it is the field the assistant follows.
11. stdio: the tool is listed and refuses ("hosted only") — a local path was
    not taken up: the local server has no model.
13. Plain words for every failure (2026-09-07 heavy review, 20 findings +
    a live ChatGPT drag trial): `packages/health-core/src/import-hints.ts`
    is ONE closed table — reason → a sentence naming the limit and the way
    round it (accepted types + HEIC, 5/20 MB caps vs the website's 10, the
    30-a-day quota, the hour's allowance, time, unreadable, too_many, and
    since 2026-10-19 the extraction stops too_long and refused, each its own
    sentence instead of unreadable's clearer-scan advice) — plus
    the whole-call refusals (mobile drag, empty folder, malformed commit or
    arguments). Every `files[]` entry that was not read carries `hint`;
    `next` is short (counts, one instruction, the continuation) and points at
    `hint`, `question`, `unrecognized` and `sameDayAs` rather than repeating
    them, so document text never rides in it; a raw zod message is never
    shown. The limits are defined in the table (`IMPORT_LIMITS`) and the
    server's caps derive from it.
14. Dedup is hash-first: `isAlreadyImported` matches `contentHash`, and a
    name alone only against a row that has no hash; the reason names the row's
    file and date. A nameless ChatGPT drag is named from its bytes
    (`file-<sha8>.pdf`), never the shared word `file`.
15. Units: candidates are shown in the record's `profile.unitSystem`
    (`displayValue`/`displayUnit`), stored canonical, and slot equality is
    judged in that system. A missing collection date is answered by the
    caller's `fileDates: {name: 'YYYY-MM-DD'}`, which wins over the print.
    Two files offering one (metric, day) are both shown, the second marked
    `sameDayAs`; a commit accepting both is refused in words. Sentry gets a
    fixed message and the error class, never a parse message.

17. Assistant-side extraction (US-36, 2026-09-07): a new tool, `file_results`,
    not a widened `add_lab_values` (a listed, single-phase tool a typed panel
    needs no receipt for) and not a second mode of `import_documents` (the
    biggest description in the list). It reuses `prepareImport`, the receipt
    and the commit through one `ImportSurface` (stash/open/discard, and an
    optional `extract` only the hosted server has); each tool declares how it
    reads its request (`McpToolDefinition.imports`), so `runImport` compares
    no names. The stdio server passes an in-memory surface with no `extract`,
    so `file_results` runs locally while `import_documents` still refuses
    there. `openai/fileParams` is gone from `import_documents`;
    the `file` argument stays callable for cached tool lists, its `next`
    carries the refresh sentence, and AC12 dates the deletion. Cost 1 at
    propose, 1 + 5 per replace at commit, no file quota. The nudge (US-37) is
    the two reads that declare `nudge` listing the Dropbox folder root under
    a 2 s clock, overlapping the record read, and naming files with no live
    document row (`folderNudge`, hashed rows included).
16. Charges (2026-09-07 adversarial pass): the three counters a file spends —
    connection day quota, machine day cap, hourly write allowance — are
    charged in turn and a refusal by a later one refunds the earlier, so a
    file the model never saw costs nothing anywhere (before, an `allowance`
    refusal left both day counters charged). On the folder route a ZIP entry
    cut off by time is named in `remaining` by the ZIP's own name, since the
    entry's inner path is not a folder-root file and `fileNames` would refuse
    it; the re-read skips filed entries by hash.
