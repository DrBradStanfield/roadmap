# Reading and writing a health record with an AI agent

Your health record is one file: `health-roadmap.json`. It lives in **your** storage,
your Dropbox, your Google Drive, your GitHub repo, or your browser. We do not host it
and we keep no copy of it. Any agent with filesystem access can open the file, read it,
and write it back, with no API to call and no key to get. The hosted connector at
`mcp.drstanfield.com` is the one path that runs through us: to answer one call it holds
the record in server memory for the length of that request and stores none of it.

This page is the contract for doing that safely.

Tools that enforce this contract for you: `tools/get-plan.ts`, `tools/edit-record.ts`, `tools/mcp-server.ts`; the hosted server: [mcp-architecture.md](mcp-architecture.md).

- Format: JSON Schema (draft 2020-12),
  [`docs/health-roadmap-file.schema.json`](health-roadmap-file.schema.json),
  published at
  `https://raw.githubusercontent.com/DrBradStanfield/roadmap/main/docs/health-roadmap-file.schema.json`
- Current `schemaVersion`: **5**, the highest the app reads. A file holding a
  `medicationRecords` or `medicationDecisions` row is **5** (US-78). One with neither that holds a
  `screeningHistory` row (any status) is **4** (US-77). One with no history row that holds a core
  blood row (a `labValues` row with `core: true`, any status) is **3** (US-66 AC15). One with
  neither that carries `erasedRows` (rule 6), or a `reminderOptIn.tokens` row (rule 12, US-17
  AC19), is **2** (US-09 AC23). Any other file is **1**. The app
  stamps the version; it never lowers one. A copy of this repo or its CLI from before November
  2026 refuses a version-3 file, and one from before 10 December 2026 a version-4 file, and
  writes nothing: update it (`git pull`).
- TypeScript source of truth: `packages/health-core/src/roadmap-file.ts`
- Compute the plan from the file: `npx tsx tools/get-plan.ts <file>` (in this repo), see `--help`. No file yet? `get-plan.ts --from-values <values.json|->` builds one in memory from sex, height, age and values, and writes nothing.
- Something wrong or missing? The MCP server's `report_feedback` tool reports it. On the
  hosted server it proposes the issue first and, once the user confirms, files it itself;
  the issue is public; a server with no GitHub token prepares a link the user submits instead. Tell the
  user before you call it, and put no health value in it, one is refused.

## Where the file is

The file name is always `health-roadmap.json` (`ROADMAP_FILE_NAME` in
`packages/health-core/src/adapter.ts`). Each backend scopes the app to one folder or repo,
so this is the whole footprint.

| Backend | Location | Local path with desktop sync |
| --- | --- | --- |
| Dropbox | App-folder app, so everything sits under `Apps/Health Plan by Dr Brad/` (a connection made before the app was renamed keeps `Apps/Health Roadmap by Dr Brad/`; Dropbox never renames an existing user's folder) | `~/Dropbox/Apps/Health Plan by Dr Brad/health-roadmap.json` (older connections: `…/Apps/Health Roadmap by Dr Brad/…`) |
| Google Drive | Folder `Health Plan by Dr Brad` in My Drive (an older connection may still use `Health Roadmap by Dr Brad`; the app finds either, `DRIVE_LEGACY_FOLDER_NAME` in `drive-rest.ts`) | Wherever Drive for desktop mounts My Drive, on macOS usually `~/Library/CloudStorage/GoogleDrive-<email>/My Drive/`, elsewhere often `~/Google Drive/My Drive/`. Set the folder "Available offline", or Drive streams it rather than storing it |
| GitHub | Default branch of the one repo the token is scoped to, at the repo root | your clone: `health-roadmap.json` |
| WebDAV / self-host | Relative to the configured base URL | wherever you mounted it |
| Browser only | `localStorage` key `health_roadmap_file_v2` | no file on disk; the user connects a cloud provider in the tool, which merges the browser copy into the cloud file |

Uploaded reports sit beside the JSON in human folders: `Lab results/`, `Scans/`,
`Clinic letters/`, `Other documents/`, named `YYYY-MM-DD Title 3f9a1c2b.ext` (8 characters
of the file's hash). Each `documents[].fileRef` is that path, but treat it as an opaque relative path, not
a pattern: older rows use other shapes (`documents/doc_1.pdf`, or no hash characters), and a text-only
document has `fileRef: ""`.

## How to read

1. Parse the JSON.
2. Check `schemaVersion`. If it is greater than 5, stop, a newer app wrote this file and
   you may not understand every field. Read if you like; do not write. A file at 2 carries
   `erasedRows` (rule 6) or nested reminder rows in `reminderOptIn.tokens` (rule 12), a
   file at 3 holds core blood rows in `labValues`, and a file at 4 holds `screeningHistory`
   rows: if your tool predates any of these, do not write that file. A file stated at a higher version than its contents need keeps that version. If you add the first `core: true` row to a file
   below 3, set `schemaVersion` to 3 in the same write.
3. Current values live in the arrays, not in a separate "current" object.
   - `labValues` (every blood test) and `measurements` (weight, waist and blood pressure) are
     **append-only history**. A row's slot is `(metric, calendar day of recordedAt)`:
     `metricType` for measurements, `metricName` for lab values. The nine core blood tests
     (`hba1c`, `ldl`, `total_cholesterol`, `hdl`, `triglycerides`, `apob`, `creatinine`, `psa`,
     `lpa`) are lab rows with `core: true` and `metricName` set to that key (US-66, 2026-11).
     Only a row with `core: true` is a core value: a lab row merely named "LDL" is an extra row
     the plan does not read. Records written before US-66 held core tests in `measurements`;
     the app moves them on load, and moves any you write there too.
   - Within a slot, at most one row has `status: "active"`. That is the slot's value.
     If several are active, a `measurements` row from outside `apple_health`, `health_connect` (Health Connect)
     and `fitbit` wins over a reading from those stores, except an imported blood pressure with systolic 180 or more or
     diastolic 120 or more that no such row corrects. It counts only as a pair: both halves with the
     same `source`, the same `createdAt` and the same `recordedAt`. Otherwise the newest `createdAt`
     wins (larger `id` breaks a tie). A
     metric's current value is its active row with the latest `recordedAt`, by the same
     tie-break.
   - Through `read_record` rows carry no `createdAt` (US-32 AC41). Each `measurements` and
     `labValues` row carries `current` instead: `true` on the one row the plan counts for
     that metric, `false` on every other. Use it; do not work the tie-break out yourself.
   - Everything with `status: "entered-in-error"` is history. Keep it, show it
     if asked, never treat it as current.
     An entered-in-error row that no row corrects may have been removed by the person. Do not add it back unless they ask.
   - A row with `comparator` (`"<"`, `"<="`, `">"` or `">="`) is a lab result printed as a
     limit (US-12 AC20): `value` is the printed bound, so `{"value": 60, "comparator": ">"}`
     is "> 60", never 60. Say it with its symbol. No `comparator` means an exact value.
4. `medications`, `supplements`, `reminderPreferences` hold current state, one row per
   key. `medicationHistory` and `supplementHistory` are the append-only logs behind them.
   `screeningHistory` (US-77) is the append-only log of past screening tests, one row each:
   `{ id, screening, method, date (YYYY-MM), result, createdAt, status, correctsId }`, one active row per
   (screening, method, date); a corrected row stays `entered-in-error`. A record that holds a
   row is schema version 4. Agents read it; no tool writes it.
   `medicationRecords` and `medicationDecisions` (US-78, schema version 5) belong to the app: the
   medicines a provider sent and what the person chose. No tool returns or writes them; an agent
   that edits the file itself keeps both arrays exactly as it found them.
   `profile` and `screenings` are singletons. `screenings.colorectalFollowupIntervalYears` (whole years, 1 to 10) is the repeat interval the colonoscopy report gave after an abnormal colorectal result; absent means the report gave none, and the plan then uses 3 years. A follow-up status of `agreed_not_having` ("Not having it (agreed with my doctor)", US-07 AC1l) counts only while that screening has a last date and its `fieldStamps` entry is later, by time then `lamport`, than those of the same screening's result, last date and method, and its `lamport` is higher than each of theirs (a missing `lamport` reads as 0). Otherwise read it as no answer. For breast, cervical and lung, a follow-up (`scheduled` or `completed`) whose month is before the month of the last date belongs to an earlier test while the result is `abnormal` (US-07 AC1j): read it as no answer, never as up to date. A `completed` follow-up with no date is not up to date either: ask for its month (US-07 AC1n). A `scheduled` or `completed` one with no month belongs to an earlier test too when the `fieldStamps` entry of that screening's last date is later than the status, by time then `lamport`, with a higher `lamport`, unless a removed `screeningHistory` row shows that the test was only put back. `read_record` and `get_plan` apply this for you. Do not write it by hand: a hand edit stamps every answer alike, so it would not count.
   Each may carry `fieldStamps`, the merge's
   clock for each field; it is not part of what the record says, so skip it when reading.
   `read_record` leaves it out, with the rest of the sync bookkeeping (US-32 AC41): `meta`,
   every row's `createdAt` and `lamport`, `updatedAt` except on `medicationHistory` and `supplementHistory` (there
   it is the date of the change), `externalId`, `profile.reportEmailCaptured`, `profile.inbox` (the person alone controls automatic Dropbox Inbox reads; never write it), the reminder
   opt-in and settings, recommendation snapshots, deleted documents and each document's
   storage fields. Row ids stay.
5. Skip any document with `deleted: true`. The row stays in the file forever; the user
   deleted it.

## How to write: the hard rules

The file follows FHIR `Observation` discipline. Break these and you silently corrupt
someone's medical history, or lose their data at the next device sync.

1. **Never mutate a row. Never delete a row.** Not in `measurements`, `labValues`,
   `documents`, or any history log.
2. **A correction is an append.** Add a new row with a fresh id and
   `correctsId` set to the old row's id, then set the old row's `status` to
   `"entered-in-error"`. That status flip is the only edit ever permitted to an existing
   row, and it is one-way, `entered-in-error` never goes back to `active`. The
   correction row keeps the original row's `recordedAt`, a correction changes the
   value, never the date. Correcting one number of a blood pressure means appending both numbers, with
   the same `createdAt`: the unchanged one too, as a correction of its own old row, or a sync can show
   it beside a number from another reading. `correct_value` does this for you. One writer moves a
   value to another day: the website can move a whole
   blood test to the day it was really drawn (US-04 AC5), which appends each row on the
   new day with `correctsId` set. So when you read, never assume a `correctsId` row
   shares its target's day. Agents cannot move a test; your corrections keep the date.
   Two devices that both held the test before it moved can move it to different days;
   after a sync the test then appears on both days, each set active, and the later day
   reads as latest (a known limit, US-04 AC5 R4).
3. **Check the slot before you append.** Look for an active row in the same
   `(metric, calendar day)` slot. If one exists you have exactly two options: flip it to
   `"entered-in-error"` (setting `correctsId` on your new row if you are correcting it),
   or write nothing. **Never leave two active rows in one slot**: nothing reconciles
   them for you (see Caveats).
4. **If the value is already there, write nothing.** Before appending, check whether the
   active row for that slot already carries this value. Re-importing the same lab report
   is the most dangerous thing an agent can do here: fresh ids and a fresh `createdAt`
   make your rows win every slot, permanently demoting the user's originals, including
   the manual corrections they made by hand. Import is not idempotent unless you make it
   so.
5. **Fresh UUID per row, always.** Never reuse an id, never renumber. Ids are the merge
   identity across devices. Treat ids you read as opaque strings: an id containing
   `#dup-` is a quarantined duplicate the merge created after an id was reused with
   different content. Never write a `#dup-` id yourself.
6. **Leave `meta` alone, except `meta.updatedAt`, which you MUST set to now (ISO 8601),
   using the same clock as your rows' `createdAt`/`updatedAt`.** It is the anchor of the
   mutable-clock clamp below: leave it stale and current-state or field `updatedAt`
   stamps can be rewound on load, letting an older entry win. Measurement/lab
   `createdAt` is not rewound. Never touch
   `meta.lamport`, `meta.eraseEpoch`, `meta.erasedAt`, or `meta.lastDeviceId`, they are
   the sync engine's clocks. Garbage there is clamped, reset to 0 or dropped on read, and
   a reset `eraseEpoch` makes the next merge discard your copy's rows that an erase listed,
   and, past an erase that listed nothing, every row but the measurements, lab values, screening
   tests and documents created at or after the other copy's `erasedAt` (`eraseEpoch` is what makes
   "delete all my data" stick). **Leave the top-level `erasedRows` alone too** (US-09
   AC23): it holds the root ids of the rows each erase removed (an id without its `#dup-…`,
   `#si`, `#core` or `#mv-…` suffix) and the epoch its claim starts from. Every reader and every merge drops
   a row whose root id is the root of a listed id (an older app lists a moved row under its
   own id), so a listed row never comes back, whoever writes it. A
   malformed list is dropped on read, which only makes the next merge stricter. Never
   reuse a listed id. `read_record` leaves the field out.
7. **Touch only the rows you added.** Do not reformat, re-sort, or normalise other rows.
   Updating a current-state row you legitimately own (a medication, supplement, or
   reminder preference) means setting that row's `updatedAt` to now and leaving its
   `lamport` exactly as you found it, or absent.
   An `externalId` (on a measurement, or on a lab value from Apple Health Records,
   `source: "health_records"`, US-72) identifies a reading within its source: leave it as you found it,
   and never write one on a row you add.
8. **Units.** `measurements[].value` is the SI canonical unit, kg, cm, mmHg. A core blood
   test's lab row carries its SI canonical `value` and `unit` string: `mmol/mol` for HbA1c,
   `mmol/L` for lipids, `g/L` for ApoB, `µmol/L` for creatinine, `ng/mL` for PSA, `nmol/L` for
   Lp(a); a core row in any other unit counts nowhere. Convert before you write. Lp(a) converts at the factor the app uses,
   2.5 nmol/L per mg/dL (0.25 per mg/L; the EAS 2022 interim factor), so your rows
   match the app's. **Lab values are SI at rest too, since
   2026-09-18 (US-21 phase 3).** Send `labValues[].value` and `unit` as the lab PRINTED
   them and let the record convert: a test in `lab-catalog.ts` is stored in that
   catalogue's canonical unit — reference bounds by the same factor — and a unit
   spelling the catalogue does not know for that test is REFUSED, naming the spellings
   it takes, rather than guessed from the number. A refusal can also be for the number
   under a spelling the test takes: a `cells/µL` count that is not a whole number, or
   not on the scale of its own printed range. A test the catalogue does not know has
   no SI definition, so it is stored exactly as reported. If you write the file
   yourself rather than through a tool, convert with the table in
   `health_roadmap_algorithm.md` §2 "Lab catalogue conversions"; a row already written
   in another unit is corrected on the next load (a `<id>#si` row, `correctsId` set, the
   old row `entered-in-error`), so leave old rows alone. You do not have to
   remember the list: `read_record` publishes a `units` map keyed by `metricType`, and
   `get_plan` one keyed by its own `inputs` field names. `get_plan.inputs` is SI
   canonical; `currentValues` is the same values converted to the record's `unitSystem`,
   so read `inputs` when you are computing and `currentValues` when you are quoting.
   `get_plan.medications.dosesAsSaved`, present only when needed, gives by `medicationKey` a dose
   saved in words that are not a known every-day dose ("80 mg weekly"). `dose` is then `null` for a listed statin, a listed SGLT2 inhibitor and oral semaglutide. A unit with a word outside a fixed list reads "80 (unit not listed)". A dose saved as more than one a day has no known daily dose for any medicine: `dose` is `null`, a saved metformin is left out of `medications` though the person takes it, and `dosesAsSaved` keeps the words ("40 mg bid") or reads "multiple doses per day". Ask for the total for one day; never work it out.
   `inputs.labEgfr` (mL/min/1.73m²) and `inputs.labEgfrDate` (YYYY-MM-DD) are set only
   when the plan's eGFR is the lab's printed one (US-07 AC7): the latest active lab `egfr`
   row, used when it is from the creatinine's day or later, or when no eGFR can be
   calculated (no birth year, no sex, a creatinine taken by a known minor, or a creatinine the
   plan excludes). `inputs.labEgfrOutdated`
   is `true` when a creatinine newer than that lab eGFR exists but the plan cannot use it
   (no sex, no birth year, taken by a known minor, printed as a limit, or above 2650 µmol/L): the lab eGFR still shows and still sets the protein
   target, but the plan gives no potassium advice from it (US-07 AC8). `inputs.creatinineDay`
   (YYYY-MM-DD) is the day of the creatinine the plan read: a calculated eGFR uses the age
   on that day, and there is none when they were a known minor on that day (US-07 AC7). So when
   the only creatinine was taken as a minor, and there is no lab eGFR, `profile.eGFR` is `null`
   with no field saying why: compare `inputs.creatinineDay` with `inputs.birthYear` (and
   `inputs.birthMonth`; with none, a minor until the year `birthYear + 19` begins), and tell the
   person the plan works out no eGFR from a test taken before 18 (with no birth month, from a
   test taken when they may have been under 18). All four are
   derived, never stored: write lab values, not these fields.
   One exception to "converted": LDL and ApoB, the lipids with a target line, print on
   the side of their line the plan grades them (US-07 AC5). A value within one display
   step of the line can differ from a plain conversion: one step up to the line when the
   plan grades it at or above, or one more decimal place when it grades it below.
   `get_plan`'s tool description in `mcp-tool-catalogue.ts` should say this too. It was held for
   OpenAI's review, which ended 2026-10-29; adding it is open work (an agent-contract change).
   **Blood pressure (US-02 AC8):** on any day, the active `systolic_bp` must be above the
   active `diastolic_bp`. A write that would leave it at or below is refused
   (`out-of-range`). To change both numbers one at a time, change the bottom number
   first when lowering them and the top number first when raising them. A day already
   inverted can be fixed one half at a time. The plan reads an inverted day as no blood
   pressure: `get_plan` leaves both halves out of `inputs`, and each blood pressure row in
   `currentValues` has `excluded: true` and an `excludedReason`. The plan's blood pressure is
   the newest complete reading, both halves from one day: halves from different days are never
   combined, and a day holding one half is no reading, so it is not in `currentValues` and
   `read_record` does not mark it `current`.
   **A blood pressure is both numbers (US-02 AC16, 2026-12-04).** No write may leave a day holding
   one active half where it held none: a half alone, on a day holding no other half, is refused
   (`invalid-value`, "A blood pressure needs both numbers."). Send both in one `add_measurement` call:
   `metricType: "systolic_bp"`, the top number as `value`, the bottom as `diastolic` (`--diastolic`
   in `edit-record add`). Adding the missing half of a day that holds one, correcting either half of
   a pair, and correcting the only half of an older day are accepted. Writing the file yourself,
   append both rows together.
9. **Timestamps are ISO 8601, and never in the future.** Measurement/lab `createdAt`
   and document `addedAt` are immutable content identity, so load keeps them as
   written. A future measurement/lab `createdAt` can take its day slot; agents must
   never write one. Load clamps mutable row and field `updatedAt` to the file's own
   last write (the later of normalized `meta.createdAt` and `meta.updatedAt`);
   Lamport counters are bounded separately. `recordedAt` is never clamped: it is
   the clinical date, and a future one
   still puts a value on a day that has not happened, that mistake is yours to avoid.
   `recordedAt` may be `YYYY-MM-DD` or a full timestamp, only the day is used for
   slotting.
10. **Use catalogue keys for `metricName`.** If the test is in
    `packages/health-core/src/lab-catalog.ts` (ferritin, tsh, alt, …), use that `key`.
    Matching happens on those keys. Catalogue spellings, aliases and
    underscore/space variants all converge on the catalogue key at merge time, so
    "Vitamin D", `vitamin_d` and "vitamin  d" land in one slot; only a name that is
    genuinely uncatalogued beyond that fold stays a separate row. A core blood test (LDL, HDL,
    HbA1c, creatinine and the rest) goes here too, with `core: true`, its key as `metricName`
    and its SI unit (rule 8); the file is then at least `schemaVersion` 3 (How to read, step 2).
    Weight, waist and blood pressure stay in `measurements`.
    A white-cell differential printed in % (and reticulocytes in %, NRBC per 100 WBC) is
    its own test: write it under the `_pct` key (`neutrophils_pct`, …, `nrbc_per_100_wbc`),
    never under the count's key, which holds the ×10⁹/L count (US-21 AC28).
11. **Deleting a document** means setting `deleted: true` on its row. A removed row comes
    straight back from any other device.
12. **`reminderOptIn.token` is a capability secret.** Leave it where it is; never copy it
    out of the file. So is every `token` in `reminderOptIn.tokens`, the rows of the
    record's other tokens (US-17 AC19).
13. **Never write `fieldStamps`** on `profile` or `screenings` (US-10 AC6). They say when
    each field was last written, so the merge can take each field's newest write
    instead of the newest whole object. To change a field by hand, change it, set that
    object's `updatedAt` to now, and leave its `lamport` as you found it, as rule 7
    says for a current-state row. The object's stamp then usually runs ahead of its
    field stamps, and the merge reads your edit as a write to every field of it, as it
    did before field stamps: a change another device made to a different field since
    you read the file can be undone. Not always. When a field stamp is as late as your
    `updatedAt` (a device whose clock runs ahead of yours wrote it, or the clock clamp
    on read brought the two level), the merge reads the field stamps instead, your
    field keeps its old stamp, and your edit can lose to another copy's value.
    `update_profile` stamps only the fields it changes, so for the fields it covers
    (sex, birth year, birth month, height) use it rather than a hand edit. To clear a
    field by hand, set it to `null`; never remove the key. A key that is absent, with
    no field stamp, reads as never written, so the next merge puts back another
    copy's value. `update_profile` cannot clear a field.

14. **A correction is exact.** A row correcting a limit (`correctsId` set) carries the
    number the user gave and no `comparator`; copying the old row and changing only
    `value` turns "> 60" corrected to 85 into "> 85". Write `comparator` only for a new
    result printed with <, >, ≤ or ≥, using the ASCII codes (`<=` for ≤, `>=` for ≥);
    anything else makes the row unreadable to the app. Moving a row to another day keeps
    its `comparator`. Older app builds (before 2026-11-02) do not know the field: they
    read the bound as an exact value; a correction of a limit one of them made carries the
    old symbol, and this app reads such a manual correction (`source: "manual_correction"`,
    a changed value) as exact, and every later move of it too, theirs or this app's. A lab
    row one of them moved kept its symbol; a core measurement one of them moved dropped it
    for good, so its bound stands as an exact value. The app does not repair that by itself.

Validate your result against the schema before you write it back.

## Caveats: read these before you automate anything

- **A write you make is now visible almost at once in an open browser tab** (US-34, 2026-09-02). The widget no longer waits for a timer: on Dropbox it holds a `list_folder/longpoll` open on the app folder and re-reads within about a second of your write; on Google Drive it walks the changes feed every 3 seconds. That is a reason to write the whole record in one go rather than in pieces, a half-finished sequence is on the user's screen while you are still writing it.
- **There is no lock and no version guard on a filesystem write.** The website writes
  with an optimistic-concurrency check; you do not have one. Read, modify, and write back
  promptly. Do not hold the file open across a long task, and do not write while the user
  has the app open in a browser tab.
- **The merge is not a cleanup pass, and it does not run on load.** Opening the app
  reads and normalises the file; nothing reconciles slots until the app writes, which
  needs a second device or a user edit. Two active rows in one slot therefore stay
  visible. When a merge does run it never deletes, a slot loser becomes
  `entered-in-error`, and an id reused with different content becomes two rows, the extra
  one quarantined under `<id>#dup-…`, but that is a safety net for concurrent devices,
  not a licence to write sloppily. Rule 3 is yours to enforce.
- **Malformed rows may be dropped, ignored, or have their clocks rewritten.** The app
  normalises an untrusted file on every read, a non-array where an array belongs becomes
  an empty array, out-of-range counters and mutable `updatedAt` stamps beyond the
    file's last-write anchor are clamped (see the timestamps rule), and a row missing fields the UI needs simply will not render. Beyond
  those clamps it does not repair rows, and it does not warn. A measurement or lab row
  whose `recordedAt` does not start with a real calendar day (`YYYY-MM-DD`) is removed
  at the next sync.
- **A row or profile field the app cannot read stays in the file, unshown** (US-65). A
  metric or medication key the app version does not know, or a wrong type on a field it
  reads (a string `value`, a string `heightCm`), is left exactly where it is: every
  version still merges, erases and corrects it, but the screens, `read_record` and
  `get_plan` skip it, the write tools never repeat its value, and the app shows a one-line
  count. Fix it by writing a corrected row. The hosted connector cannot repair a hidden
  profile field (its expected-value check can never match it): use the app or the stdio server.
- **Unknown fields survive at the top level and inside rows**: migrate and merge both
  spread what they do not recognise, so an older app will not strip something a newer
  one added. **`meta` is the exception:** `mergeFiles` rebuilds it from its five known
  fields, so anything else you put there is dropped at the next sync. Do not use this
  file to store your own state.
- **A file with a higher `schemaVersion` than the app understands is refused, not
  downgraded** (`SchemaTooNewError`). Never change `schemaVersion` yourself, with one
  exception: the first `core: true` row you add to a file below 3 sets it to 3 (How to read, step 2).
- **Loading the file can add lab rows you did not write, and it does not bump
  `schemaVersion`** (US-21 phase 3, 2026-09-18). A lab row stored in a unit that is not
  the catalogue's canonical one is CORRECTED on load: the app appends the converted row
  under the id `<id>#si` with `correctsId` set and flips the printed row to
  `entered-in-error`. The id is deterministic, so every device computes the same one and
  the copies merge into a single row; a second load changes nothing. Read the active row
  and leave the superseded one where it is. If you convert such a row yourself you will
  make a second, competing correction.
- **A thin plan is not a clean bill of health.** On a record holding no measurement at
  all, `get_plan` still returns `protein-target` (when sex is known), `exercise` and `sleep` — they rest on
  no value whatever — plus the screening, skin and supplement cards, which follow from
  sex and age alone, and `fiber`, which shows on every plan (Brad 2026-11-05), so it
  says nothing about the lipids: a lipid card's absence is not "lipids fine". Every other
  suggestion is conditional on a measurement the record holds, and `missingInputs`
  names the ones whose absence removed content.
- **The plan is built for adults** (US-07 AC6, 2026-10-14). When the birth year (and
  month, if given) shows a known age under 18, `get_plan` returns one card,
  `adults-only` ("This plan is built for adults"), and no other suggestion; its
  `profile.bmiCategory`, `profile.eGFR`, `profile.idealBodyWeightKg` and
  `profile.proteinTargetG` are `null`, and `due` is empty. The measured values stay. Do
  not grade such a person's values against adult targets or suggest medicines; point
  them to their doctor (the result's `instruction` says so). With no birth year, any
  medicine card gives way to one `add-birth-year` card ("Add your birth year") where the
  first stood. The other cards stay, but those that named a medicine say none:
  `apob-very-high` and `ldl-very-high` end "Discuss treatment…with your doctor." in
  place of their statin sentence, `bp-stage2` says "Discuss treatment with your doctor."
  in place of "Guidelines typically recommend medication at this level. Discuss it
  with your doctor.", `bp-stage1` and
  `bp-stage2` leave out their GLP-1 sentence, and the `lpa-elevated` checklist leaves
  out its "not started" medicine lines. Each card's `reason` is unchanged. When the plan holds the
  `adults-only` card, a `null` in those four profile fields means "withheld". In any
  other plan a `null` means the inputs are missing (no creatinine, no weight): read
  `missingInputs` for which.
- **The plan needs a height, not a sex** (US-07 AC8, 2026-10-31). A record with a height
  and no sex gets a plan without every part that needs sex: `profile.sex`,
  `profile.idealBodyWeightKg` and `profile.proteinTargetG` are `null`, there is no
  `protein-target` card, no calculated eGFR (a lab-printed eGFR still shows), no
  `hdl-low` card and no breast, cervical, prostate, endometrial or bone-density screening.
  `missingInputs` names `sex`, and `profile.needsSex` lists those parts in words (`[]` once sex
  is set). Do not work them out yourself or assume a sex; ask the user, then
  `update_profile`. A stored sex that is not `male` or `female` counts as none (the
  record is not changed). `due` keeps every reminder that does not depend on sex (blood
  tests, medication review, colorectal and lung screening); only the sexed screenings
  drop out. Only a missing or unusable height still fails, with a hint that asks
  for it.

## The hosted path (US-32 Phase 1)

Everything above describes an agent holding the FILE. There is a second way in: a
hosted MCP server at `https://mcp.drstanfield.com/mcp`, which a web ChatGPT or Claude
user connects once and then asks in words. It offers nine tools, `read_record`,
`get_plan`, `add_measurement`, `add_lab_values`, `correct_value`, `update_profile`,
`report_feedback`, `import_documents`, `file_results`,
over the user's own Dropbox or Google Drive folder, and it enforces the rules above in
code rather than asking you to keep them. Two ways a lab file comes in (US-35, US-36).

Gemini is a client the server can accept, off by default; pending one live confirmation (US-32
AC59-AC65, 2026-11-23). Brad turns it on with the server's `MCP_GEMINI=on` (docs/deploy-runbook.md
§ Environment variables). Gemini → Settings → Connected apps → add a custom app → `https://mcp.drstanfield.com/mcp`,
client id and secret left blank.

The cross-account check comes first. Account A starts the connect and copies the authorize URL.
Open that URL in a browser signed into Google account B, and once more signed out, and approve
it there. A's Gemini must NOT end up connected. If it does, switch `MCP_GEMINI` off: the consent
screen needs something account-specific before any wider use.

To verify the rest, a US tester connects once while someone watches
`fly logs -a <the hosted MCP app>` (name: docs/deploy-runbook.md) for `/mcp/register` and an
`authorize refused` line (host only), and counts `mcp_authorize_shown`, `mcp_connect` and
`mcp_connect_failed` rows with `client = gemini`, plus `mcp_authorize_refused` rows with
`reason = register-redirect` (`detail` `gemini-like` means Gemini sent a shape we do not accept).
Each such refusal also writes one `[mcp] gemini-like registration refused:` line, read with
`fly logs -a health-tool-edu`: the reason, the redirect count, and each redirect's shape in
allow-listed words and lengths only (US-32 AC66). It shares the refusal allowance: one line per
caller address per minute, so a refusal of another kind from the same address in that minute
can use the allowance up and the line never appears.
`file_results` is the chat route: you drop a file into ChatGPT or Claude, on any device
and on either cloud, and your assistant reads it itself; the file never reaches our
server. Only the values it read do, in memory for one request, and they are written to
your own folder, never kept by us. The server checks every row it sends: the printed
name must agree with the metric it claims ("Lipoprotein(a)" cannot be filed as ApoB), the
unit must be one the metric is measured in, the value must sit inside the app's own
range, and a value that looks like a unit swap comes back as a question. `import_documents`
is the folder route: it reads lab PDFs or images (or a ZIP of them; 5 MB per file, 20 MB
per ZIP, 30 files a day; no HEIC) from the root of the Dropbox app folder and proposes
values for you to accept, in the record's own unit system. A file inside a ZIP is named
`<zip>/<path inside it>` (`labs.zip/2026/results.pdf`), as the website's upload names it, in
`files`, in a `fileDates` answer and on the filed document; `fileNames` names the ZIP itself.
It writes nothing to the record until the user confirms; the candidates wait in a pending file in the user's own
folder (`imports/pending-<id>.json`), and the receipt naming it expires after an hour. Those files are sent to
Anthropic's API for extraction, under our key, at the extract step and before the user
confirms anything. We keep none of them. Anthropic's [commercial
terms](https://www.anthropic.com/legal/commercial-terms) say "Anthropic may not train
models on Customer Content from Services", and their privacy centre says API inputs and
outputs are automatically deleted within 30 days of receipt or generation, kept longer
only to enforce their usage policy or comply with the law ([how long do you store my
organization's data](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)).
Zero data retention is a separate arrangement for eligible customers; we do not have
one. Nothing else here reaches a model we run. Google Drive's folder cannot be read that way (`drive.file`
scope), so on Drive the chat route and the website upload are the ways in. Drop files in
the Dropbox folder and the next time you ask your assistant anything about your record
it offers them ("2 files in your folder are not in your record"); nothing runs while you
are away, and nothing updates itself. A file it cannot read comes back
with a `hint` in plain words (the type, the size limit, the day's quota, a missing date
, answered with `fileDates: [{ file, date }]`). A report it read only in part carries `droppedValues` (how many values it left out) and a `hint` to relay, since once filed it dedups as already imported (US-12 AC8, 2026-10-13). `next` says what to do with what it found.
Three tools are permanent — `correct_value`, `update_profile`, `report_feedback` — and on
the hosted server they take two calls: a proposal with a `confirm` receipt, then the same
call with it after your yes, carrying your words as `approval`, quoted. An import's
`commit` carries `approval` the same way. Both wait 10 seconds: a confirm or a commit sent
less than 10 seconds after its receipt was handed back is refused, says how many seconds are left and when it can be used, and writes nothing. The server holds those words for one request
and never stores or logs them (the mechanism and its limits: docs/mcp-architecture.md §3).
A catalogued lab test past its plausible range (`LAB_PLAUSIBLE_RANGES`, US-21 AC26:
glucose 5.5 mg/dL is 0.31 mmol/L) is refused as a typing or unit slip on every write:
`add_lab_values` (the whole call, nothing written), `correct_value`, and `file_results` and
`import_documents`, which list the row as not filed. Ask the user to check the number and
its unit; never re-send it in another unit.
Some refusals name the way on. `add_measurement`, `add_lab_values` and `correct_value` save exact
numbers only: send a result printed "> 60" with `file_results`, 60 as `value` and `>` as `comparator`,
never 60 alone. Once a file is filed, a second page with the same file name and date is not saved:
send it under a different name (a number in brackets is not different). When the server's shared daily file limit
runs out, the hint says it is not the user's own 30 files.
Every tool declares an `outputSchema` and answers with `structuredContent` beside the
text: the same answer typed, so a row id is read, not parsed out of a sentence. A refusal
carries none, it is an error result.
A value the text quotes comes with its unit, when it has one, and its sign when it is a limit. A correction gives old then
new ("Corrected ldl 3.1 → 3.4 mmol/L"), and so does a value an import replaces. An import also names
each accepted value it did not file because the record holds a different one that day, and says how to
go on. Read these lines to the user: they are the check on what was saved.

A command-line assistant can connect to the same server: `claude mcp add --transport http
drstanfield https://mcp.drstanfield.com/mcp`, or `gemini mcp add -s user --transport http
drstanfield https://mcp.drstanfield.com/mcp`. Either opens a browser once for the consent
screen and your cloud provider, then holds the token itself.

Both backends are available: the consent screen offers Dropbox and Google Drive, and the
choice is sealed into the token. Drive has no conditional write, so both the app and the
server re-check the file version immediately before each save and verify every row after
it, retrying on a conflict; concurrent writers there are durable-by-retry, not serialised.
A user revokes a Drive connection at
`myaccount.google.com/connections`, a Dropbox one at `dropbox.com/account/connected_apps`.

Six things differ from the local path, and they are differences you will hit:

- **`correct_value` requires `expectedValue`**: the number you believe the row holds
  right now. It is optional locally. A mismatch refuses the call and writes nothing, so
  read the record immediately before correcting.
- **`update_profile` requires `expected` for every field it CHANGES**: the value you
  believe the record holds now. Narrowed 2026-09-16: a field the record does not hold
  yet is an ADD and needs no claim — there is no earlier value to protect, and demanding
  one only forced a `read_record` before a user could say how tall they are. Optional
  locally, for the same reason. A profile field is not append-only: there is no superseded copy to
  read back, so the claim is what stands between a stale read and a wrong plan. A profile
  change costs the same as a correction.
- **A row older than 90 days cannot be corrected there.** Corrections fix recent
  mistakes; older history is out of reach and the user changes it in the app.
- **Writes are budgeted, and a correction or a profile change costs five adds.** Reads are never budgeted.
  When the budget runs out the refusal says so and reading still works. `add_lab_values`
  also carries its own per-call cap of 50 rows, regardless of budget. One import commit can
  replace at most 11 values: with more it is refused, and the same receipt takes a smaller commit. Files read and other changes
  use the same budget. The values left over go to `file_results`, not `correct_value`.
- **A record whose `schemaVersion` is newer than the server understands is out of reach
  entirely: reads refuse too**, because the record is migrated before any tool sees it. On
  Google Drive, a newer copy beside readable ones does not block reads: they load merged, and
  saves refuse until the app is updated (US-10 AC4a).
- **Provider calls time out and surface as "did not answer".** A cloud provider that
  accepts the connection and then goes quiet fails the call rather than hanging it.
  Reading and saving a record gets 30 s; a larger upload gets proportionally longer, so
  a slow uplink is not cut off mid-send. Browsers without the timeout API run unbounded.
  A read that times out wrote nothing; ask again. A save or upload that times out after
  it was sent may have landed, and the reply says so: read the record again before
  trying it a second time.

Trust model, revocation, and the residual risks we accepted knowingly:
[mcp-architecture.md](mcp-architecture.md). The short version: your record still lives
only in your cloud storage; to answer one call our server unseals the cloud credential
your assistant holds, opens your folder with it, and holds the record in server memory
for the length of that request, storing none of it; and you cancel the whole thing at
your provider's connected-apps settings, which also disconnects the website from the
folder, because both providers scope the folder to the app, not to the surface.

**The version with no server of ours in it.** Everything above the "hosted path" heading
is that version: `tools/mcp-server.ts` over stdio, or the CLI, running on the user's own
machine against the user's own file. Same tool layer, same rules, no credential of ours
to unseal and no request to us at all. Anyone who does not want a server reading their
record in memory should run that instead
([guides/connect-claude-desktop.md](guides/connect-claude-desktop.md)). The one thing it
cannot do is `import_documents`, which needs a model and a network it does not have.

## No telemetry

Reading or writing this file DIRECTLY contacts none of our servers, no sync endpoint,
no analytics hook on the file, by design. We cannot see that you did this, and we do not
want to. The hosted path above is the one exception, and it is one by construction: it
is a request to our server, so we see that a call happened, and we count it. What the
counts hold: per call, which tool ran, which assistant asked, and whether it worked; per
connection, which assistant and which provider; per import, the route, the phase and a
file-count bucket. Never the values, never a metric name, never anything that says
which person it was. With very few users, a timestamped row is still a thin activity
log of somebody; it just cannot say what they measured.
