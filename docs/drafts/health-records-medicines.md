# Medicines from Health Records

[US-78](../user-stories.md#us-78--i-see-all-my-medicines-from-health-records-and-choose-what-goes-into-my-plan) · Design, 14 December 2026. Record readers and engine held for integration.

A provider can send an order, a statement of use and a supply for the same medicine.
Show all three. Only the person can say which medicine they take. Keep that answer
separate so an overnight read cannot change the plan.

D1 and D4 cover the full list and directions. D2 covers the person's choice.
D3 limits recognition to approved entries. D5 covers stops and withdrawals.
D6 covers background reads and the quiet invitation. The owner's 14 December
rulings cover names (R1), PCSK9 (R2), semaglutide (R3), privacy (R4),
metformin (R5), strength (R6) and no AI matching in 0.7 (R7).

## The record (AC1 to AC5, AC14, AC19)

Use `medication` in code and “medicine” in sentences ([G26](../glossary.md)).
In [health-core](../../packages/health-core/src/roadmap-file.ts), `FileMedication`
holds a class answer. It has no FHIR status. [Merge](../../packages/health-core/src/merge.ts)
keeps the last write per `medicationKey`. The append-only `medicationHistory`
log unions by id and content. Keep both rules. Neither can represent several
prescriptions for the same class.

Add two append-only arrays. One holds provider versions. The other remembers
what the person has dealt with, without changing a provider row.

```ts
type Coding = { system: string | null, code: string | null, display: string | null }
type Detail = { path: string, value: string | number | boolean }

interface FileMedicationRecord {
  id: string
  createdAt: string
  source: 'health_records'
  status: 'active' | 'entered-in-error'
  correctsId: string | null
  externalId: string
  sourceId: string
  resourceType: 'MedicationStatement' | 'MedicationRequest' | 'MedicationOrder' | 'MedicationDispense'
  fhirId: string
  fhirVersion: string
  lastUpdated: string | null
  versionId: string | null
  displayName: string | null
  codes: Coding[]
  providerStatus: string | null
  dates: Detail[]
  directions: Detail[]
  qualifiers: Detail[]
}

interface FileMedicationDecision {
  id: string
  createdAt: string
  externalId: string
  medicationKey: string
  action: 'confirmed' | 'kept' | 'stopped' | 'dismissed' | 'removed'
}

interface AddedFields {
  medicationRecords: FileMedicationRecord[]
  medicationDecisions: FileMedicationDecision[]
}
```

`Detail` keeps the indexed FHIR field path and its original scalar. For example,
`dosage[0].text` keeps “twice daily” and `dosage[0].timing.repeat.frequency`
keeps its number. Keep every instruction, including units, periods, ranges,
strength numerator and denominator, and conditional doses. Keep date strings
with offsets and original precision. Qualifiers hold negation, intent and route.
Accept only the paths below. Keep provider text as plain text. Never save the
whole resource, patient, prescriber or institution name.

### Schema and readers (AC5, AC18 to AC21)

In [the file schema](../health-roadmap-file.schema.json) add both optional arrays.
Define their items as above. Require every item field, including nullable ones.
Allow extra keys as elsewhere. Admit 5 in the root enum and the existing
erase list, token and core row rules. Allow 4 and 5 for screening history.
In `allOf`, require 5 if either new array has at least one row, even an error.
Test each array alone, both together and all earlier floors.

Default absent arrays to empty at creation and migration. Validate both.
Register both as `appended`. Include both creation times in `ROW_STAMPS`,
`CREATED_STAMPS` and `migrate.ts`'s `recoveredClock`. Test each as the only
valid clock. Use `recordSchemaVersion` on writes. Empty arrays add no floor.
Ordinary writes preserve the version. Delete all my data builds a fresh
empty file with the erase list stamp **2**, even from 5. Test this beside
`buildErasedFile` in `schema-version.test.ts` against `erase.ts`.

In the same PR, remove both keys explicitly before the rest spread in
`mcp-read-tools.ts`'s `redactRecord`. Test every connector answer and chat
request with distinct markers in both arrays. Neither keys nor values leave
through those paths. Test unrelated edits, conflicts and rereads on the
website, CLI and hosted and local connector writers. Check version 4 readers
refuse 5 with `SchemaTooNewError`. See the release order below.

## Identity, corrections and erase (AC2 to AC5)

Follow [the lab importer](../../packages/health-core/src/health-records-import.ts)
for source scope. Encode tuples as canonical JSON, with explicit nulls and
stable field order. Identity is `[sourceId, resourceType, fhirId]`. Version is
`[lastUpdated, versionId, content]`. Content includes FHIR version, provider
status, display, codings, dates, directions and qualifiers. Sort object keys,
preserve instruction order. Use a digest of the pair as `externalId` to avoid copying directions into decisions. Never key
on a HealthKit sample UUID, name, class, date or import time.

1. Deduplicate exact versions across the whole record, including errors. Give
   a new row an opaque id derived from a namespaced digest of erase epoch and
   external id. Two phones in one epoch agree. A deliberate fresh read after
   deletion can create a new root. Never put provider text in `erasedRows`.
2. Compare valid `meta.lastUpdated` instants. Where both lack them, compare
   whole-number `meta.versionId` values as integers. For two versions, a lone timestamp, opaque
   ids without dates or equal stamps with different content leave order unclear.
   Do not break a tie by arrival. Keep unresolved contenders under Past with
   “Order unclear”. Withhold their choices until one version succeeds all others.
3. Append each unseen version. Link a proven replacement to the known predecessor
   with `correctsId`, else null. Mark superseded versions `entered-in-error`,
   including an older version first seen late. Never rewrite a link on replay.
   A stopped version is a valid record of a stop. A provider `entered-in-error`
   is itself born in error. Keep it as withdrawal evidence even without a name.
   Show that latest withdrawal under Past, using a prior name for context if
   available. Never treat a missing sample or HealthKit deletion as a stop.
4. In merge, union by (id, content). Include external id and all immutable
   provider fields in the signature. Exclude file status, `createdAt` and
   `correctsId`. OR the error flags permanently. Keep the later creation
   time and the smallest non-null link independently. Two phones importing
   the same version in one epoch produce one row even with different links.
   Preserve every surviving id. Quarantine distinct content under a reused
   id as in `merge-rows.ts`, retaining the base id. Union decisions by id
   and content with `unionLog`. Only class writes decide the plan.
5. Only the importer and view collapse copies by `externalId`, OR their errors
   and compute supersession per resource identity across all versions.
   The importer marks older rows as in step 3. The view derives this even
   immediately after sync. Ignore dangling links. Merge never chooses a
   winner by provider identity or marks a row superseded.

`roadmap-doc.ts` collects every appended id in `rowIds`. After writing,
`sync-manager.ts`'s `verifyAfterWrite` checks that the reread contains each
expected id. Test two ids for one external version in both save orders.
Both remain, so deduplication cannot cause a missing-id refusal.

For fixed roots and epoch, union, minimum and error OR are associative.
Union erase lists first. Apply `withoutListed` to both inputs and on migration.
For fixed listed roots this filter distributes over union. Test the whole
file in both groupings and every order of three copies with partial erase
lists, concurrent imports, withdrawals and reconnects. Require agreement
before enabling writes. Never clear an error to make a test pass.

Keep US-09 AC23's epoch gate. The higher epoch wins. Rescue unlisted rows from
the lower epoch if the list covers every missed erase. Otherwise rescue only
decisions created at or after `erasedAt`, none without a valid cut-off.
Provider rows are not rescued by time: one id can hold two import times, so
they are dropped there and read again from the source. A phone offline during deletion
can still contribute unseen rows. First connection can do the same. US-72 AC10
describes those limits. A listed root must never return.

## What the provider sent (AC1 to AC8)

The repo demonstrates the lab envelope, source scope and FHIR metadata.
It does not establish which medicine resources Apple delivers. Each row below
is a parser proposal. Check the actual version, paths, statuses and sample
coverage before enabling it. Use synthetic fixtures in the repo.

| FHIR | Resource | Dates and qualifications | Instructions | Evidence |
|---|---|---|---|---|
| DSTU2 | MedicationStatement | effectiveDateTime, effectivePeriod.start/end, dateAsserted, wasNotTaken | dosage[].text, quantityQuantity, quantityRange, timing, route, asNeeded[x] | from general knowledge, verify on a device |
| R4 | MedicationStatement | effectiveDateTime, effectivePeriod.start/end, dateAsserted | dosage[].text, doseAndRate[].dose[x], timing, route, asNeeded[x] | from general knowledge, verify on a device |
| DSTU2 | MedicationOrder | dateWritten, dateEnded, dispenseRequest.validityPeriod | dosageInstruction[].text, dose[x], timing, route, asNeeded[x] | from general knowledge, verify on a device |
| R4 | MedicationRequest | authoredOn, dispenseRequest.validityPeriod, intent, doNotPerform | dosageInstruction[].text, doseAndRate[].dose[x], timing, route, asNeeded[x] | from general knowledge, verify on a device |
| DSTU2 | MedicationDispense | whenHandedOver, whenPrepared | dosageInstruction[].text, dose[x], timing, route, asNeeded[x] | from general knowledge, verify on a device |
| R4 | MedicationDispense | whenHandedOver, whenPrepared | dosageInstruction[].text, doseAndRate[].dose[x], timing, route, asNeeded[x] | from general knowledge, verify on a device |

Shared medicine paths (from general knowledge, verify on a device) include
`medicationCodeableConcept.text`, every `coding[].{system,code,display}` and
`medicationReference.display`. Resolve only a unique local `#id` in `contained`
to `Medication.code`. Check DSTU2 `product.ingredient[].amount` and R4
`ingredient[].strength` there. Never fetch a reference. Keep an unresolved
display or “Not supplied”. Read `status` separately from the file flag.
Keep `timing.repeat` frequency, period and units (check `periodUnits` versus
`periodUnit`), bounds and timing text. Keep quantity value, comparator, unit,
system and code. Never turn the amount dispensed into the dose.

Parse the envelope and JSON once with Zod in health-core. Check type and
version against the envelope. Count unreadable JSON, unsupported combinations
and missing identities as unread. Keep identifiable sparse rows, including
unknown codes and missing dates. Never substitute the download date. Keep up to 64 items per detail array and count excess items.
Keep taking offers from readable orders. An unread resource could be a current
order, so withhold only stop questions until a full read leaves nothing unread.
After saving a full or incremental automatic read, advance the anchor even if
some resources were unread. A clean incremental read cannot clear an earlier gap.

## One list on both clients (AC6 to AC9)

Build the view in health-core. For each identity take the latest version,
including a withdrawal. Show provider `active` under Current unless negated,
expired or unresolved. Put the rest under Past with the actual status and any
uncertainty. Show “Prescription”, “Reported” or “Supplied” and a plain status such as “On hold” or “Status not given”.
Label dates “Prescribed”, “Ended”, “Supplied”, “Prepared”, “From”, “Until”, “Recorded”, “Valid from” or “Valid until”. Show “2 Dec 2026”, “Dec 2026” or “2026” at the supplied precision. Keep all dates in the detail.
Show “Not supplied” when absent. The list describes what the provider sent.
An active prescription is no proof of use. A completed supply is no proof of a stop.

Within each section group by the exact sorted set of complete system and code
pairs. With none, use the exact non-empty display name. With neither, use
identity. Tag each kind of key. Show each resource type, name, dose, instructions,
status and date on its own line within the group. Never merge identities or
transfer a stop between them. Different codes can leave two groups for the
same medicine. Two identical labels can share a heading without sharing an answer.
Keep the section readable when disconnected or unsupported. Hide empty groups.
On both clients, hide the card when the record has no provider medicines.

## Recognition (AC8, AC22)

Use `HEALTH_RECORDS_MEDICATIONS` beside the lab importer. In 0.7 match only
owner-approved generic or brand names inside the provider medicine name.
Ignore case. Each end must touch a string end or a non-letter (Unicode combining marks count as letters).
Test “ATORVASTATIN 20”, “(atorvastatin)” and “atorvastatin20”. Reject
“xatorvastatin”, “atorvastatins” and “éatorvastatin”. No word inside
another word. No code matching, suffix guessing, catalogue, remote lookup
or AI. Test unknown codes, code-only rows and conflicting names.

Only an active order to take a medicine can start a taking offer. Check
eligibility before matching. Verify these fields and values on a device.

| Version (verify) | Exclude from taking offers |
|---|---|
| DSTU2 | MedicationStatement.wasNotTaken true. Require active status for MedicationOrder. Neither has R4 request intent. |
| R4 | MedicationStatement.status `not-taken`. MedicationRequest.doNotPerform true or intent other than `order`, including `proposal`, `plan`, missing or unknown. |
| Both | A statement or dispense alone, a negated record, unclear evidence or anything outside Current. |

Apply these exclusions as whole words anywhere in the name.
Ignore case when checking “no”, “not”, “never”, “avoid”, “hold”, “held”, “stop”, “stopped”, “discontinue”,
“discontinued”, “allergy”, “allergies”, “allergic”, “intolerant”. Test each
and each field above. Keep excluded rows visible. Name text alone never
triggers a stop.

Match approved combinations and brands before single ingredients. Consume
their words once. Recognise approved ingredient pairs in either order even
with strengths between. Coalesce agreeing brand and generic hits. Withhold
unresolved conflicts and combinations with an unapproved ingredient. Split on plus, “and”, “with”,
ingredient slashes, commas and hyphens between letters. Keep extended-release, delayed-release and film-coated intact.

* Bempedoic acid + ezetimibe or Nexlizet gives one combination answer.
* Ezetimibe + simvastatin or Vytorin gives two separate offers.
* An approved SGLT2 inhibitor + metformin gives just the SGLT2 offer.
* All combinations leave doses blank. Never offer their components again.
* Evolocumab, alirocumab and inclisiran each give PCSK9 `yes`, without dose.
* Use an approved form-specific brand or explicit route or form word for
  semaglutide (“injection”, “pen”, “subcutaneous”, “oral”, “tablet”). If missing
  or conflicting across the name, coding displays and route, ask “Injection or tablet?” before choosing a target.
  Ozempic or Wegovy alone means injection. Test both answers and Back. Never select a form by strength.

### Approved names (owner approved 2026-12-14)

Match by name only. [Sheet choices](../../packages/health-core/src/record-medicine-rows.ts)
store ezetimibe by name. Never match yes, other, negative or escalation answers.

| Class key | Option identifier | Generic | US brands |
|---|---|---|---|
| statin | atorvastatin | atorvastatin | Lipitor |
| statin | pitavastatin | pitavastatin | Livalo, Zypitamag |
| statin | pravastatin | pravastatin | Pravachol |
| statin | rosuvastatin | rosuvastatin | Crestor, Ezallor Sprinkle |
| statin | simvastatin | simvastatin | Zocor, FloLipid |
| ezetimibe | ezetimibe | ezetimibe | Zetia |
| ezetimibe + statin | ezetimibe + simvastatin | ezetimibe + simvastatin | Vytorin |
| bempedoic_acid | bempedoic_acid | bempedoic acid | Nexletol |
| bempedoic_acid | bempedoic_acid_ezetimibe | bempedoic acid + ezetimibe | Nexlizet |
| pcsk9i | yes | evolocumab | Repatha |
| pcsk9i | yes | alirocumab | Praluent |
| pcsk9i | yes | inclisiran | Leqvio |
| glp1 | tirzepatide | tirzepatide | Mounjaro, Zepbound |
| glp1 | semaglutide_injection | semaglutide | Ozempic, Wegovy |
| glp1 | semaglutide_oral | semaglutide | Rybelsus |
| glp1 | dulaglutide | dulaglutide | Trulicity |
| sglt2i | empagliflozin | empagliflozin | Jardiance |
| sglt2i | dapagliflozin | dapagliflozin | Farxiga |
| sglt2i | canagliflozin | canagliflozin | Invokana |

**List only.** Metformin stays visible with its directions. No iPhone plan
choice or stop question for it in 0.6.1.

## What the person decides (AC9 to AC14, AC23)

Count distinct targets in “N medicines to review”. Show names, directions and existing answers.
Choose “I take this” or “I don't take this” (dismiss). Nest form and dose under the first. Leave unanswered offers pending.
Require at least one response and at most one plan answer per class. Never choose by newest prescription across identities.
A taking offer defers the class stop question. Confirmation replaces the answer. Dismissal can reveal the stop on refresh. Leave competing choices pending unless dismissed.

Skip “taking” if the plan already names the same drug and form and doses
agree where both are known. Compare PCSK9 at class level. Apply this across
sources and refill ids. For decided medicines compare consecutive resolved
states across renewals. Only a change of drug, form, offered dose (including
to or from blank) or the medicine leaving or returning to Current across identities is material.
Retiring an order while an equivalent order remains current does not reopen a decision. Neither does a completed supply or expiry alone.
Ignore changes to ids, metadata, renewal dates or wording alone. Recompute after sync. Test the same drug
with no known dose, a matching dose and a different offered dose. Test
saving one Vytorin choice while leaving the other pending.

Ask about an explicit stop or withdrawal only for a matching current plan
answer, even a typed one. Use the same identity's prior recognised drug
for a sparse withdrawal. Require no current active record for that drug
across all sources. For a class-only answer check the whole class and ask
by class. For a stop or withdrawal with a time, ask only if it is strictly
after the plan answer's `updatedAt`. For a date-only stop, ask from that day
if the answer was saved on or before it, using the person's local day.
On the same day the order is uncertain, so asking is the safer choice.
R4 stopped orders carry no end date. Only a source with a dated end can establish a stop.
Test active siblings, older, equal, missing and later dates, expiry, completed supplies and silence.
“Yes” keeps
the answer. “No” requires Save and writes the existing not-taking value.

```ts
type Review =
  | { kind: 'empty' }
  | { kind: 'pending', offers: Offer[] }
  | { kind: 'reviewing', draft: Draft, problem?: 'invalid' }
  | { kind: 'saving', draft: Draft, requestId: string }
  | { kind: 'failed', draft: Draft, reason: 'stale' | 'save' }
  | { kind: 'saved', remaining: Offer[] }

type Choice =
  | { kind: 'untouched' }
  | { kind: 'chooseForm' }
  | { kind: 'taking', dose: DoseChoice }
  | { kind: 'keep' }
  | { kind: 'stop' }
  | { kind: 'dismiss' }
type DoseChoice =
  | { kind: 'unconfirmed' }
  | { kind: 'confirmed', answer: MedicineAnswer }
  | { kind: 'notAsked' }
```

One pure `transition(state, event)` drives the row and sheet. No side flags.
An offer carries its version keys and class snapshot. A draft adds choices,
record identity and erase epoch. Open pending into reviewing. Back restores
pending. Save claims one request and holds edits and dismissal. Ignore late
completions. Invalid choices keep the draft open with a problem. After a save error ignore refresh until retry or Back. A stale answer requires
a fresh comparison and confirmation. Success returns via saved to pending or
empty. An erase clears the draft in every case. Table-test each event in each state.

### Dose examples and tests (AC6, AC11)

Always show the provider's dose and directions as sent on the list row.
For the plan use [the six classes](../../packages/health-core/src/record-medicine-rows.ts).
Offer strength only if all these checks pass.

1. One ingredient and one clear mg strength in the name. No range, volume,
   per-dose denominator, concentration, mg/mL, pen or vial.
2. The class takes a dose and lists that exact value for that drug.
   Never round. Never offer a dose for PCSK9 or any GLP-1, including tablets.
3. Directions are absent or consistent with one unit once per usual interval
   for that drug. Reject unclear or conflicting instructions, “2 tablets”,
   “half”, “twice daily”, “weekly” and “every other day”, even in the name. Never calculate a total.
   Show patient and additional instructions, maximum dose per period, method and site. Any of these blocks a dose unless it is affirmative once-daily free text.

Label an offer “Strength from your record: confirm your dose”. Never pre-confirm
even a fixed dose. Otherwise leave the dose blank. Show “Tablet strength {n} mg”
for each clear tablet strength as information only. Keep other forms in their
original units. Let the person pick a listed dose or “Not sure” where a dose
applies. Never default to `doses[0]`. Test these names assuming approved matches.

| Provider name | Directions | Plan offer |
|---|---|---|
| Bempedoic acid 180 mg + ezetimibe 10 mg tablet | One daily | One combination, blank dose |
| Ezetimibe 10 mg + simvastatin 20 mg tablet | One daily | Two offers, both doses blank |
| Empagliflozin 5 mg + metformin 500 mg tablet | One daily | Empagliflozin only, blank dose |
| Ozempic semaglutide 2 mg/3 mL injection pen | Weekly | Injection, blank dose |
| Wegovy semaglutide 2.4 mg/0.75 mL injection pen | Weekly | Injection, blank dose |
| Semaglutide 1 mg/dose subcutaneous pen | Weekly | Injection, blank dose |
| Semaglutide 7 mg tablet | One daily | Tablet, blank dose |
| Atorvastatin 20 mg tablet | 2 tablets daily | Atorvastatin, blank dose |
| Rosuvastatin 10 mg tablet | Half a tablet daily | Rosuvastatin, blank dose |
| Evolocumab 140 mg/mL pen | None supplied | PCSK9 yes, no dose |
| Atorvastatin 20 MG Oral Tablet | None supplied | Atorvastatin, confirm 20 mg |
| Lipitor | None supplied | Atorvastatin, blank dose |
| Atorvastatin 15 mg tablet | One daily | Atorvastatin, blank dose |

Also test ranges, unclear or conflicting directions, vials, twice daily,
alternate days, a fixed dose, an unknown dose and a missing strength.

### Save

`recordMedicineWrite` stores ezetimibe by name. Keep directions on the
provider row alone.

In one ordered save, re-read the record. Check identity, epoch, versions,
outstanding decisions and every affected answer including reset fields.
Validate the entire draft before applying it to a working copy. Pass each
confirmed write through `saveRecordMedication`. It skips an identical answer,
resets an answered escalation where required and calls `upsertMedication`.
That function classifies a meaningful change before appending history.
Commit the file once with one decision per resolved target and version.
Never give provider dates to history. On failure publish no partial changes.

Dismiss or remove a proposal without touching the plan. Back and untouched
items leave no decision. When someone removes an accepted answer, retain
the original decision. Suppress that target and version on every device.
Test dismissal, removal and untouched choices across devices and refill ids.

## iPhone reads and bridge (AC15 to AC18, AC24)

Follow [US-72](../user-stories.md) AC1, AC10, AC14, AC19 and AC20.
`HealthKitClient` checks `supportsHealthRecords()` and asks only for read
access to the additional clinical type `.medicationRecord`. Verify that type
and delivery on a device. Use the existing Connect request. For existing
connections check `statusForAuthorizationRequest` for `.shouldRequest`
in the foreground. Remember the ask separately on this phone, including a
closed sheet. Share a pending request with a tap. Never ask on a wake.

Use an anchored query alongside lab results. Register observer and background
delivery when connected. Refresh on unlock and foreground too. Serialise
medicine queries. A locked read waits. An empty first read may mean hidden
refusal. Keep no first anchor until data arrives. An empty incremental read
advances the existing anchor. For nonempty batches wait for the ordered record
save to succeed. Give medicines their own engine rules version and anchor.
Reread from the start when parsing coverage grows. Recompute matches from
stored rows when only the table changes. Extend `AppleHealthSync.noAccess`
to also require `memory.medicationRecordsAnchor == nil`. Test that a medicine
anchor alone on a connected phone rules out “Not connected”.

Amend the lab-only wording in Add medical records > Apple Health, Settings >
Health Records and onboarding. Both routes open the same page. Put “Import
medicines” directly below “Import lab results”. A tap asks only for medicines
if needed and reads from the start without touching either anchor or observers.
Join repeated taps. Keep US-72 AC20's single operation through navigation. Announce
success, failure or lock, nothing found, already present or nothing new, in
that order. Offer retry on failure or empty reads. Never infer permission denial.
A lab tap still reads only labs.

Guard the connection generation and erase count across the permission sheet.
Capture the record identity and erase epoch after the sheet, before reading.
Recheck inside the ordered save and before publishing its result. Drop stale
work and clear visible outcomes on disconnect or erase. On first opening a
record mark the existing erase seen. A later remote erase disconnects like a
local one. Only a deliberate Connect or fresh tap can read again. Never delete
provider resources from Apple Health.

Swift sends `{sourceId, resourceType, fhirVersion, json}[]` or the draft.
It never parses FHIR or pushes a proposed file into a cloud session.
Follow `uploadSaveJson` in `ios/engine/contract-optional-doors.ts` for two
optional doors, import and choice save (AC24). Use RecordStore's ordered
queue. Bind to the open session and erase identity. Run each edit against
the live session file at commit time. Use `cloud.ts`'s `commit` path, phone
copy and pending marker first, then `at.session.edit`. Refuse a changed
session or erase. Without a cloud session, edit the phone record. Return the saved record
and outcome, including new, repeat and unread counts for import.

Keep view, rules and all new types behind optional doors. Missing doors leave
file, anchor and rules unchanged. Regenerate `bridge-optional.json` and clients.
`contract-json.ts` omits optional doors. Test byte equality of `bridge-contract.json`
and the unchanged bridge id (first 16 SHA-256 hex characters).

## Risks and checks

| Risk | How to catch it |
|---|---|
| Wrong plan | Compare confirmed writes and history with typed answers. Reject stale drafts, conflicting matches and unconfirmed doses. Prove background reads leave both plan arrays unchanged. |
| Duplicates | Replay the same batch on two phones. Expect one visible copy per version and one choice per target. Keep separate sources and supplies visible. |
| Return after erase | Race deletion with reads and Save. Check root lists, both epoch paths and the merge permutations above before enabling writes. |
| Stale active medicine | Deliver a withdrawal first, then a stale active copy, then a proven reinstatement. Try missing stamps, a sparse withdrawal and an unreadable update. Never promote uncertainty. |
| Privacy | Keep the import local to the record and the person's cloud. Exclude raw rows from chat context and connector responses. Mask screens in recordings. Test hostile text and inspect logs, errors and analytics for leaks. |

Use `Analytics.swift`'s fixed Clarity events as in US-72 AC13. Fire “Medicine
list imported” once after a batch durably adds any version, including a stop
or withdrawal. Fire “Medicines reviewed and saved” once after a confirmed
answer, including keep or stop. No events for replay, dismissal alone, failure
or cancelled work. No properties, names, codes, dates, values, counts or ids.
The two totals measure use. They cannot establish permission or adherence.

## Small PRs in order

**Release rule (AC21).** `EngineManifest.swift` accepts over-the-air engines
only at the installed build's schema version. Raise the schema only with
the iPhone build carrying it. Merge PRs 1 to 7 into a held integration branch.
Use [repository classes](../git-workflow.md), a fresh adversary and Neon for
high-risk work, iPhone captures and real WebKit for visible changes.

| PR | Scope | Tests before moving on | Class |
|---|---|---|---|
| 1 | Add `medicationRecords` and `medicationDecisions` to the file, published schema, migration’s `recoveredClock` and connector `redactRecord` together. Merge and erase | AC1 to AC5, AC14, AC18 to AC20. Test both clocks and absence from every connector answer. Extend `schema-version-history.test.ts` patterns. Check empty files, version refusal, id collisions, permutations and erase races. | Record save, merge, FHIR |
| 2 | Prepare website, CLI and connector readers | AC19. Round-trip a version-5 fixture through each writer and conflict path. Check old-reader refusal and absence from responses. | Record save, agent contract, privacy |
| 3 | Parser, approved table, view and decision engine | AC2 to AC14. Synthetic DSTU2 and R4 fixtures, whole words, combinations, exclusions, absent names, replay, stale versions, dose and history parity for six classes, metformin list only (AC22, AC23). | Clinical, FHIR, record save |
| 4 | Swift query and optional bridge | AC5, AC15 to AC17, AC24. Contract drift and hash tests, missing door, fake HealthKit lock, anchor failure, concurrent tap, remote erase and reconnect. Check actual resources on a device. | FHIR, record save, privacy |
| 5 | iPhone list, quiet row, choice sheet and events | AC6 to AC14, AC18. Transition table, real engine save, retry, VoiceOver, large text, event payloads and erase during Save. | UI, clinical, record save, privacy |
| 6 | Website list | AC6 to AC8. Same fixture and groups, empty state, escaped directions, no import control, desktop and real WebKit. | UI, security, privacy |
| 7 | Permission request, both manual routes, onboarding, privacy page and public listing text | AC15 to AC19. Verify scope, one ask, disconnected tap, background refresh, masking, lab isolation and medicines-only status. | UI, privacy, security |
| Release 1 | Ship any interim engine fix from main before landing the train. | Check the installed schema. | Engine |
| Release 2 | Land all seven together on main just before cutting the build. Deploy web, CLI and connector readers with the train. | Verify live round trips and permission wording before enabling writes. | Record save |
| Release 3 | Cut and release the iPhone build itself as writer. | Test older iPhone refusal per US-25 AC6b, “A newer version of this app wrote this record. Update the app to open it.” | Engine |

No threshold, formula, suggestion or clinical advice changes in this design.

The owner approves each mapping before use. If a later PR changes clinical
logic or advice, update `health_roadmap_algorithm.md`, `packages/health-core/src/evidence*.ts`
and `roadmap_text.html` together and check citation numbers. Otherwise explain
in that PR why all three remain unchanged.

## Open questions for the owner

1. Should the website show only the list while the iPhone collects choices?
2. Should both lists group by exact code set, then by name when codes are absent?
3. Should both Apple Health routes put “Import medicines” directly below “Import lab results”?
4. Should the two fixed events count withdrawals on import and exclude dismissal alone on Save?
