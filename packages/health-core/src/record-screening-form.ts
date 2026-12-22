// The record profile's screening questions (US-77): the web form's own questions and note (input-form.ts
// screeningForm, screening-note.ts), for record keeping: the method, the last date, the result and the follow-up the
// person types. One change: the group note that gives Dr Brad's colorectal start by the person's age is left out,
// because his view is a fixed note every user gets (record-screening.ts RECORD_SCREENING_VIEWS). The iPhone engine
// draws these and checks an answer against them; the record plan does not import this file.
import { birthInBounds } from './calc-basic';
import { rawDose } from './mappings';
import { screeningForm, type FormSection } from './input-form';
import { derivePlanInputs, type PlanInputs } from './plan-inputs';
import type { RoadmapFile } from './roadmap-file';
import { ruleOf, screeningAge } from './screening-rules';
import { screeningNote } from './screening-note';

/** The record's screening footer (Brad 2026-12-10): each test names its authority on its row and card. */
const RECORD_SCREENING_INTRO = 'Schedules follow published guidelines, named on each test. Discuss all screening decisions with your doctor.';

/** The colorectal notes picked by an age below the authority's start: Dr Brad's earlier start. */
const AGE_PICKED_VIEW = new Set(ruleOf('colorectal').notes.flatMap((n) => ('below' in n && n.below !== undefined ? [n.text] : [])));

export interface RecordScreeningForms {
  screenings: FormSection[];
  /** Cancer screening's note where none of its questions applies (US-62 AC41); null otherwise. */
  screeningNote: string | null;
}

/** The screening questions for `file` at `now`, with the age every screening gate reads (US-23 AC6c), from the birth the plan keeps (AC6d).
 *  `derived`: the record's inputs at `now`, when the caller has them already. */
export function recordScreeningForms(file: RoadmapFile, now: Date, derived: PlanInputs = derivePlanInputs(file, rawDose, now)): RecordScreeningForms {
  const { inputs, screenings } = derived;
  const age = screeningAge(birthInBounds(inputs, now), now);
  const sections = screeningForm(age, inputs.sex, screenings).map((section) => ({
    ...section,
    ...(section.id === 'cancer-screening' ? { intro: RECORD_SCREENING_INTRO } : {}),
    // No reference line beside a recorded PSA: the record shows a value as recorded, with no cutoff (Brad 2026-12-09).
    groups: section.groups.map((g) => ({
      ...g,
      notes: g.notes.filter((n) => !AGE_PICKED_VIEW.has(n)),
      fields: g.fields.map((f) => (f.kind === 'measurement' ? { ...f, hint: undefined } : f)),
    })),
  }));
  return { screenings: sections, screeningNote: screeningNote(age, inputs.sex, sections) };
}
