// InputPanel's props for a test, with the forms HealthTool would hand it (US-30 AC13): health-core's planForms
// over the same inputs merged with the saved values under them (HealthTool's effectiveInputs), answers and plan
// basis, with HealthTool's unit rule (a field's chip, else the page's units).
import { medicationsToInputs, mergeLongitudinalInputs, screeningsToInputs, METRIC_TO_FIELD, type ApiMeasurement, type ApiMedication, type ApiScreening } from '@roadmap/health-core/mappings';
import { medicineInputs, planForms, type PlanForms, type PlanFormsInput } from '@roadmap/health-core/plan-forms';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { UnitSystem } from '@roadmap/health-core/units';

interface PanelSource {
  inputs: Partial<HealthInputs>;
  previousMeasurements?: ApiMeasurement[];
  medications: ApiMedication[];
  screenings?: ApiScreening[];
  planBasis: PlanFormsInput['planBasis'];
  unitSystem: UnitSystem;
  unitOverrides?: Record<string, UnitSystem>;
}

/** The props with `forms` added. Typed loosely, as the tests' prop literals are (their unit strings widen). */
export function withForms<P extends object>(props: P): P & { forms: PlanForms } {
  const { inputs, previousMeasurements = [], medications, screenings = [], planBasis, unitSystem, unitOverrides = {} } = props as unknown as PanelSource;
  const { waistCm: _waist, systolicBp: _sys, diastolicBp: _dia, ...confirmed } = inputs;
  return { ...props, forms: planForms({ ...medicineInputs(mergeLongitudinalInputs(confirmed, previousMeasurements)), medications: medicationsToInputs(medications), screenings: screeningsToInputs(screenings),
    planBasis, sex: inputs.sex, unitFor: (metric) => unitOverrides[METRIC_TO_FIELD[metric]] ?? unitSystem }) };
}
