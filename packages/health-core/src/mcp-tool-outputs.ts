/**
 * What each MCP tool answers with, typed (`outputSchema`). Split out of
 * `mcp-tool-contract.ts`, which holds the limits and the argument schemas.
 */
import { COMPARATORS } from './lab-limits';
import type { McpImportRoute } from './product-events';
import { PROFILE_FIELDS } from './profile-fields';
import * as z from './zod-classic';

// ---------------------------------------------------------------------------
// What each tool answers with, typed (MCP `outputSchema`)
// ---------------------------------------------------------------------------

/**
 * The structured half of every answer. The words a tool returns do not change —
 * guides and tests pin them — this is the same answer as data, so a client can
 * take a row id without parsing prose.
 *
 * A record and a plan keep their own shape loosely: both are published in full
 * elsewhere (the file schema, `renderJson`), and restating them here would be a
 * second definition to keep in sync, which is how a schema starts lying.
 */
const LOOSE = z.record(z.string(), z.unknown());
const ROWS = z.array(LOOSE);
/** A value row as `read_record` hands it out: the record's own fields, plus `current` (US-32 AC41). */
const VALUE_ROWS = z.array(z.looseObject({ current: z.boolean() }));

/**
 * US-37: what a Dropbox read adds when the folder holds files the record
 * does not — names only, bounded, and one fixed sentence. Absent when there
 * is nothing to offer, and on Google Drive and the stdio server, where the
 * folder cannot be listed.
 */
export const folderNudgeOutput = z.object({
  unimported: z.array(z.string()),
  hint: z.string(),
}).strict();

/** The record as `readRecord` filters it — the file's own keys, minus its bookkeeping (US-32 AC41). */
export const readRecordOutput = z.looseObject({
  schemaVersion: z.number(),
  units: LOOSE,
  profile: LOOSE,
  measurements: VALUE_ROWS,
  medications: ROWS,
  medicationHistory: ROWS,
  supplements: ROWS,
  supplementHistory: ROWS,
  screenings: LOOSE,
  screeningHistory: ROWS,
  labValues: VALUE_ROWS,
  documents: ROWS,
  folder: folderNudgeOutput.optional(),
});

/** The plan, in the shape `planPayload` builds and `get-plan.ts --json` prints. */
export const getPlanOutput = z.object({
  instruction: z.string(),
  schemaVersion: z.number(),
  generatedAt: z.string(),
  today: z.string(),
  unitSystem: z.string(),
  units: LOOSE,
  profile: LOOSE,
  inputs: LOOSE,
  missingInputs: z.array(z.string()),
  currentValues: ROWS,
  labValues: ROWS,
  medications: LOOSE,
  screenings: LOOSE,
  due: LOOSE,
  suggestions: ROWS,
  source: LOOSE,
  folder: folderNudgeOutput.optional(),
}).strict();

/** A written row, named the way the tool that wrote it names its subject. */
export const addMeasurementOutput = z.object({
  id: z.string(),
  metricType: z.string(),
  value: z.number(),
  unit: z.string().nullable(),
  recordedAt: z.string(),
  /** With `diastolic`: the diastolic row written beside it (US-02 AC16). */
  diastolicId: z.string().optional(),
}).strict();

export const labRowOutput = z.object({
  id: z.string(),
  metricName: z.string(),
  value: z.number(),
  unit: z.string(),
  recordedAt: z.string(),
}).strict();

export const addLabValuesOutput = z.object({ rows: z.array(labRowOutput) }).strict();

/**
 * What a two-phase tool's first call adds to its ordinary answer (US-36
 * AC9): the receipt to send back, and the moment it becomes usable. Absent
 * on the write itself and on every other surface.
 */
const PROPOSAL_FIELDS = {
  proposal: z.literal(true).optional(),
  confirm: z.string().optional(),
  confirmFrom: z.string().optional(),
};

/** The new row, and the row it supersedes. */
export const correctValueOutput = z.object({
  id: z.string(),
  correctsId: z.string(),
  metric: z.string(),
  value: z.number(),
  unit: z.string().nullable(),
  recordedAt: z.string(),
  ...PROPOSAL_FIELDS,
}).strict();

/** Every field that moved, and what it moved from. Empty when nothing changed. */
export const updateProfileOutput = z.object({
  changed: z.array(z.object({
    field: z.enum(PROFILE_FIELDS),
    from: z.union([z.string(), z.number()]).nullable(),
    to: z.union([z.string(), z.number()]),
  }).strict()),
  ...PROPOSAL_FIELDS,
}).strict();

/**
 * The issue. `filed` is the whole difference between the two surfaces: the
 * hosted server posts it and answers with the issue it created; a server with
 * no GitHub token prepares a URL the user opens themselves.
 */
export const reportFeedbackOutput = z.object({
  filed: z.boolean(),
  url: z.string(),
  number: z.number().int().optional(),
  kind: z.enum(['bug', 'feature']),
  title: z.string(),
  ...PROPOSAL_FIELDS,
}).strict();

export const SLOT_STATES = ['free', 'held_equal', 'held_different'] as const;
export const IMPORT_FILE_STATUSES = ['extracted', 'already_imported', 'skipped', 'failed'] as const;
/** `assistant`: the assistant read the file and sent rows (`file_results`, US-36). */
export const IMPORT_ROUTES = ['dropbox', 'assistant'] as const satisfies readonly McpImportRoute[];

export const importCandidateOutput = z.object({
  id: z.string(),
  kind: z.enum(['measurement', 'lab']),
  metric: z.string(),
  value: z.number(),
  unit: z.string(),
  displayValue: z.string(),
  displayUnit: z.string(),
  recordedAt: z.string(),
  confidence: z.enum(['high', 'medium', 'low']),
  question: z.string().optional(),
  referenceLow: z.number().nullable().optional(),
  referenceHigh: z.number().nullable().optional(),
  sourceFileName: z.string(),
  /** The name as the report printed it, on the assistant route: "Lipoprotein(a) → lpa" is what the user confirms (US-36 AC3). */
  printedName: z.string().optional(),
  /** Another candidate in this call for the same (metric, day): the user picks one, the commit takes one. */
  sameDayAs: z.string().optional(),
  /** Printed as a limit: `value` is its bound, and `displayValue` shows the symbol (US-12 AC20). */
  comparator: z.enum(COMPARATORS).optional(),
  slot: z.object({
    state: z.enum(SLOT_STATES),
    existingRowId: z.string().optional(),
    existingValue: z.number().optional(),
    replaceable: z.boolean().optional(),
  }).strict(),
}).strict();

export const importFileOutput = z.object({
  name: z.string(),
  status: z.enum(IMPORT_FILE_STATUSES),
  reason: z.string().optional(),
  /** Why, and what to do, in the user's words — the sentence the assistant relays (AC13). */
  hint: z.string().optional(),
  classification: z.string().optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
  documentDate: z.string().nullable().optional(),
  /** Values on a read report that the parse refused (US-12 AC8), said before the filed document dedups the report. */
  droppedValues: z.number().int().positive().optional(),
}).strict();

/** A document the commit would file: what to show the user, never its text (AC9). */
const importDocumentOutput = z.object({
  sourceFileName: z.string(),
  title: z.string(),
  /** One line from the extractor, bounded like `title` — enough to decide whether to file it. */
  summary: z.string().optional(),
  type: z.string(),
  date: z.string().nullable(),
}).strict();

/** Both phases answer in one shape: `candidates`, `documents` and `receipt` on an extract, `written` on a commit. */
export const importDocumentsOutput = z.object({
  phase: z.enum(['extracted', 'committed']),
  route: z.enum(IMPORT_ROUTES),
  files: z.array(importFileOutput),
  candidates: z.array(importCandidateOutput),
  documents: z.array(importDocumentOutput),
  unrecognized: z.array(z.string()),
  remaining: z.array(z.string()),
  receipt: z.string().optional(),
  receiptExpiresAt: z.string().optional(), receiptFrom: z.string().optional(),
  next: z.string(),
  written: z.object({
    measurements: z.number().int(),
    labValues: z.number().int(),
    corrections: z.number().int(),
    documents: z.number().int(),
  }).strict().optional(),
}).strict();
