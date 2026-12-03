// The form's medicine and screening questions (US-62 AC20, AC40), built once for the web page and the
// iPhone engine (US-30 AC11): the web's HealthTool.tsx hands them to usePlanView, which places a
// suggestion on the question that asks it, and the engine's my-data-forms.ts sends them to the app.
// Each client passes what differs: its own answers and inputs, and its own unit rule (the web's field
// chips, the engine's metric choices).
import { screeningForm, type FormSection } from './input-form';
import { medicationForm } from './medication-form';
import { screeningNote } from './screening-note';
import type { PlanBasis } from './plan-basis';
import type { HealthInputs, MedicationInputs, ScreeningInputs } from './types';
import type { MetricType, UnitSystem } from './units';

/** Which values open the medicine questions without a cascade: any lipid; HbA1c, triglycerides, or weight with height. */
export function medicineInputs(e: Partial<HealthInputs>): { hasLipidInput: boolean; hasWeightInput: boolean } {
  return {
    hasLipidInput: e.apoB !== undefined || e.ldlC !== undefined || e.totalCholesterol !== undefined || e.hdlC !== undefined,
    hasWeightInput: e.hba1c !== undefined || e.triglycerides !== undefined || (e.weightKg !== undefined && e.heightCm !== undefined),
  };
}

export interface PlanFormsInput extends ReturnType<typeof medicineInputs> {
  medications: MedicationInputs;
  screenings: ScreeningInputs;
  /** The plan's basis; null without a plan, which gives no age and no cascades. */
  planBasis: Partial<Pick<PlanBasis, 'screeningAge' | 'bmi' | 'lipidMarker' | 'weightMedTrigger'>> | null;
  sex: HealthInputs['sex'];
  /** The units a medicine question's target reads in. */
  unitFor: (metric: MetricType) => UnitSystem;
}

/** The form's questions, and Cancer screening's note where none of its questions applies (US-62 AC41). */
export interface PlanForms {
  medications: FormSection[];
  screenings: FormSection[];
  screeningNote: string | null;
}

export function planForms({ medications, screenings, planBasis, sex, unitFor, hasLipidInput, hasWeightInput }: PlanFormsInput): PlanForms {
  // One age for the form and its note, so the note shows exactly when the form has no question.
  const age = planBasis?.screeningAge;
  const screeningSections = screeningForm(age, sex, screenings);
  return {
    medications: medicationForm(medications, {
      lipidMarker: planBasis?.lipidMarker ?? null,
      weightMedTrigger: planBasis?.weightMedTrigger ?? { on: false, reasons: [] },
      bmi: planBasis?.bmi,
      hasLipidInput,
      hasWeightInput,
      unitFor,
    }),
    screenings: screeningSections,
    screeningNote: screeningNote(age, sex, screeningSections),
  };
}
