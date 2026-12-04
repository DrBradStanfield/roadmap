// @vitest-environment jsdom
/** US-30 AC13: each medicine section draws the intro it is handed (InputPanel hands it the one in HealthTool's
 *  forms), in flat and in cascade mode; it composes none of its own. Since US-30 AC15 one component draws both
 *  sections from the section they are handed. Synthetic values. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { LipidMarker, WeightMedicationTrigger } from '@roadmap/health-core/suggestions';
import { lipidCascadeOn, medicationForm, weightCascadeOn } from '@roadmap/health-core/medication-form';
import { MedicationSection } from './MedicationSection';
import type { Placement } from './MyHealth';

afterEach(cleanup);

const place: Placement = { on: () => null, in: () => null, noteShown: () => false };
const elevated: LipidMarker = { kind: 'ldl', label: 'LDL', value: 4.2, target: 2.6, elevated: true };
const off: WeightMedicationTrigger = { on: false, reasons: [] };
const on: WeightMedicationTrigger = { on: true, reasons: [] };
const drawn = (view: ReturnType<typeof render>) => view.container.querySelector('.health-section-desc')?.textContent;
/** The section the forms hold, its intro swapped for a marker. */
const handed = (lipidMarker: LipidMarker | null, weightMedTrigger: WeightMedicationTrigger, id: string) => ({
  ...medicationForm({}, { lipidMarker, weightMedTrigger, bmi: undefined, hasLipidInput: true, hasWeightInput: true, unitFor: () => 'si' }).find(s => s.id === id)!,
  intro: "the forms' intro",
});

it.each([['flat', null], ['cascade', elevated]] as const)('the cholesterol section, %s: draws the intro handed to it', (_mode, marker) => {
  const view = render(<MedicationSection place={place} writeMedication={vi.fn()} medications={[]} cascade={lipidCascadeOn(marker)} section={handed(marker, off, 'lipid-medications')}/>);
  expect(drawn(view)).toBe("the forms' intro");
});

it.each([['flat', off], ['cascade', on]] as const)('the weight section, %s: draws the intro handed to it', (_mode, trigger) => {
  const view = render(<MedicationSection place={place} writeMedication={vi.fn()} medications={[]} cascade={weightCascadeOn(trigger)} section={handed(null, trigger, 'weight-medications')}/>);
  expect(drawn(view)).toBe("the forms' intro");
});
