// @vitest-environment jsdom
/**
 * US-30 AC15 (characterisation, written on main's code before the change): the medicine sections' fields as the
 * web draws them. For every state of a matrix (flat and cascade; each drug absent, listed, without a dose, with a
 * dose off its list, not tolerated, or a legacy answer off the list; each escalation answer; the later steps
 * recorded or not) it pins each section's whole HTML (labels, hints, options, values, order, ids, wrappers and
 * where a suggestion sits) and every write each select sends for each of its options. One file snapshot, by hash
 * per state. Written on main's hand-drawn components and unchanged after they draw health-core's planForms
 * descriptors, so the page did not change.
 */
import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { medicationForm } from '@roadmap/health-core/medication-form';
import { medicationsToInputs, type ApiMedication } from '@roadmap/health-core/mappings';
import type { FormSection } from '@roadmap/health-core/input-form';
import type { LipidMarker, WeightMedicationTrigger } from '@roadmap/health-core/suggestions';
import { LipidMedications } from './LipidMedications';
import { WeightMedications } from './WeightMedications';
import type { Placement } from './MyHealth';

afterEach(cleanup);

type Row = [key: string, drug: string, dose?: number];
const rows = (m: Row[]): ApiMedication[] =>
  m.map(([medicationKey, drugName, dose], i) => ({ id: `m${i}`, medicationKey, drugName, doseValue: dose ?? null, doseUnit: dose ? 'mg' : null, updatedAt: '' }));

/** The plan places a suggestion only on a key the section asks (plan-sections.ts); here every asked key has one. */
const placement = (section: FormSection): Placement => {
  const asked = new Set(section.groups.flatMap(g => g.fields.map(f => ('key' in f ? f.key : ''))));
  return {
    on: (...keys) => { const placed = keys.filter(k => asked.has(k)); return placed.length > 0 && <i data-placed={placed.join(',')}/>; },
    in: () => null,
    noteShown: () => true,
  };
};

/** The section's HTML, then each select's options picked in turn, with the writes each pick sends. */
function drawn(draw: (writeMedication: (meds: unknown, cascade: boolean, field: string, value: string) => void) => HTMLElement): string {
  const writes: string[] = [];
  const container = draw((meds, cascade, field, value) => writes.push(`${field}=${value}${cascade ? ' cascade' : ''} over ${JSON.stringify(meds)}`));
  // A select's value is a property, not in the HTML.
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

const ldl: LipidMarker = { kind: 'ldl', label: 'LDL-c', value: 3.5, target: 2.6, elevated: true };
const off: WeightMedicationTrigger = { on: false, reasons: [] };
const on: WeightMedicationTrigger = { on: true, reasons: ['an HbA1c of 45 mmol/mol'] };
const choices = (key: string, ...answers: Array<[string, number?]>): Row[][] => [[], ...answers.map(([drug, dose]): Row[] => [[key, drug, dose]])];

const LIPID = {
  marker: [null, ldl],
  statin: choices('statin', ['atorvastatin', 20], ['rosuvastatin'], ['atorvastatin', 33], ['not_tolerated'], ['tier_1'], ['none']),
  ezetimibe: choices('ezetimibe', ['yes', 10], ['not_tolerated'], ['tier_1']),
  escalation: choices('statin_escalation', ['not_yet'], ['not_tolerated']),
  pcsk9i: choices('pcsk9i', ['not_tolerated']),
  bempedoic: choices('bempedoic_acid', ['bempedoic_acid', 180]),
};
const WEIGHT = {
  trigger: [off, on],
  glp1: choices('glp1', ['tirzepatide', 5], ['other'], ['tirzepatide', 6], ['not_tolerated'], ['yes']),
  escalation: choices('glp1_escalation', ['not_yet'], ['not_tolerated']),
  sglt2i: choices('sglt2i', ['empagliflozin', 10], ['dapagliflozin'], ['not_tolerated']),
  metformin: choices('metformin', ['not_tolerated'], ['weird']),
};

it('US-30 AC15: every medicine field drawn, and every write it sends, is as on main', async () => {
  const table: Record<string, string> = {};
  const name = (m: Row[]) => m.map(([k, d, dose]) => `${k}=${d}${dose === undefined ? '' : ` ${dose}`}`).join(' ') || 'nothing';
  for (const marker of LIPID.marker) for (const s of LIPID.statin) for (const e of LIPID.ezetimibe) for (const x of LIPID.escalation)
    for (const p of LIPID.pcsk9i) for (const b of LIPID.bempedoic) {
      const medications = rows([...s, ...e, ...x, ...p, ...b]);
      const [section] = medicationForm(medicationsToInputs(medications), { lipidMarker: marker, weightMedTrigger: off, bmi: undefined, hasLipidInput: true, hasWeightInput: false, unitFor: () => 'si' });
      table[`lipid ${marker ? 'cascade' : 'flat'}: ${name([...s, ...e, ...x, ...p, ...b])}`] = drawn(write => render(
        <LipidMedications place={placement(section)} writeMedication={write} medications={medications} lipidMarker={marker} intro={section.intro}/>).container);
    }
  for (const trigger of WEIGHT.trigger) for (const g of WEIGHT.glp1) for (const x of WEIGHT.escalation) for (const s of WEIGHT.sglt2i) for (const m of WEIGHT.metformin) {
    const medications = rows([...g, ...x, ...s, ...m]);
    const [section] = medicationForm(medicationsToInputs(medications), { lipidMarker: null, weightMedTrigger: trigger, bmi: 31.6, hasLipidInput: false, hasWeightInput: true, unitFor: () => 'si' });
    table[`weight ${trigger.on ? 'cascade' : 'flat'}: ${name([...g, ...x, ...s, ...m])}`] = drawn(write => render(
      <WeightMedications place={placement(section)} writeMedication={write} medications={medications} weightMedTrigger={trigger} intro={section.intro}/>).container);
  }
  expect(Object.keys(table)).toHaveLength(2 * 7 * 4 * 3 * 2 * 2 + 2 * 6 * 3 * 4 * 3);
  await expect(JSON.stringify(table, null, 1)).toMatchFileSnapshot('./__snapshots__/medicine-fields.json');
});

/** A few states in full, readable, so a reviewer sees what the hashes stand for. */
it('US-30 AC15: three states drawn in full, as on main', async () => {
  const lipidRows = rows([['statin', 'not_tolerated'], ['ezetimibe', 'tier_1'], ['statin_escalation', 'not_yet'], ['pcsk9i', 'not_tolerated'], ['bempedoic_acid', 'bempedoic_acid', 180]]);
  const [lipid] = medicationForm(medicationsToInputs(lipidRows), { lipidMarker: ldl, weightMedTrigger: off, bmi: undefined, hasLipidInput: true, hasWeightInput: false, unitFor: () => 'si' });
  const weightRows = rows([['glp1', 'tirzepatide', 5], ['glp1_escalation', 'not_yet'], ['sglt2i', 'empagliflozin', 10], ['metformin', 'weird']]);
  const [cascade] = medicationForm(medicationsToInputs(weightRows), { lipidMarker: null, weightMedTrigger: on, bmi: 31.6, hasLipidInput: false, hasWeightInput: true, unitFor: () => 'si' });
  const [flat] = medicationForm(medicationsToInputs(weightRows), { lipidMarker: null, weightMedTrigger: off, bmi: 31.6, hasLipidInput: false, hasWeightInput: true, unitFor: () => 'si' });
  const full = (container: HTMLElement) => [container.innerHTML, ...[...container.querySelectorAll('select')].map(s => `<!-- ${s.id}=${s.value} -->`)].join('\n');
  const html = [
    full(render(<LipidMedications place={placement(lipid)} writeMedication={vi.fn()} medications={lipidRows} lipidMarker={ldl} intro={lipid.intro}/>).container),
    full(render(<WeightMedications place={placement(cascade)} writeMedication={vi.fn()} medications={weightRows} weightMedTrigger={on} intro={cascade.intro}/>).container),
    full(render(<WeightMedications place={placement(flat)} writeMedication={vi.fn()} medications={weightRows} weightMedTrigger={off} intro={flat.intro}/>).container),
  ];
  await expect(html.join('\n\n').replace(/></g, '>\n<')).toMatchFileSnapshot('./__snapshots__/medicine-fields-full.html');
});
