import { expect, it } from 'vitest';
import { formToolStub } from './chat-tools';
import { roadmapToolResults } from './run-roadmap';

const edits = [
  { name: 'propose_field_edit', input: { field: 'ldlC', value: 3.4, unit: 'mmol/L' } },
  { name: 'propose_medication_edit', input: { medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 20, doseUnit: 'mg' } },
  { name: 'propose_profile_edit', input: { sex: 'male' } },
  { name: 'propose_field_edit', input: {} },
];
const profile = 'Shown to the user to confirm; nothing is saved until they press Save.';

it.each([
  { app: false, expected: [
    'Pre-filled for the user to review and Save.',
    "Sent to the user's form; medications save at once.",
    profile,
    "Not applied: the edit did not pass the form's checks, so nothing was pre-filled or saved.",
  ] },
  { app: true, expected: [
    'Shown to the user to review and Save; nothing is saved until they press Save.',
    "Saved to the user's medications at once.",
    profile,
    'Not applied: the edit did not pass the checks, so nothing was shown or saved.',
  ] },
])('US-15 AC33, US-67 AC3: form results beside run_roadmap (app=$app)', ({ app, expected }) => {
  const blocks = [{ name: 'run_roadmap', input: { values: [] } }, ...edits]
    .map((edit, i) => ({ ...edit, type: 'tool_use', id: String(i) }));
  const round = roadmapToolResults(blocks, {}, undefined, app);
  expect(round?.results.slice(1)).toEqual(expected.map((content, i) => ({
    type: 'tool_result', tool_use_id: String(i + 1), content,
  })));
  expect(edits.map(edit => formToolStub(edit, app))).toEqual(expected);
});
