import { birthInBounds } from './calc-basic';
import { rawDose } from './mappings';
import { screeningForm, type FormSection } from './input-form';
import { derivePlanInputs, type PlanInputs } from './plan-inputs';
import type { RoadmapFile } from './roadmap-file';
import { ruleOf, screeningAge } from './screening-rules';
import { screeningNote } from './screening-note';

const RECORD_SCREENING_INTRO = 'Schedules follow published guidelines, named on each test. Discuss all screening decisions with your doctor.';

// Omit Dr Brad's earlier colorectal start here because every user sees it in a fixed note.
const AGE_PICKED_VIEW = new Set(ruleOf('colorectal').notes.flatMap((n) => ('below' in n && n.below !== undefined ? [n.text] : [])));

export interface RecordScreeningForms {
  screenings: FormSection[];
  screeningNote: string | null;
}

// If supplied, derived must be the record's inputs at now.
export function recordScreeningForms(file: RoadmapFile, now: Date, derived: PlanInputs = derivePlanInputs(file, rawDose, now)): RecordScreeningForms {
  const { inputs, screenings } = derived;
  const age = screeningAge(birthInBounds(inputs, now), now);
  const sections = screeningForm(age, inputs.sex, screenings, 'record').map((section) => ({
    ...section,
    ...(section.id === 'cancer-screening' ? { intro: RECORD_SCREENING_INTRO } : {}),
    groups: section.groups.map((g) => ({
      ...g,
      // Keep the stop note from 80 and omit the age-based view at 70 to 79.
      notes: g.id === 'prostate' && age !== undefined && age >= 70 && age < 80 ? [] : g.notes.filter((n) => !AGE_PICKED_VIEW.has(n)),
      fields: g.fields.map((f) => (f.kind === 'measurement' ? { ...f, hint: undefined } : f)),
    })),
  }));
  return { screenings: sections, screeningNote: screeningNote(age, inputs.sex, sections) };
}
