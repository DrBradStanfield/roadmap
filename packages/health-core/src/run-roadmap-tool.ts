/** The run_roadmap tool definition the model is given (US-15 AC33). Split out of run-roadmap.ts. */
import { EDITABLE_FIELDS } from './chat-edits';

/** Most stated values one turn reads; the rest are rejected. */
export const RUN_ROADMAP_MAX_VALUES = 20;

export const RUN_ROADMAP_TOOL = {
  name: 'run_roadmap',
  description:
    "Run the Health Roadmap's own plan code on the user's saved data plus values they state in this " +
    'conversation, and get back the plan it computes (the same JSON as the user data block). Call it when ' +
    'the user states values that are not in their saved data and wants them assessed or analysed (e.g. ' +
    '"analyse my data: LDL 4.1 mmol/L, BP 132/84"). Use only the user\'s own values, not a family member\'s. ' +
    'Pass exactly the stated values and units: do NOT convert ' +
    'units. Give sex, height or age (whole years; a birth year only if that is what they said) only when the user stated ' +
    'them in this conversation; height in cm or in ' +
    '(feet and inches as total inches: 5 ft 5 in is 65 in). If a unit is ' +
    'ambiguous and the user did not state it, ASK which unit instead of calling this tool, and do not grade the ' +
    'value in any unit. Answer only from the result, as you would from the user data block: never grade a value ' +
    'yourself. Tell the user the values are not saved, and offer to pre-fill the measurements with propose_field_edit ' +
    'and, when you have that tool, to save a stated sex or height with propose_profile_edit (or they can enter them in the roadmap tool).',
  input_schema: {
    type: 'object' as const,
    properties: {
      values: {
        type: 'array' as const,
        maxItems: RUN_ROADMAP_MAX_VALUES,
        items: {
          type: 'object' as const,
          properties: {
            field: { type: 'string' as const, enum: [...EDITABLE_FIELDS] },
            value: { type: 'number' as const, description: 'The stated number, in the stated unit.' },
            unit: { type: 'string' as const, description: "The stated unit (e.g. 'mmol/L', 'mg/dL', 'mmHg', '%', 'kg')." },
            date: { type: 'string' as const, description: 'Optional YYYY-MM-DD the measurement was taken.' },
          },
          required: ['field', 'value', 'unit'],
        },
      },
      sex: { type: 'string' as const, enum: ['male', 'female'], description: 'Only if the user stated it.' },
      height: {
        type: 'object' as const,
        description: 'Only if the user stated it.',
        properties: { value: { type: 'number' as const }, unit: { type: 'string' as const, enum: ['cm', 'in'] } },
        required: ['value', 'unit'],
      },
      age: { type: 'integer' as const, description: 'Only if the user stated it: their age in whole years.' },
      birthYear: { type: 'integer' as const, description: 'Only if the user stated their birth year and not their age. Do not compute it from an age.' },
    },
    required: ['values'],
  },
} as const;

/** The iPhone app's run_roadmap (US-77 AC16): the record composition's words in two places, the same input. */
export const APP_RUN_ROADMAP_TOOL = {
  ...RUN_ROADMAP_TOOL,
  description: RUN_ROADMAP_TOOL.description
    .replace('get back the plan it computes', 'get back the record it composes')
    .replace(
      'Call it when the user states values that are not in their saved data and wants them assessed or analysed ' +
        '(e.g. "analyse my data: LDL 4.1 mmol/L, BP 132/84").',
      'Use when they state values to add to the record view; it does not grade them.',
    ),
};
