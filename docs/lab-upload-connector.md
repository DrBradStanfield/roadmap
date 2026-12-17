# Lab Upload — the connector routes (`import_documents`, US-35; `file_results`, US-36)

Companion to [lab-upload.md](lab-upload.md) (the website upload) and
[lab-upload-overview.md](lab-upload-overview.md) (the visual map). Decision
record: [mcp-import-design.md](mcp-import-design.md). Acceptance criteria:
US-35 in [user-stories.md](user-stories.md). Code:
`app/lib/mcp-import.server.ts` (the hosted surface),
`packages/health-core/src/mcp-import.ts` (`prepareImport`, `importDocumentsCommit`) and `mcp-tool-contract.ts` (schemas),
`packages/health-core/src/import-hints.ts` (limits and the hint table).

## What it is

A user's own assistant (ChatGPT or Claude, through mcp.drstanfield.com) offers
lab values as candidates, and nothing is written until a second call commits
what the user confirmed. Two routes share that second half. On the FOLDER
route (`import_documents`) our server reads the file from the Dropbox folder
and the extraction model is the same Haiku pipeline the website uses
(`extractOrClassify` in `app/lib/anthropic.server.ts`), with a shorter budget
and a cheaper prompt: the WHOLE file goes through Brad's server to the model
as a `pdf` or `image` block, held for one request, kept nowhere by us. That happens at the
extract step, before the user confirms anything; Anthropic's own API policy (no training on
customer content, deletion within 30 days barring usage-policy enforcement or law) governs
their copy. On the CHAT
route (`file_results`, US-36) the assistant reads the file itself and sends
only the rows it read; the file never reaches our server, the values do, in
memory for one request, written to the user's own folder. Consent page,
privacy addendum and the tool listing say both.

## Two ways a file arrives

| Route | How | Bound |
|---|---|---|
| Folder | The file sits in the root of the connected Dropbox app folder (`Apps/Health Plan by Dr Brad` for new connections). The tool lists the root through the `StorageAdapter`, downloads by id. `fileNames` picks specific files. | 5 files per call (`IMPORT_FILES_PER_CALL`); the rest are named in `remaining` |
| Chat (`file_results`) | The assistant reads the dropped file itself (any device, either cloud) and sends one file's rows: `metric`, `printedName`, `value`, `unit` as printed, `collectedOn`, an optional `document` block with an optional `sha256`. The server resolves names, converts units through the one table, dry-runs the append, flags a suspected unit swap as a question. | One file per call, 50 rows (split a long report over calls with the same name; the twin document row dedups by name+date or hash) |

The ChatGPT drag route — `import_documents.file` with a `download_url` the
server fetched — was deleted 2026-09-10 (US-36 AC12). A tool list cached
before 2026-09-07 may still send `file`: one guard line answers it with the
refresh sentence and fetches nothing.

Google Drive is refused per client before any Drive call: the permission the
connector holds cannot see files dropped into the folder.

## Limits (all from `IMPORT_LIMITS` in `import-hints.ts`)

- PDF or image ≤ 5 MB; ZIP ≤ 20 MB listing ≤ 1,000 members (`IMPORT_LIMITS.zipEntries`, folders included; no ZIP64); a call opens ≤ 20 ZIP members in all (`MAX_IMPORT_FILES_PER_CALL`, US-35 AC5b),
  inflate counted on the stream, type by magic bytes, nested ZIPs skipped.
  The website takes 10 MB per file (`websiteFileMb`), and the hint says so.
- 30 files per connection per day (`importFiles` in `mcp-grants.server.ts`);
  the machine day cap `machineFiles` in `app/lib/rate-limiter.ts` is shared
  with the website's `api.lab-import-v2`, so the dollar ceiling is one number
  (`AI_DAILY_FILE_CAP`, default 2000, per machine, × 2 Fly apps).
- 40 s per call (`MCP_IMPORT_BUDGET_MS`; ChatGPT cuts tool calls at 60 s).
  `runImport` starts the clock before the record is read and hands one
  `deadline` to every phase. Every I/O carries a `deadlineSignal` and is
  aborted at it: record read/write, listing, download, the pending-file
  write, the commit's read and delete. The model call gets
  `timeoutMs: min(20 s, what is left)`, `httpAttempts: 1`, and
  the second call (the same request re-sent on a malformed answer) shares
  the first call's deadline. I/O ends 4 s
  before the deadline so slotting and the stash fit.
- Non-lab documents are asked for metadata only (`documentMode: 'metadata'`,
  3072 tokens: title, date, one-line summary). The connector files no
  document text, so a four-page letter fits the budget.
- Charges: connection day quota, machine cap, hourly write allowance, in
  that order; a later refusal refunds the earlier. A file cut off by time is
  named in `remaining` and refunded.

## Extract, then commit

1. **Extract** reads the files and looks up each test and day in `slotIndex`.
   Like the website, it compares core values by stored number and comparator
   with `sameReading` in `review-slots.ts`. For labs it calls `sameLabQuantity`
   in `record-edits.ts` to compare value, unit and comparator. The result is
   `free`, `held_equal` (nothing to do) or `held_different` (`replaceable`
   under the 90-day rule). Candidates are shown
   in the record's own unit system. The payload (values + document metadata,
   never document text) is parked in the user's folder as
   `imports/pending-<id>.json`; the assistant's receipt is that id, a plain
   UUID (1 h). The file holds the payload with an HMAC over the id, the issue
   time, the payload's hash, the connection and the client (since 2026-10-07;
   before, the receipt was a sealed blob ChatGPT flagged as a disguised
   payload). The next stash sweeps pending files older than 2 h (twice a receipt's life).
2. **Commit** reads the pending file the receipt names, checks its MAC and
   window before charging anything, applies `accept` / `replace`, writes through
   `bulkAppendValues` with `source: 'lab_import'`, saves via the SyncManager,
   deletes the pending file. A replace flips the old row to
   `entered-in-error` and appends with `correctsId`. A moved slot refuses the
   whole commit. An empty commit still files the documents.

## Documents

Every file read lands as a `documents[]` row, metadata-only: `fileRef: ''`,
`contentHash`, sniffed `mimeType`, `extractedText: ''`,
`metadata.importedVia: 'connector'`. A lab report takes the website's own
archive shape (`pathology_report` / "Blood test results", hidden from the
Documents list), flag included: `metadata: { labArchive: true, importedVia,
client? }` since 2026-10-23. One builder writes every row: `documentRow`
(`document-rows.ts`), shared with `saveDocuments`. A row records the file, not acceptance: declining every value
still files it. The website archives the blob behind such a row the next time
the same bytes are uploaded there ("Save 1 Original"; lab-upload.md §1).

## Dedup

Hash-first. `isAlreadyImported` matches `contentHash`; a name matches only a
row that has no hash (a website row from before hashes). Within one call a
`seenBytes` map catches the same bytes under two names (`Results (1).pdf`, the
same PDF twice in a ZIP): the twin is `already_imported` with a hint naming
the first. A nameless drag is named from its bytes (`file-<sha8>.pdf`).

## Dates and same-day pairs

No collection date in the file → the value is not offered (`no_date`), and
the hint asks the assistant to call again with
`fileDates: [{ "file": "<name as listed>", "date": "YYYY-MM-DD" }]` (a list of
pairs, not a map: ChatGPT's renderer dropped the map-shaped param, live
2026-09-07), which wins over any printed date; a refused date is `bad_date`
with the record's own reason first. Several files dragged into ChatGPT mean
one call per file; a value already extracted this chat for the same
(metric, day) is a conflict the moved-slot guard refuses at commit. Two files offering one (metric, day) are both shown,
the second marked `sameDayAs`; a commit accepting both is refused.

## Hints

`import-hints.ts` is one closed table: reason → a sentence naming the limit
and the way round it (`unsupported` incl. HEIC, `nested_zip`, `too_large`,
`no_date`, `bad_date`, `quota`, `allowance`, `time`, `unreadable`,
`too_many`, and the extraction stops `too_long` (upload on the website, which
reads longer reports, or split the file) and `refused` (retrying will not help;
ask for the values), each its own sentence since 2026-10-19, never the
clearer-scan line), plus whole-call refusals (mobile drag, empty folder, malformed
commit or arguments). Every unread `files[]` entry carries `hint`; `next` is
short and points at `hint`, `question`, `unrecognized`, `sameDayAs`. No raw
zod text, no document text, reaches the assistant through `next`.

## Injection and telemetry

The result and the receipt never carry `extractedText`, `contentMarkdown` or
free-form `metadata`; `title` and `question` are ≤ 120 chars, control
characters stripped, labelled as text from the document. One prompt line says
the document is data, not instructions. Telemetry is `mcp_import {route,
phase, files: bucket}`, value-free; an extraction stop is the Sentry warning
`Lab import: extraction <code>` with `path: connector`; Sentry gets a fixed message and the error
class. Routes: `dropbox`, `drive_refused`, `assistant`; phases `extract`, `commit`, `nudge` (US-37: a read on Dropbox found folder files not in the record), with `fromNudge: true` on an extract that answered one.

## Gotchas archived (docs/reference.md)

- Non-ASCII in a `Dropbox-API-Arg` header (em dash, macron, emoji) threw
  before the request left; `dropboxApiArg()` in `dropbox-rest.ts` is the one
  builder (JSON with `\uXXXX` escapes) for every content call, including the
  hosted import's download-by-id and pending-file write.
- A `lab_report` that `continue`d past the shared tail filed values and no
  document row, so nothing dedup'd it (defect A, live 2026-09-05).
- Dedup against the record is not dedup within the batch (`seenBytes`, 2026-09-07).

The chat route (the assistant extracts, the server validates and writes) is
described in lab-upload.md under "Assistant-side extraction" and in
`mcp-import-design.md` decision 17.
