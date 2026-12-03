// @vitest-environment jsdom
/** US-30 AC13: each medicine section draws the intro it is handed (InputPanel hands it the one in HealthTool's
 *  forms), in flat and in cascade mode; it composes none of its own. Synthetic values. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { LipidMarker, WeightMedicationTrigger } from '@roadmap/health-core/suggestions';
import { LipidMedications } from './LipidMedications';
import { WeightMedications } from './WeightMedications';
import type { Placement } from './MyHealth';

afterEach(cleanup);

const place: Placement = { on: () => null, in: () => null, noteShown: () => false };
const elevated: LipidMarker = { kind: 'ldl', label: 'LDL', value: 4.2, target: 2.6, elevated: true };
const on: WeightMedicationTrigger = { on: true, reasons: [] };
const drawn = (view: ReturnType<typeof render>) => view.container.querySelector('.health-section-desc')?.textContent;

it.each([['flat', null], ['cascade', elevated]] as const)('the cholesterol section, %s: draws the intro handed to it', (_mode, marker) => {
  const view = render(<LipidMedications place={place} writeMedication={vi.fn()} medications={[]} lipidMarker={marker} intro="the forms' intro"/>);
  expect(drawn(view)).toBe("the forms' intro");
});

it.each([['flat', undefined], ['cascade', on]] as const)('the weight section, %s: draws the intro handed to it', (_mode, trigger) => {
  const view = render(<WeightMedications place={place} writeMedication={vi.fn()} medications={[]} weightMedTrigger={trigger} intro="the forms' intro"/>);
  expect(drawn(view)).toBe("the forms' intro");
});
