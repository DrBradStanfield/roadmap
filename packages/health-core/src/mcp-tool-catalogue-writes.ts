/** The five writes in `MCP_TOOLS`, in list order: the two adds, then the three two-phase tools. */
import { REPO_PUBLIC } from './plan';
import { METRIC_TYPES } from './validation';
import { PROFILE_FIELDS } from './profile-fields';
import {
  addLabValuesInput,
  addMeasurementInput,
  correctValueInput,
  MAX_LAB_ROWS_PER_CALL,
  reportFeedbackInput,
  updateProfileInput,
} from './mcp-tool-contract';
import { canonicalFeedback, HIDDEN_ISSUE } from './mcp-feedback';
import { DAY_SCHEMA, inputSchemaOf, invocation, type McpToolDefinition } from './mcp-tool-definition';

/** The first call of a two-phase write answers with these beside its ordinary fields (US-36 AC9). */
const PROPOSAL_SCHEMA = {
  proposal: { type: 'boolean', description: 'True on the first call of a two-phase write: nothing was written yet.' },
  confirm: { type: 'string', description: 'The receipt to send back, unchanged, after the user’s own yes.' },
  confirmFrom: { type: 'string', description: 'When the receipt becomes usable. Do not call before it.' },
} as const;
const TWO_PHASE_NOTE = ' On the hosted server this takes two calls: the first answers with what it would do and a `confirm` receipt; show it to the user and call again with `confirm` and `approval` (the user’s own words, quoted verbatim) only after their own yes, in their own words.';
/** A permanent tool, published as two-phase (US-36 AC9): the flag, the sentence and the proposal fields out — from one call. `confirm` and `approval` in come from its zod schema. */
function twoPhase(def: McpToolDefinition): McpToolDefinition {
  return {
    ...def,
    twoPhase: true,
    description: def.description + TWO_PHASE_NOTE,
    outputSchema: { ...def.outputSchema, properties: { ...def.outputSchema.properties, ...PROPOSAL_SCHEMA } },
  };
}

/** A written row's fields, shared by the three tools that answer with one. */
const ROW_FIELDS = {
  id: { type: 'string', description: 'The row id — cite this to correct the row later.' },
  value: { type: 'number', description: 'The number as stored.' },
  recordedAt: { ...DAY_SCHEMA, description: 'The clinical day the row is filed under.' },
} as const;

export const WRITE_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'add_measurement',
    cost: 'add',
    _meta: invocation('Adding your measurement…', 'Added your measurement'),
    title: 'Add a core measurement',
    description:
      `Append one core-metric value (${METRIC_TYPES.join(', ')}). Give the value in SI units, or pass ` +
      '`unit` with the unit it was reported in and it is converted. One value per metric per day: if that day ' +
      'already holds a value the call is refused and you should use correct_value instead. Blood pressure: send ' +
      'systolic_bp with `diastolic` too; a half alone is refused unless its day holds the other. Only when the user ' +
      'asked to add a value; a failed correction is never turned into an add.',
    inputSchema: inputSchemaOf('add_measurement', addMeasurementInput),
    outputSchema: {
      type: 'object',
      properties: {
        ...ROW_FIELDS,
        metricType: { type: 'string', description: 'The core metric written.' },
        unit: { type: ['string', 'null'], description: 'The SI unit the value is stored in.' },
        diastolicId: { type: 'string', description: 'With `diastolic`: the diastolic row written beside the systolic one.' },
      },
      required: ['id', 'metricType', 'value', 'unit', 'recordedAt'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'add_lab_values',
    cost: 'add',
    _meta: invocation('Adding your lab results…', 'Added your lab results'),
    title: 'Add lab results',
    description:
      `Append blood tests (ferritin, LDL, …), up to ${MAX_LAB_ROWS_PER_CALL} rows per call. ` +
      'Give the number and unit exactly as printed; never convert. A catalogued test is stored in SI (bounds too); an ' +
      'unknown spelling is refused, naming those it takes, as is a cells/µL count not whole or off its range\'s scale. ' +
      'Writes all rows or none. Only when the user asked to add a value; a failed correction is never turned into an add.',
    inputSchema: inputSchemaOf('add_lab_values', addLabValuesInput),
    outputSchema: {
      type: 'object',
      properties: {
        rows: {
          type: 'array',
          description: 'One entry per row written, in the order they were given.',
          items: {
            type: 'object',
            properties: {
              ...ROW_FIELDS,
              metricName: { type: 'string', description: 'The test name written.' },
              unit: { type: 'string', description: 'The unit the row is STORED in — SI for a catalogued test. It may differ from the one you sent.' },
            },
            required: ['id', 'metricName', 'value', 'unit', 'recordedAt'],
            additionalProperties: false,
          },
        },
      },
      required: ['rows'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  twoPhase({
    name: 'correct_value',
    cost: 'correct',
    _meta: invocation('Correcting that value…', 'Corrected that value'),
    title: 'Correct a recorded value',
    description:
      'Fix a value that was recorded wrongly. This appends a new row with the corrected number and the ' +
      'ORIGINAL date, and marks the old row "entered-in-error" — permanently. Nothing is deleted or ' +
      'overwritten. `unit` says what `newValue` is in — lab tests too; omit it when the number already is the ' +
      'row’s stored unit. Read the record first: you need the row id, and `expectedValue` — the value you believe ' +
      'the row holds right now. On the hosted server it is required and the call is refused without it; ' +
      'everywhere, a mismatch refuses the call and writes nothing.',
    inputSchema: inputSchemaOf('correct_value', correctValueInput),
    outputSchema: {
      type: 'object',
      properties: {
        ...ROW_FIELDS,
        correctsId: { type: 'string', description: 'The row now marked "entered-in-error".' },
        metric: { type: 'string', description: 'The metric or test the row is for.' },
        unit: { type: ['string', 'null'], description: 'The unit the corrected value is stored in.' },
      },
      required: ['id', 'correctsId', 'metric', 'value', 'unit', 'recordedAt'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }),
  twoPhase({
    name: 'update_profile',
    cost: 'correct',
    _meta: invocation('Updating your profile…', 'Updated your profile'),
    title: 'Change the profile the plan is computed from',
    description:
      'Change who the record is about: sex, birth year, birth month, height in cm. Every suggestion is derived ' +
      'from them, so a wrong one makes the whole plan wrong. Setting a field the record does not hold yet is an ' +
      'add: send it on its own. CHANGING one the record already holds needs `expected` with the value you believe ' +
      'is there now, read from the record first — a mismatch refuses the call and writes nothing. This ' +
      'overwrites: the profile is one last-write-wins object with no earlier version to read back. ' +
      'Display preferences (units) are not yours to change.',
    inputSchema: inputSchemaOf('update_profile', updateProfileInput),
    outputSchema: {
      type: 'object',
      properties: {
        changed: {
          type: 'array',
          description: 'Every field that moved. Empty when the record already said that.',
          items: {
            type: 'object',
            properties: {
              field: { type: 'string', enum: [...PROFILE_FIELDS] },
              from: { type: ['string', 'number', 'null'], description: 'What the record held. `null` if unset.' },
              to: { type: ['string', 'number'], description: 'What it holds now.' },
            },
            required: ['field', 'from', 'to'],
            additionalProperties: false,
          },
        },
      },
      required: ['changed'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }),
  twoPhase({
    name: 'report_feedback',
    cost: 'correct',
    run: 'record-free',
    canonicalArgs: canonicalFeedback,
    _meta: invocation('Preparing your report…', 'Prepared your report'),
    title: 'File a bug report or feature request',
    description:
      (REPO_PUBLIC ? 'This files a public GitHub issue.' : `This files ${HIDDEN_ISSUE}.`) +
      ' Do not include diagnoses, names, contact details, or values; describe the ' +
      `behaviour, not the person — dates of results and file paths too. Say it ${REPO_PUBLIC ? 'is' : 'will be'} public before you call it, and only ` +
      'when the user asked you to. Offer it when a tool refuses something they expected, the record cannot hold what ' +
      'they want to track, or a result looks wrong.' +
      // US-32 AC39: while hidden the tokenless link would 404, so that path refuses and says so itself.
      (REPO_PUBLIC ? ' Without a GitHub token it returns a link for them to submit; the answer says which.' : ''),
    inputSchema: inputSchemaOf('report_feedback', reportFeedbackInput),
    outputSchema: {
      type: 'object',
      properties: {
        filed: { type: 'boolean', description: 'True if the issue now exists. False on a proposal, or when the user must submit the link in `url`.' },
        url: {
          type: 'string',
          description: REPO_PUBLIC ? 'The filed issue, or the prefilled link the user submits; empty on a proposal.' : 'Empty while the project’s GitHub is not public; `number` names a filed issue.',
        },
        number: { type: 'integer', description: 'The issue number, when one was filed.' },
        kind: { type: 'string', enum: ['bug', 'feature'] },
        title: { type: 'string' },
      },
      required: ['filed', 'url', 'kind', 'title'],
      additionalProperties: false,
    },
    // Not read-only and open-world: this one leaves the user's own file behind
    // and writes something public on someone else's system. Destructive: it
    // takes nothing away, but a sent issue cannot be unsent, and OpenAI's review
    // counts an irreversible send as destructive (US-32 AC39). Not idempotent:
    // two calls file two issues.
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }),
];
