import { lipidMarkerFor, medicinesShown, weightMedicationTrigger, type LipidMarker, type WeightMedicationTrigger } from './suggestions';
import { screeningAge } from './screening-rules';
import type { HealthInputs, HealthResults } from './types';

// idealBodyWeight is the weight target in kg. Validated height sets the waist line.
export type PlanBasis = Pick<HealthResults, 'age' | 'bmi' | 'idealBodyWeight' | 'heightCm'> & {
  weightMedTrigger: WeightMedicationTrigger;
  // ApoB, then non-HDL, then LDL-c.
  lipidMarker: LipidMarker | null;
  // Age by UTC month for screening cards and questions.
  screeningAge?: number | undefined;
};

// Use the same inputs and now that produced results.
// The medicine trigger and lipid marker require a known age of 18 or over.
export function planBasisOf(inputs: HealthInputs, results: HealthResults, now: Date): HealthResults & PlanBasis {
  const medicines = medicinesShown(results);
  return {
    ...results, screeningAge: screeningAge(inputs, now),
    weightMedTrigger: medicines ? weightMedicationTrigger(inputs, results) : { on: false, reasons: [] },
    lipidMarker: medicines ? lipidMarkerFor(inputs, results) : null,
  };
}
