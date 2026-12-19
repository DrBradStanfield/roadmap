import { screeningsToInputs, type ApiScreening } from '@roadmap/health-core/mappings';
import { recordScreeningForms } from '@roadmap/health-core/record-screening-form';
import { createEmptyFile } from '@roadmap/health-core/roadmap-file';
import type { HealthInputs } from '@roadmap/health-core/types';

/** Give the record builder the age specified by the panel fixture at its test clock. */
export function panelForms(age: number | undefined, sex: HealthInputs['sex'], rows: ApiScreening[]) {
  const now = new Date();
  const file = createEmptyFile({ deviceId: 'panel', now: now.toISOString() });
  return recordScreeningForms(file, now, {
    inputs: { sex, birthYear: age === undefined ? undefined : now.getUTCFullYear() - age },
    unitSystem: 'si', screenings: screeningsToInputs(rows, now), medications: {}, currentRows: [],
  });
}

export function withForms<P extends object>(props: P) {
  const { inputs, screenings = [], planBasis } = props as {
    inputs: Partial<HealthInputs>; screenings?: ApiScreening[]; planBasis?: { screeningAge?: number } | null;
  };
  return { ...props, forms: panelForms(planBasis?.screeningAge, inputs.sex, screenings) };
}
