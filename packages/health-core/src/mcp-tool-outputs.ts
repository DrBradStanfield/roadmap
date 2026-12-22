import { COMPARATORS } from './lab-limits';
import type { McpImportRoute } from './product-events';
import { PROFILE_FIELDS } from './profile-fields';
import * as z from './zod-classic';


const LOOSE = z.record(z.string(), z.unknown());
const ROWS = z.array(LOOSE);
const VALUE_ROWS = z.array(z.looseObject({ current: z.boolean() }));

// Google Drive and stdio cannot list the folder.
export const folderNudgeOutput = z.object({
  unimported: z.array(z.string()),
  hint: z.string(),
}).strict();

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

export const addMeasurementOutput = z.object({
  id: z.string(),
  metricType: z.string(),
  value: z.number(),
  unit: z.string().nullable(),
  recordedAt: z.string(),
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

// On a proposal, `confirm` is the receipt and `confirmFrom` is when it becomes usable.
const PROPOSAL_FIELDS = {
  proposal: z.literal(true).optional(),
  confirm: z.string().optional(),
  confirmFrom: z.string().optional(),
};

export const correctValueOutput = z.object({
  id: z.string(),
  correctsId: z.string(),
  metric: z.string(),
  value: z.number(),
  unit: z.string().nullable(),
  recordedAt: z.string(),
  ...PROPOSAL_FIELDS,
}).strict();

export const updateProfileOutput = z.object({
  changed: z.array(z.object({
    field: z.enum(PROFILE_FIELDS),
    from: z.union([z.string(), z.number()]).nullable(),
    to: z.union([z.string(), z.number()]),
  }).strict()),
  ...PROPOSAL_FIELDS,
}).strict();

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
// `assistant` means the assistant read the file and sent rows through `file_results`.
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
  printedName: z.string().optional(),
  // Another candidate id for the same metric and day. The commit takes only one.
  sameDayAs: z.string().optional(),
  // For a limit, `value` is the bound and `displayValue` shows the symbol.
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
  hint: z.string().optional(),
  classification: z.string().optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
  documentDate: z.string().nullable().optional(),
  droppedValues: z.number().int().positive().optional(),
}).strict();

// Never include the document text.
const importDocumentOutput = z.object({
  sourceFileName: z.string(),
  title: z.string(),
  summary: z.string().optional(),
  type: z.string(),
  date: z.string().nullable(),
}).strict();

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
