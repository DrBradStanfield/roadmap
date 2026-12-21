// Build the medicine, screening and supplement forms for the iPhone engine today
// and the web next (US-25 AC8, US-77). The screening questions follow age and sex.
import type { RoadmapFile } from './roadmap-file';
import type { PlanInputs } from './plan-inputs';
import { recordMedicationForm } from './record-medication-form';
import { recordMedicineRows, type MedicineRow } from './record-medicine-rows';
import { SUPPLEMENT_DOSE_UNITS, SUPPLEMENT_TEXT, supplementLayout, takenSupplementNames, screeningMonths, type FormSection, type SupplementLayout } from './input-form';
import { recordScreeningForms } from './record-screening-form';
import { SUPPLEMENT_OPTIONS, type MedicationInputs } from './types';
import { localDay } from './merge';
import { medicationsToInputs } from './mappings';
import { savedDoseMg } from './chat-edit-dose';
import { egfrRow, type EgfrRow } from './record-derived-rows';

/** A supplement as the tab lists it. */
export interface SupplementRow {
  key: string;
  name: string;
  dose: number | null;
  unit: string | null;
  /** YYYY-MM-DD, the phone's own day (US-73 AC10b) */
  startedDay: string;
  /** A stopped one's latest stop, YYYY-MM-DD on the phone; null when active or no stop is recorded. */
  stoppedDay: string | null;
}

export interface SupplementsView {
  intro: string;
  active: SupplementRow[];
  /** Stopped ones, newest change first, so one can be taken again in a tap. */
  stopped: SupplementRow[];
  /** The catalogue not already taken: featured first (the web's quick-add chips), then the rest. */
  choices: Array<{ key: string; name: string; featured: boolean; dose: number | null; unit: string | null }>;
  units: string[];
  /** Names a typed add would leave as they are (health-core takenSupplementNames, US-06 AC29): the add sheet hides Add for one. */
  takenNames: string[];
  /** The Supplements topic's order, headings and add words (health-core supplementLayout, US-73 AC19). */
  layout: SupplementLayout;
}

export interface FormsView {
  medications: FormSection[];
  /** The record's medicines as class rows, one sheet each (record-medicine-rows.ts, Brad 2026-12-09). */
  medicines: MedicineRow[];
  /** The eGFR row as main draws it under creatinine (Brad 2026-12-09): the newest point of health-core egfrSeries, the
   *  lab's eGFR or ours from the core creatinine as main's plan picks it, a plain number with its source, previous value
   *  and trend; no stage word, colour or range. Null without a point. */
  egfr: EgfrRow | null;
  screenings: FormSection[];
  /** Why there are no screening questions, in plain words; null when there are. */
  screeningNote: string | null;
  supplements: SupplementsView;
  /** The months a past or future screening date may name, YYYY-MM, oldest first. */
  months: { past: string[]; future: string[] };
}

/**
 * A supplement row as the tab lists it. The migration keeps rows in odd
 * shapes (hand edits, other writers), so each field is read defensively:
 * one odd row must never lock the tab.
 */
function supplementRow(row: RoadmapFile['supplements'][number], history: RoadmapFile['supplementHistory']): SupplementRow {
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  // An instant shows on the phone's own day (US-73 AC10b); a bare day, or text that is no date, as stored.
  const day = (value: unknown) => {
    const stored = text(value) ?? '';
    return stored.length > 10 && !Number.isNaN(Date.parse(stored)) ? localDay(stored) : stored.slice(0, 10);
  };
  const changes = (type: string) => history.filter((h) => h.supplementKey === row.supplementKey && h.changeType === type).map((h) => text(h.updatedAt) ?? '').sort();
  const stops = changes('stopped');
  // One taken again after a stop is "Since" that day, not its first start (Brad 2026-11-06).
  const restart = row.status === 'active' && stops.length > 0 ? changes('started').filter((at) => at > stops.at(-1)!).at(-1) : undefined;
  return {
    key: row.supplementKey, name: row.supplementName,
    dose: typeof row.doseValue === 'number' && Number.isFinite(row.doseValue) ? row.doseValue : null,
    unit: text(row.doseUnit), startedDay: day(restart ?? row.startedAt),
    stoppedDay: row.status === 'stopped' && stops.length > 0 ? day(stops.at(-1)) : null,
  };
}

/** Supplements with a usable key and name, as medicationsToInputs skips a nameless medication. */
function listable(file: RoadmapFile, status: 'active' | 'stopped') {
  return file.supplements.filter((s) => s.status === status && typeof s.supplementKey === 'string' && typeof s.supplementName === 'string');
}

/**
 * The questions for this record. A record these cannot be built from (an odd
 * row this code did not foresee) gets no questions and a plain note, so the
 * rest of My data still opens and saves (adversary R2). `derived`: the record's plan inputs at `now`,
 * when the caller has them already (US-25 AC58).
 */
export function formsOf(file: RoadmapFile, now: string, derived?: PlanInputs): FormsView {
  return formsAndBasis(file, now, derived).forms;
}

/** The forms, and the answers they were built on (null when they could not be): an
 *  answer is checked against the forms and written from the same answers. */
export function formsAndBasis(file: RoadmapFile, now: string, derived?: PlanInputs): { forms: FormsView; basis: MedicationInputs | null } {
  try {
    // What the medicine questions read: the record's answers, as the plan reads them.
    const basis = medicationsToInputs(file.medications, savedDoseMg);
    return { forms: buildForms(file, now, basis, derived), basis };
  } catch {
    return {
      forms: {
        medications: [], medicines: [], egfr: null, screenings: [],
        screeningNote: 'Your medication, screening and supplement answers could not be read from this record.',
        supplements: { intro: SUPPLEMENT_TEXT.intro, active: [], stopped: [], choices: [], units: [...SUPPLEMENT_DOSE_UNITS], takenNames: [], layout: supplementLayout(0) },
        months: { past: [], future: [] },
      },
      basis: null,
    };
  }
}

function buildForms(file: RoadmapFile, now: string, meds: MedicationInputs, derived?: PlanInputs): FormsView {
  const taking = new Set(file.supplements.filter((s) => s.status === 'active').map((s) => s.supplementKey));
  const featuredFirst = [...SUPPLEMENT_OPTIONS].sort((a, b) => Number(b.category === 'featured') - Number(a.category === 'featured'));
  const today = localDay(new Date(now));
  const active = listable(file, 'active');
  return {
    // The plain medicine form, then the record's screening questions by age and sex (record-screening-form.ts).
    medications: recordMedicationForm(meds),
    medicines: recordMedicineRows(file.medications),
    egfr: egfrRow(file, now),
    ...recordScreeningForms(file, new Date(now), derived),
    supplements: {
      intro: SUPPLEMENT_TEXT.intro,
      active: active.map((s) => supplementRow(s, file.supplementHistory)),
      stopped: listable(file, 'stopped').sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''))).map((s) => supplementRow(s, file.supplementHistory)),
      choices: featuredFirst.filter((o) => !taking.has(o.key)).map((o) => ({
        key: o.key, name: o.name, featured: o.category === 'featured', dose: o.defaultDose ?? null, unit: o.defaultUnit ?? null,
      })),
      units: [...SUPPLEMENT_DOSE_UNITS],
      takenNames: takenSupplementNames(file.supplements),
      layout: supplementLayout(active.length),
    },
    months: { past: screeningMonths('past', today), future: screeningMonths('future', today) },
  };
}
