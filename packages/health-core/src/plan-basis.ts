// What the form reads from the plan (US-06 AC5, US-62 AC44): one composition, read by the web's
// HealthTool.tsx and the iPhone engine's my-data-forms.ts. Its own file: suggestions.ts, plan.ts
// and input-form.ts are over 500 lines and never grow.
import { lipidMarkerFor, medicinesShown, weightMedicationTrigger, type LipidMarker, type WeightMedicationTrigger } from './suggestions';
import { screeningAge } from './screening-rules';
import type { HealthInputs, HealthResults } from './types';

/** What the form reads from the plan, so it never recommends, targets or steps through what the plan does not
 *  (US-06 AC5): the plan's age, BMI, weight target (kg) and validated height (cm), which sets the vitals matrix's waist line. */
export type PlanBasis = Pick<HealthResults, 'age' | 'bmi' | 'idealBodyWeight' | 'heightCm'> & {
  weightMedTrigger: WeightMedicationTrigger;
  /** The plan's lipid marker: ApoB, then non-HDL, then LDL-c. */
  lipidMarker: LipidMarker | null;
  /** The age the screening cards read (screeningAge, UTC month): the screening questions read it too (US-23 AC6c). */
  screeningAge?: number;
};

/** The plan's results with the basis beside them. The medicine cards need a known age of 18 or over (US-07 AC6),
 *  so without one there is no trigger and no lipid marker. `inputs` and `now`: the ones the plan was made from. */
export function planBasisOf(inputs: HealthInputs, results: HealthResults, now: Date): HealthResults & PlanBasis {
  const medicines = medicinesShown(results);
  return {
    ...results, screeningAge: screeningAge(inputs, now),
    weightMedTrigger: medicines ? weightMedicationTrigger(inputs, results) : { on: false, reasons: [] },
    lipidMarker: medicines ? lipidMarkerFor(inputs, results) : null,
  };
}
