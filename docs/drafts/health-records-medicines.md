# Medicines from Health Records

[US-78](../user-stories.md#us-78--i-see-all-my-medicines-from-health-records-and-choose-what-goes-into-my-plan) · Design, 14 December 2026. Nothing built.

A provider can send an order, a statement of use and a supply for the same medicine.
Show all three. Only the person can say which medicine they take. Keep that answer
separate so an overnight read cannot change the plan.

D1 and D4 cover the full list and directions. D2 covers the person's choice.
D3 limits recognition to approved entries. D5 covers stops and withdrawals.
D6 covers background reads and the quiet invitation. The final questions mark
the proposed defaults and choices beyond those decisions.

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

### Published schema sketch

Add these optional properties and definitions to the existing maps in
[the file schema](../health-roadmap-file.schema.json). Append the condition to
`allOf`. Allow extra keys as elsewhere. Admit 5 in the root enum and existing
floors for erase lists, tokens and core rows. Change screening history's
`const: 4` to `enum: [4, 5]`.

```json
{
  "properties": {
    "medicationRecords": { "type": "array", "items": { "$ref": "#/$defs/FileMedicationRecord" } },
    "medicationDecisions": { "type": "array", "items": { "$ref": "#/$defs/FileMedicationDecision" } }
  },
  "allOf": [{
    "if": { "anyOf": [
      { "required": ["medicationRecords"], "properties": { "medicationRecords": { "minItems": 1 } } },
      { "required": ["medicationDecisions"], "properties": { "medicationDecisions": { "minItems": 1 } } }
    ] },
    "then": { "properties": { "schemaVersion": { "const": 5 } } }
  }],
  "$defs": {
    "MaybeText": { "type": ["string", "null"] },
    "Details": { "type": "array", "items": {
      "type": "object", "required": ["path", "value"],
      "properties": { "path": { "type": "string" }, "value": { "type": ["string", "number", "boolean"] } }
    } },
    "FileMedicationRecord": {
      "type": "object",
      "required": ["id", "createdAt", "source", "status", "correctsId", "externalId", "sourceId",
        "resourceType", "fhirId", "fhirVersion", "lastUpdated", "versionId", "displayName",
        "codes", "providerStatus", "dates", "directions", "qualifiers"],
      "properties": {
        "id": { "type": "string" }, "createdAt": { "type": "string" },
        "source": { "const": "health_records" }, "status": { "enum": ["active", "entered-in-error"] },
        "correctsId": { "$ref": "#/$defs/MaybeText" }, "externalId": { "type": "string" },
        "sourceId": { "type": "string" }, "fhirId": { "type": "string" }, "fhirVersion": { "type": "string" },
        "resourceType": { "enum": ["MedicationStatement", "MedicationRequest", "MedicationOrder", "MedicationDispense"] },
        "lastUpdated": { "$ref": "#/$defs/MaybeText" }, "versionId": { "$ref": "#/$defs/MaybeText" },
        "displayName": { "$ref": "#/$defs/MaybeText" }, "providerStatus": { "$ref": "#/$defs/MaybeText" },
        "codes": { "type": "array", "items": {
          "type": "object", "required": ["system", "code", "display"],
          "properties": { "system": { "$ref": "#/$defs/MaybeText" }, "code": { "$ref": "#/$defs/MaybeText" },
            "display": { "$ref": "#/$defs/MaybeText" } }
        } },
        "dates": { "$ref": "#/$defs/Details" }, "directions": { "$ref": "#/$defs/Details" },
        "qualifiers": { "$ref": "#/$defs/Details" }
      }
    },
    "FileMedicationDecision": {
      "type": "object", "required": ["id", "createdAt", "externalId", "action"],
      "properties": {
        "id": { "type": "string" }, "createdAt": { "type": "string" }, "externalId": { "type": "string" },
        "action": { "enum": ["confirmed", "kept", "stopped", "dismissed", "removed"] }
      }
    }
  }
}
```

Use the same schema names in migration and validation. Default absent arrays to empty at creation and migration. Register both as
`appended` and add their `createdAt` to `ROW_STAMPS` and `CREATED_STAMPS`.
Use `recordSchemaVersion` on every write. A first row in either array, even a
withdrawal, sets a floor of 5. Keep a higher existing floor after deletion.
US-77 AC5 and [iPhone architecture](../../ios/architecture.md) did this at
4 for `screeningHistory`. A reader that spreads unknown keys can overwrite a
newer array on conflict. Require `SchemaTooNewError` from old readers.
Deploy website, CLI and connector readers first, including hosted and local
writers. Verify their read, unrelated edit, conflict and re-read before enabling
any iPhone writer. Include the engine update path in that gate.

## Identity, corrections and erase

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
4. Union surviving versions by `externalId`. OR their error flags. For concurrent
   copies choose one complete import envelope by a fixed order (linked first,
   then smallest link, creation stamp and id). Resolve links through the version
   key where possible. Never follow a dangling link to decide status. Recompute
   supersession across all versions, including errors, on load, import and merge.
   Only a strictly newer row can be active again. Quarantine conflicting immutable
   payloads under a reused id as in `merge-rows.ts`. Union decisions with `unionLog`.
   Any matching decision suppresses the offer. Only class writes decide the plan.

**What converges.** For a fixed epoch and valid rows with stable roots, set union,
minimum and error OR are associative. Compare within the two ordered groups
(dated or numeric-only). A witness that a row is older stays in the union.
A tie with no order changes only the view. For a fixed set of erased roots,
filtering distributes over union. Union erase lists first. Call `withoutListed`
on both inputs before selecting versions. Apply the same filter in migration.

**What the merge PR must show.** The paragraph above covers each collection, not
the whole file. The merge PR tests both groupings and every order of three copies
with partial erase lists, concurrent imports, withdrawals and reconnects, and the
writer does not ship until they agree. No test is made to pass by clearing an error.

Keep US-09 AC23's epoch gate. The higher epoch wins. Rescue unlisted rows from
the lower epoch if the list covers every missed erase. Otherwise rescue only
true creation stamps at or after `erasedAt`, none without a valid cut-off.
Use import time here, never a prescription date. A phone offline during deletion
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
unknown codes and missing dates. Never substitute the download date. A broken
update must not silently certify an old row as current. Flag incomplete reads
and withhold affected proposals until a successful reread.

## One list on both clients (AC6 to AC9)

Build the view in health-core. For each identity take the latest version,
including a withdrawal. Show provider `active` under Current unless negated,
expired or unresolved. Put the rest under Past with the actual status and any
uncertainty. Label the date by its field, such as “Written” or “Handed over”.
Show the effective interval where supplied. Preserve all dates in the detail.
Show “Not supplied” when absent. The list describes what the provider sent.
An active prescription is no proof of use. A completed supply is no proof of a stop.

Within each section group by the exact sorted set of complete system and code
pairs. With none, use the exact non-empty display name. With neither, use
identity. Tag each kind of key. Show each resource type, name, dose, instructions,
status and date on its own line within the group. Never merge identities or
transfer a stop between them. Different codes can leave two groups for the
same medicine. Two identical labels can share a heading without sharing an answer.
Keep the section readable when disconnected or unsupported. Hide empty groups.
Use AC7's empty text on both clients.

## Recognition (AC8, AC11)

Put a small table beside `HEALTH_RECORDS_LOINC` in health-core. Start empty.
Each approved row supplies either an exact pair or one exact name and a target.
Require a unique target across all matching codings and names. Match whole
strings only. Distinguish formulations and combination products. Never derive
an ingredient from a brand, strip a suffix, use a model or bundle a catalogue.

```ts
// system | code | exactName | medicationKey | drugName
// null | null | "Atorvastatin" | "statin" | "atorvastatin"  (example, not approved)
```

### Candidates for the owner

These are identifiers from [the options](../../packages/health-core/src/medication-options.ts),
not approved matches. Blank cells await the owner. Approve each external name
and each system and code separately. `yes` is a form answer. The options name
no individual PCSK9 inhibitor. Never match the word “yes”. Omit `other`,
negative, unanswered, escalation and intolerance answers.

| Class key | Option identifier | Exact provider name | System | Code |
|---|---|---|---|---|
| statin | atorvastatin | | | |
| statin | pitavastatin | | | |
| statin | pravastatin | | | |
| statin | rosuvastatin | | | |
| statin | simvastatin | | | |
| ezetimibe | yes | | | |
| bempedoic_acid | bempedoic_acid | | | |
| bempedoic_acid | bempedoic_acid_ezetimibe | | | |
| pcsk9i | yes | | | |
| glp1 | tirzepatide | | | |
| glp1 | semaglutide_injection | | | |
| glp1 | semaglutide_oral | | | |
| glp1 | dulaglutide | | | |
| sglt2i | empagliflozin | | | |
| sglt2i | dapagliflozin | | | |
| sglt2i | canagliflozin | | | |
| metformin | ir_500 | | | |
| metformin | ir_1000 | | | |
| metformin | ir_1500 | | | |
| metformin | ir_2000 | | | |
| metformin | xr_500 | | | |
| metformin | xr_1000 | | | |
| metformin | xr_1500 | | | |
| metformin | xr_2000 | | | |

## What the person decides (AC9 to AC14)

Offer recognised Current rows. Exclude negation, unknown intent where intent
is needed, ambiguous routes and conflicts. Count distinct proposed targets.
Show all supporting versions and conflicting instructions together. Require
one choice per affected class. Never pick the newest prescription across
different identities. Leave a competing choice pending unless explicitly dismissed.

For an explicit stop or withdrawal, match the same identity's prior recognised
version if the update omits the medicine. Ask only about the matching current
class and medicine. Show other active evidence. If only a class is known, ask
about the class explicitly. Never silently change a typed answer. “Yes” keeps
the answer. “No” takes an explicit Save and uses the existing not-taking value.
A completed dispense, an expired order or silence alone never triggers a stop.

```ts
type Review =
  | { kind: 'empty' }
  | { kind: 'pending', offers: Offer[] }
  | { kind: 'reviewing', draft: Draft }
  | { kind: 'saving', draft: Draft, requestId: string }
  | { kind: 'failed', draft: Draft, reason: 'stale' | 'save' }
  | { kind: 'saved', remaining: Offer[] }

type Choice =
  | { kind: 'untouched' }
  | { kind: 'taking', dose: DoseChoice }
  | { kind: 'keep' }
  | { kind: 'stop' }
  | { kind: 'dismiss' }
type DoseChoice =
  | { kind: 'unconfirmed' }
  | { kind: 'confirmed', answer: MedicineAnswer }
  | { kind: 'metformin', option: MetforminValue }
  | { kind: 'notAsked' }
```

One pure `transition(state, event)` drives the row and sheet. No side flags.
An offer carries its version keys and class snapshot. A draft adds choices,
record identity and erase epoch. Open pending into reviewing. Back restores
pending. Save claims one request and holds edits and dismissal. Ignore late
completions. A save error preserves the draft for retry. A stale answer requires
a fresh comparison and confirmation. Success returns via saved to pending or
empty. An erase clears the draft in every case. Table-test each event in each state.

Use [the record sheet](../../packages/health-core/src/record-medicine-rows.ts)
for its six classes. Suggest an exact, single supported structured mg dose.
Leave blank for ranges, conflicts, directions alone or an incompatible unit.
Never use `medicationWrites`' drug picker, which takes `doses[0]`. Allow the
sheet's validated typed dose or explicit “Not sure” where applicable. Confirm
fixed doses too. `recordMedicineWrite` stores ezetimibe by name. A PCSK9
answer stores `yes` without dose. A combination stays one bempedoic acid answer.
Keep directions on the provider row alone.

Metformin is in `MEDICATION_KEYS` and the full form, absent from
`recordMedicineRows`. Offer the full form's IR/XR daily options explicitly.
Only suggest an exact supplied formulation and daily amount. Never multiply
tablet strength by frequency. Validate a taking option against the eight above.
Use `medicationWrites`' metformin branch for that option or `no` on a confirmed
stop. It stores the option in `drugName` with null dose fields.

In one ordered save, re-read the record. Check identity, epoch, versions,
outstanding decisions and every affected answer including reset fields.
Validate the entire draft before applying it to a working copy. Pass each
confirmed write through `saveRecordMedication`. It skips an identical answer,
resets an answered escalation where required and calls `upsertMedication`.
That function classifies a meaningful change before appending history.
Commit the file once with one decision per resolved version. Never give
provider dates to history. On failure publish no partial changes.

Dismiss or remove a proposal without touching the plan. Back and untouched
items leave no decision. When someone removes an accepted answer, retain
the original decision. Suppress the same identity and version on every device.
Also suppress successive metadata-only revisions by comparing content with
the resolved predecessor. A change of medicine, formulation, dose, directions,
effective dates or status can reopen it. A reversal after a stop counts even
when the original dose returns. Recompute from the record after each merge.

## iPhone reads and bridge (AC15 to AC18)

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
refusal. Keep no first anchor until data arrives. Advance only after the ordered
record save succeeds. Give medicines their own engine rules version and anchor.
Reread from the start when parsing coverage grows. Recompute matches from
stored rows when only the table changes.

Amend the lab-only wording in Add medical records > Apple Health, Settings >
Health Records and onboarding. Both routes open the same page. Put “Import
medicines” directly below “Import lab results”. A tap asks only for medicines
if needed and reads from the start without touching either anchor or observers.
Join repeated taps. Keep AC20's single operation through navigation. Announce
success, failure or lock, nothing found, already present or nothing new, in
that order. Offer retry on failure or empty reads. Never infer permission denial.
A lab tap still reads only labs.

Capture connection generation, record identity and erase epoch before awaiting.
Recheck inside the ordered save and before publishing its result. Drop stale
work and clear visible outcomes on disconnect or erase. On first opening a
record mark the existing erase seen. A later remote erase disconnects like a
local one. Only a deliberate Connect or fresh tap can read again. Never delete
provider resources from Apple Health.

Swift passes `{sourceId, resourceType, fhirVersion, json}[]` from clinical
samples. It does no FHIR parsing. Propose optional `medicationRecordsJson`
with the current file, batch and write time. Return the proposed file and
counts of new versions, repeats and unread resources. Use optional view,
decision and rules calls for the groups and offers, validated draft save and
rules version. Route writes through `RecordStore`'s ordered line. An absent
door disables its action and leaves the file, anchor and rules version alone.

**Bridge id stays the same for this design.** [gen-contract.ts](../../ios/scripts/gen-contract.ts)
calls `generatedFiles()` and `kotlinFiles()`. [contract-swift.ts](../../ios/engine/contract-swift.ts)
takes the first 16 hex characters of SHA-256 over `bridgeContractJson()`.
[contract-json.ts](../../ios/engine/contract-json.ts) excludes `optionalDoor`
calls from that file. Keep new inputs and answers reachable only through those
calls, like `labResultsRulesJson`. Regenerate `bridge-optional.json` and clients.
Assert byte equality of `bridge-contract.json`. A required edit variant or
changed hashed answer would need a new id. File version 5 is a separate gate.

## Risks and checks

| Risk | How to catch it |
|---|---|
| Wrong plan | Compare confirmed writes and history with typed answers. Reject stale drafts, conflicting matches and unconfirmed doses. Prove background reads leave both plan arrays unchanged. |
| Duplicates | Replay the same batch on two phones. Expect one version per identity and one choice per target. Keep separate sources and supplies visible. |
| Return after erase | Race deletion with reads and Save. Check root lists, both epoch paths and the merge counterexample above before enabling writes. |
| Stale active medicine | Deliver a withdrawal first, then a stale active copy, then a proven reinstatement. Try missing stamps, a sparse withdrawal and an unreadable update. Never promote uncertainty. |
| Privacy | Keep the import local to the record and the person's cloud. Exclude raw rows from chat context and connector responses. Mask screens in recordings. Test hostile text and inspect logs, errors and analytics for leaks. |

Use `Analytics.swift`'s fixed Clarity events as in US-72 AC13. Fire “Medicine
list imported” once after a batch durably adds any version, including a stop
or withdrawal. Fire “Medicines reviewed and saved” once after a confirmed
answer, including keep or stop. No events for replay, dismissal alone, failure
or cancelled work. No properties, names, codes, dates, values, counts or ids.
The two totals measure use. They cannot establish permission or adherence.

## Small PRs in order

Use [the repository classes](../git-workflow.md). Each high-risk class below
gets a fresh adversary and Neon. Include design checks for visible changes,
with iPhone captures and real WebKit for the website. Keep writing disabled
until the readers and permission wording are live.

| PR | Scope | Tests before moving on | Class |
|---|---|---|---|
| 1 | Engine arrays, migration, merge, erase and published schema | AC1 to AC5, AC14, AC19. Extend `schema-version-history.test.ts` patterns. Check empty files, version refusal, id collisions, permutations and erase races. | Record save, merge, FHIR |
| 2 | Deploy website, CLI and connector readers | AC19. Round-trip a version-5 fixture through each writer and conflict path. Check old-reader refusal and absence from responses. | Record save, agent contract, privacy |
| 3 | Parser, approved table, view and decision engine | AC2 to AC14. Synthetic DSTU2 and R4 fixtures, exact matches, absent names, replay, stale versions, dose and history parity for all seven classes. | Clinical, FHIR, record save |
| 4 | Swift query and optional bridge | AC5, AC15 to AC17. Contract drift and hash tests, missing door, fake HealthKit lock, anchor failure, concurrent tap, remote erase and reconnect. Check actual resources on a device. | FHIR, record save, privacy |
| 5 | iPhone list, quiet row, choice sheet and events | AC6 to AC14, AC18. Transition table, real engine save, retry, VoiceOver, large text, event payloads and erase during Save. | UI, clinical, record save, privacy |
| 6 | Website list | AC6 to AC8. Same fixture and groups, empty state, escaped directions, no import control, desktop and real WebKit. | UI, security, privacy |
| 7 | Permission request, both manual routes, onboarding, privacy page and public listing text | AC15 to AC19. Verify scope, one ask, disconnected tap, background refresh, masking, lab isolation and all reader deployments. | UI, privacy, security |

No threshold, formula, suggestion or clinical advice changes in this design.
The owner approves each mapping before use. If a later PR changes clinical
logic or advice, update `health_roadmap_algorithm.md`, `packages/health-core/src/evidence*.ts`
and `roadmap_text.html` together and check citation numbers. Otherwise explain
in that PR why all three remain unchanged.

## Open questions (owner to confirm)

1. Should the iPhone add only `.medicationRecord` and put “Import medicines”
   below the lab button on both routes? This keeps the permission narrow and
   makes a disconnected tap read just one type.
2. Should all non-active, negated, expired and uncertain records appear under
   Past with their supplied status? This keeps uncertain evidence visible.
   I suggest exact code-set or name grouping and labelled dates so separate
   supplies remain distinguishable.
3. Should missing or conflicting version evidence hold back a choice until
   the order is clear? I recommend this even if it delays a genuine correction.
   Use provider timestamps first and numeric versions only for undated pairs.
4. Which exact names and code pairs in the candidate table can the engine use?
   I recommend leaving each blank until approved. PCSK9 has only a class answer.
   A combination should fill just its existing combination option.
5. Should the iPhone alone offer choices, grouped by target, with one answer
   per class? I suggest the website show the list only. Include active orders
   as questions. Require explicit metformin formulation and daily dose because
   the iPhone sheet currently omits that class.
6. Should a stop ask only about a matching current answer, including one the
   person typed? I suggest asking explicitly about the class if that is all
   the answer records. A completed supply alone should never ask about stopping.
7. Should a separate decision log remember removal, dismissal and confirmation
   by version across devices? I suggest leaving untouched items pending and
   reopening only for changed medicine details, effective dates or status.
8. Should deletion follow US-72 AC10, including its offline limits? I recommend
   no read until a new connection or tap, then allowing a fresh full import.
9. Should raw provider rows stay out of chat and connector output? I recommend
   that limit and no health details in logs, errors or analytics. Are the two
   fixed event names and triggers above right, including withdrawals on import
   and excluding dismissal alone on Save?
