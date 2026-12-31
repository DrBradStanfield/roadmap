# Glossary: the iPhone record build's words

The second part of [glossary.md](glossary.md), split at its size cap. Same format and rules: each entry names the
word to use, what it means, and the names that stay.

## G31. Record plan (Proposed, pending Brad)
- **Use:** record plan (docs, code). **Means:** what the iPhone shows beside the record: health-core's
  `computeRecordPlan`, the record's rows and plain numbers, the always-shown cards and screening by a named authority
  (US-77). The web, the command line, the connector and the chat show the full plan.
- **Retired, in copy:** "plan" on the iPhone. Its lines say "record" (US-77 AC14).
- **Code word:** `RecordPlan`, `computeRecordPlan`, `record-*.ts`.

## G32. Record build (Proposed, pending Brad)
- **Use:** record build (docs, PRs). **Means:** the iPhone app as it ships with the record plan.
- **Keep:** "demo" means only the DEBUG sample record and its simulator launch flags (`DemoRecord`, `DemoSample`).

## G33. Screening history, past tests (Proposed, pending Brad)
- **Use:** past tests (copy); screening history (docs, agent text). **Means:** the recorded screening tests, one row
  each, append-only (US-77 AC10).
- **Stored names:** record key `screeningHistory`; schema version 4 for a record that holds a row.

## G34. Question card (Proposed, pending Brad)
- **Use:** question card. **Means:** a short static guide opened from a question row on My health ("How do I lower
  my ApoB?"), the same for every reader.
- **Code word:** `QuestionCard`, `QuestionCardButton`, `QuestionCardSheet`.

## G35. Kept safety withhold (Proposed, pending Brad)
- **Use:** kept safety withhold (docs, tests). **Means:** a card the record plan shows or withholds by a result
  because the full plan withholds it for safety: today only potassium-rich foods, under a current eGFR of 45 or more
  and a newest potassium below 5.5 mmol/L.
- **Code word:** `KEPT_SAFETY_WITHHOLDS` (`ios/engine/record-no-result-labels.test.ts`).
