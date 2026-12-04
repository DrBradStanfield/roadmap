// @vitest-environment jsdom
/**
 * US-30 AC15 (characterisation, widened after review; the snapshot was written on main's hand-drawn components,
 * b591c77e0, and is unchanged after they draw health-core's planForms descriptors). Beside
 * medicine-fields-characterisation.test.tsx's matrix: a lipid marker below its target (flat, with a marker),
 * a dose recorded while the drug is none, legacy and off-list answers (an SGLT2 inhibitor and its dose, the
 * escalations, a PCSK9 inhibitor, bempedoic acid, metformin), and ezetimibe "yes" with no dose. Then a pick keeps
 * the focus on the select it was made in while the steps around it change.
 */
import { createHash } from 'node:crypto';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { lipidCascadeOn, medicationForm, medicationWrites, weightCascadeOn } from '@roadmap/health-core/medication-form';
import { medicationsToInputs, type ApiMedication } from '@roadmap/health-core/mappings';
import type { FormSection } from '@roadmap/health-core/input-form';
import type { MedicationInputs } from '@roadmap/health-core/types';
import type { LipidMarker, WeightMedicationTrigger } from '@roadmap/health-core/suggestions';
import { MedicationSection } from './MedicationSection';
import type { Placement } from './MyHealth';

afterEach(cleanup);

type Row = [key: string, drug: string, dose?: number];
type Write = (meds: MedicationInputs, cascade: boolean, field: string, value: string) => void;
const rows = (m: Row[]): ApiMedication[] =>
  m.map(([medicationKey, drugName, dose], i) => ({ id: `m${i}`, medicationKey, drugName, doseValue: dose ?? null, doseUnit: dose ? 'mg' : null, updatedAt: '' }));
const off: WeightMedicationTrigger = { on: false, reasons: [] };
const on: WeightMedicationTrigger = { on: true, reasons: ['an HbA1c of 45 mmol/mol'] };
const ldl: LipidMarker = { kind: 'ldl', label: 'LDL-c', value: 3.5, target: 2.6, elevated: true };
const ldlBelow: LipidMarker = { kind: 'ldl', label: 'LDL-c', value: 2.0, target: 2.6, elevated: false };
const lipidSection = (medications: ApiMedication[], marker: LipidMarker | null) =>
  medicationForm(medicationsToInputs(medications), { lipidMarker: marker, weightMedTrigger: off, bmi: undefined, hasLipidInput: true, hasWeightInput: false, unitFor: () => 'si' })[0];
const weightSection = (medications: ApiMedication[], trigger: WeightMedicationTrigger) =>
  medicationForm(medicationsToInputs(medications), { lipidMarker: null, weightMedTrigger: trigger, bmi: 31.6, hasLipidInput: false, hasWeightInput: true, unitFor: () => 'si' })[0];

/** The plan places a suggestion only on a key the section asks (plan-sections.ts); here every asked key has one. */
const placement = (section: FormSection): Placement => {
  const asked = new Set(section.groups.flatMap(g => g.fields.map(f => ('key' in f ? f.key : ''))));
  return {
    on: (...keys) => { const placed = keys.filter(k => asked.has(k)); return placed.length > 0 && <i data-placed={placed.join(',')}/>; },
    in: () => null,
    noteShown: () => true,
  };
};

// The only lines that differ from the capture on main: how a section is drawn.
const drawLipid = (medications: ApiMedication[], marker: LipidMarker | null, write: Write) => {
  const section = lipidSection(medications, marker);
  return <MedicationSection place={placement(section)} writeMedication={write} medications={medications} cascade={lipidCascadeOn(marker)} section={section}/>;
};
const drawWeight = (medications: ApiMedication[], trigger: WeightMedicationTrigger, write: Write) => {
  const section = weightSection(medications, trigger);
  return <MedicationSection place={placement(section)} writeMedication={write} medications={medications} cascade={weightCascadeOn(trigger)} section={section}/>;
};

/** The section's HTML and select values, then each select's options picked in turn, with the writes each sends. */
function drawn(draw: (write: Write) => JSX.Element): string {
  const writes: string[] = [];
  const { container } = render(draw((meds, cascade, field, value) => writes.push(`${field}=${value}${cascade ? ' cascade' : ''} over ${JSON.stringify(meds)}`)));
  const html = [container.innerHTML, ...[...container.querySelectorAll('select')].map(s => `${s.id}=${s.value}`)].join('\n');
  for (const select of container.querySelectorAll('select')) {
    for (const option of select.options) {
      writes.push(`pick ${select.id} ${option.value}`);
      fireEvent.change(select, { target: { value: option.value } });
    }
  }
  cleanup();
  return createHash('sha256').update(`${html}\n${writes.join('\n')}`).digest('hex').slice(0, 16);
}

const choices = (key: string, ...answers: Array<[string, number?]>): Row[][] => [[], ...answers.map(([drug, dose]): Row[] => [[key, drug, dose]])];
const product = (...lists: Row[][][]): Row[][] => lists.reduce<Row[][]>((acc, list) => acc.flatMap(a => list.map(l => [...a, ...l])), [[]]);
const name = (m: Row[]) => m.map(([k, d, dose]) => `${k}=${d}${dose === undefined ? '' : ` ${dose}`}`).join(' ') || 'nothing';

/** medicine-fields-characterisation.test.tsx's lipid matrix, read here with a marker below its target. */
const LIPID_MATRIX = product(
  choices('statin', ['atorvastatin', 20], ['rosuvastatin'], ['atorvastatin', 33], ['not_tolerated'], ['tier_1'], ['none']),
  choices('ezetimibe', ['yes', 10], ['not_tolerated'], ['tier_1']),
  choices('statin_escalation', ['not_yet'], ['not_tolerated']),
  choices('pcsk9i', ['not_tolerated']),
  choices('bempedoic_acid', ['bempedoic_acid', 180]),
);
const LIPID_EXTRA = product(
  choices('statin', ['none', 20], ['yes']),
  choices('ezetimibe', ['yes']),
  choices('statin_escalation', ['tried']),
  choices('pcsk9i', ['tier_2']),
  choices('bempedoic_acid', ['yes']),
);
const WEIGHT_EXTRA = product(
  choices('glp1', ['none', 5], ['tirzepatide', 6], ['tier_1']),
  choices('glp1_escalation', ['tried']),
  [[['sglt2i', 'weird']], [['sglt2i', 'empagliflozin', 7]], [['sglt2i', 'none', 10]]],
  choices('metformin', ['yes']),
);

it('US-30 AC15: the widened states draw, and write, as on main', async () => {
  const table: Record<string, string> = {};
  for (const m of LIPID_MATRIX) table[`lipid below target: ${name(m)}`] = drawn(write => drawLipid(rows(m), ldlBelow, write));
  for (const [label, marker] of [['flat', null], ['below target', ldlBelow], ['cascade', ldl]] as const) {
    for (const m of LIPID_EXTRA) table[`lipid ${label} extra: ${name(m)}`] = drawn(write => drawLipid(rows(m), marker, write));
  }
  for (const trigger of [off, on]) for (const m of WEIGHT_EXTRA) table[`weight ${trigger.on ? 'cascade' : 'flat'} extra: ${name(m)}`] = drawn(write => drawWeight(rows(m), trigger, write));
  expect(Object.keys(table)).toHaveLength(LIPID_MATRIX.length + 3 * LIPID_EXTRA.length + 2 * WEIGHT_EXTRA.length);
  await expect(JSON.stringify(table, null, 1)).toMatchFileSnapshot('./__snapshots__/medicine-fields-extra.json');
});

/** The section over a record that takes each pick's writes, as HealthTool's store does. */
function Record({ start, draw }: { start: Row[]; draw: (medications: ApiMedication[], write: Write) => JSX.Element }) {
  const [medications, setMedications] = useState(() => rows(start));
  const write: Write = (meds, cascade, field, value) => setMedications(prev => medicationWrites(meds, cascade, field, value).reduce((list, save) => [
    ...list.filter(r => r.medicationKey !== save.medicationKey),
    { id: `w-${save.medicationKey}`, medicationKey: save.medicationKey, drugName: save.drugName, doseValue: save.doseValue, doseUnit: save.doseUnit, updatedAt: '' },
  ], prev));
  return draw(medications, write);
}

it('US-30 AC15: a pick keeps the focus on its select while the steps around it change', () => {
  // With the statin not tolerated, the PCSK9 inhibitor moves before ezetimibe and the dose select goes.
  const { container } = render(<Record start={[['statin', 'atorvastatin', 20], ['ezetimibe', 'not_tolerated'], ['statin_escalation', 'not_tolerated']]}
    draw={(medications, write) => drawLipid(medications, ldl, write)}/>);
  const statin = container.querySelector<HTMLSelectElement>('#statin-name')!;
  statin.focus();
  const before = [...container.querySelectorAll('select')].map(s => s.id);
  fireEvent.change(statin, { target: { value: 'not_tolerated' } });
  const after = [...container.querySelectorAll('select')].map(s => s.id);
  expect(after).not.toEqual(before);
  expect(document.activeElement).toBe(statin);
  expect(statin.value).toBe('not_tolerated');
  // And a select below the first group keeps its focus as the groups before it change.
  cleanup();
  const weight = render(<Record start={[['glp1', 'tirzepatide', 5], ['sglt2i', 'empagliflozin', 10]]}
    draw={(medications, write) => drawWeight(medications, on, write)}/>).container;
  const sglt2i = weight.querySelector<HTMLSelectElement>('#sglt2i-name')!;
  sglt2i.focus();
  fireEvent.change(weight.querySelector('#glp1-name')!, { target: { value: 'none' } });
  fireEvent.change(sglt2i, { target: { value: 'dapagliflozin' } });
  expect(document.activeElement).toBe(sglt2i);
  expect(weight.querySelector<HTMLSelectElement>('#sglt2i-name')).toBe(sglt2i);
});
