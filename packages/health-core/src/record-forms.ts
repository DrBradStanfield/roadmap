import { compareStored } from './record-time';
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

export interface SupplementRow {
  key: string;
  name: string;
  dose: number | null;
  unit: string | null;
  // Local day, YYYY-MM-DD. After a restart, use the latest start.
  startedDay: string;
  // Latest local stop day, YYYY-MM-DD. Null when active or no stop is recorded.
  stoppedDay: string | null;
}

export interface SupplementsView {
  intro: string;
  active: SupplementRow[];
  // Newest change first.
  stopped: SupplementRow[];
  // Catalogue entries not already taken, featured first.
  choices: Array<{ key: string; name: string; featured: boolean; dose: number | null; unit: string | null }>;
  units: string[];
  // Names a typed add would leave unchanged.
  takenNames: string[];
  layout: SupplementLayout;
}

export interface FormsView {
  medications: FormSection[];
  medicines: MedicineRow[];
  egfr: EgfrRow | null;
  screenings: FormSection[];
  // Why there are no screening questions. Null when there are questions.
  screeningNote: string | null;
  supplements: SupplementsView;
  // Allowed screening months, YYYY-MM, oldest first.
  months: { past: string[]; future: string[] };
}

// Migration keeps oddly shaped rows. One odd row must never lock the tab.
function supplementRow(row: RoadmapFile['supplements'][number], history: RoadmapFile['supplementHistory']): SupplementRow {
  const text = (value: unknown) => (typeof value === 'string' ? value : null);
  const day = (value: unknown) => {
    const stored = text(value) ?? '';
    return stored.length > 10 && !Number.isNaN(Date.parse(stored)) ? localDay(stored) : stored.slice(0, 10);
  };
  const changes = (type: string) => history.filter((h) => h.supplementKey === row.supplementKey && h.changeType === type).map((h) => text(h.updatedAt) ?? '').sort();
  const stops = changes('stopped');
  const restart = row.status === 'active' && stops.length > 0 ? changes('started').filter((at) => at > stops.at(-1)!).at(-1) : undefined;
  return {
    key: row.supplementKey, name: row.supplementName,
    dose: typeof row.doseValue === 'number' && Number.isFinite(row.doseValue) ? row.doseValue : null,
    unit: text(row.doseUnit), startedDay: day(restart ?? row.startedAt),
    stoppedDay: row.status === 'stopped' && stops.length > 0 ? day(stops.at(-1)) : null,
  };
}

function listable(file: RoadmapFile, status: 'active' | 'stopped') {
  return file.supplements.filter((s) => s.status === status && typeof s.supplementKey === 'string' && typeof s.supplementName === 'string');
}

// `derived` must be this record's plan inputs at `now`.
export function formsOf(file: RoadmapFile, now: string, derived?: PlanInputs): FormsView {
  return formsAndBasis(file, now, derived).forms;
}

// Check answers against the forms and write from the same answers.
// A null basis means the forms could not be built.
export function formsAndBasis(file: RoadmapFile, now: string, derived?: PlanInputs): { forms: FormsView; basis: MedicationInputs | null } {
  try {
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
    medications: recordMedicationForm(meds),
    medicines: recordMedicineRows(file.medications),
    egfr: egfrRow(file, now),
    ...recordScreeningForms(file, new Date(now), derived),
    supplements: {
      intro: SUPPLEMENT_TEXT.intro,
      active: active.map((s) => supplementRow(s, file.supplementHistory)),
      stopped: listable(file, 'stopped').sort((a, b) => compareStored(String(b.updatedAt ?? ''), String(a.updatedAt ?? ''))).map((s) => supplementRow(s, file.supplementHistory)),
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
