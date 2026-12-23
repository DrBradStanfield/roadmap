import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { dayOf, localDay } from '@roadmap/health-core/merge';
import { planInputsFrom } from '@roadmap/health-core/plan';
import { healthyWaistBelow } from '@roadmap/health-core/row-target';
import { statTiles, type StatTile } from '@roadmap/health-core/stat-tiles';
import type { HealthInputs } from '@roadmap/health-core/types';
import { type UnitSystem } from '@roadmap/health-core/units';
import { getDisplayLabel } from '@roadmap/health-core/units-display';
import { detectUnitSystem } from '@roadmap/health-core/units-locale';
import { validateHealthInputs } from '@roadmap/health-core/validation';
import { saveTasksToStore } from '../hooks/useLongitudinalSave';
import { activeRowIndex, slotOf, type SaveTask } from '../lib/matrix-save';
import {
  correctValue, countMeasuresAdded, currentSaveStatus, flushRoadmapStore, getBackendKind, getInitialInputsSync,
  loadAllHistorySync, loadLatestMeasurementsSync, saveChangedMeasurements,
} from '../lib/roadmap-data';
import { healthWritesAllowed, loadUnitPreference } from '../lib/storage';
import { INPUT_OF, type Field, type Measured } from './boxes';

const DAY_FIELDS = ['weight', 'waist'] as const;
type DayField = (typeof DAY_FIELDS)[number];

export interface SeenRow { id: string | null; day: string }

/** Values the person saw; a save replaces only these, and a row from another day expects none today. */
export interface Seen {
  heightCm?: number; rows: Record<DayField, SeenRow>;
  /** Entries staged by a failed save, counted by the next save that lands. */
  pending?: Staged;
}
export interface Staged { saved: Field[]; inserted: string[] }

export function startingUnits(): UnitSystem {
  return getInitialInputsSync().unitSystem ?? loadUnitPreference() ?? detectUnitSystem();
}

export function recordMeasured(): Measured {
  const latest = loadLatestMeasurementsSync();
  const rowOf = (metric: DayField) => latest?.previousMeasurements.find((m) => m.metricType === metric)?.value;
  const out: Measured = {};
  const heightCm = getInitialInputsSync().heightCm;
  if (heightCm !== undefined) out.heightCm = heightCm;
  const weightKg = rowOf('weight'), waistCm = rowOf('waist');
  if (weightKg !== undefined) out.weightKg = weightKg;
  if (waistCm !== undefined) out.waistCm = waistCm;
  return out;
}

export function recordDays(): Partial<Record<DayField, string>> {
  const latest = loadLatestMeasurementsSync()?.previousMeasurements ?? [];
  const out: Partial<Record<DayField, string>> = {};
  for (const field of DAY_FIELDS) {
    const row = latest.find((m) => m.metricType === field);
    if (row) out[field] = dayOf(row.recordedAt);
  }
  return out;
}

function todaysRowsNow(): Map<DayField, { id: string; value: number }> {
  const index = activeRowIndex(loadAllHistorySync());
  const today = localDay(new Date());
  const out = new Map<DayField, { id: string; value: number }>();
  for (const field of DAY_FIELDS) {
    const row = index.get(slotOf(today, field));
    if (row) out.set(field, { id: row.id, value: row.value });
  }
  return out;
}

export function seenNow(): Seen {
  return seenWith({ rows: { weight: { id: null, day: '' }, waist: { id: null, day: '' } } }, new Set<Field>(['height', 'weight', 'waist']));
}

export function seenWith(seen: Seen, fields: ReadonlySet<Field>): Seen {
  const rows = todaysRowsNow(), day = localDay(new Date());
  const next: Seen = { ...seen, rows: { ...seen.rows } };
  if (fields.has('height')) next.heightCm = getInitialInputsSync().heightCm;
  for (const field of DAY_FIELDS) if (fields.has(field)) next.rows[field] = { id: rows.get(field)?.id ?? null, day };
  return next;
}

export interface Results {
  whtr?: StatTile;
  bmi?: StatTile;
  // Waist threshold in the displayed unit. Only height is needed.
  target: string;
}

export function resultsFor(values: Measured, system: UnitSystem): Results | null {
  const { sex, birthYear, birthMonth } = getInitialInputsSync();
  const inputs: Partial<HealthInputs> = { sex, birthYear, birthMonth, ...values };
  const planInputs = planInputsFrom(inputs, validateHealthInputs(inputs));
  if (!planInputs) return null;
  const tiles = statTiles(calculateHealthResults(planInputs, system), { unitSystem: system, sex: planInputs.sex });
  const target = `<${healthyWaistBelow(planInputs.heightCm, system)} ${getDisplayLabel('waist', system)}`;
  return { whtr: tiles.find((t) => t.key === 'whtr'), bmi: tiles.find((t) => t.key === 'bmi'), target };
}

// Stored includes the device fallback and no write. Only inserts and corrections count as saved.
// Changed fields no longer match what was seen. Refused fields were rejected by the store.
export type SaveOutcome =
  | { kind: 'stored'; saved: Field[]; changed: Field[]; refused: Field[] }
  | { kind: 'failed'; staged: Staged };

// Pass valid values and mark only typed fields as entered. Never save a prefill alone.
// Pass the erase shown at the Save press. A different erase must refuse the write.
export async function saveMeasured(values: Measured, entered: Set<Field>, seen: Seen, system: UnitSystem, erase: string): Promise<SaveOutcome> {
  const none: Staged = { saved: [], inserted: [] };
  if (getBackendKind() === 'local' && !healthWritesAllowed()) return { kind: 'failed', staged: none };
  const saved: Field[] = [], changed: Field[] = [], refused: Field[] = [];
  // Stage height and day values before the first await so both flush together.
  let profile: ReturnType<typeof saveChangedMeasurements> | undefined;
  if (entered.has('height') && values.heightCm !== undefined) {
    const recorded = getInitialInputsSync().heightCm;
    if (recorded !== seen.heightCm) changed.push('height');
    else if (values.heightCm !== recorded) profile = saveChangedMeasurements({ heightCm: values.heightCm }, { heightCm: recorded }, erase);
  }
  const today = localDay(new Date());
  const expected = (field: DayField) => (seen.rows[field].day === today ? seen.rows[field].id : null);
  const tasks: SaveTask[] = DAY_FIELDS.flatMap((field): SaveTask[] => {
    const value = values[INPUT_OF[field]];
    if (!entered.has(field) || value === undefined) return [];
    // Pass the typed unit so unchanged-value comparison matches the full app.
    return [{ date: today, values: { [field]: value }, expected: { [field]: expected(field) }, unit: system }];
  });
  const before = todaysRowsNow();
  // Defer counting (`false`) until the flush keeps the row.
  const [height, answers] = await Promise.all([profile, saveTasksToStore(tasks, erase, correctValue, false)]);
  if (height && !height.ok) return { kind: 'failed', staged: none };
  if (height) (height.refused ? refused : saved).push('height');
  const after = todaysRowsNow();
  const inserted: string[] = [];
  for (const task of tasks) {
    const field = Object.keys(task.values)[0] as DayField;
    const answer = answers.get(slotOf(today, field));
    if (answer === 'changed') changed.push(field);
    else if (answer !== undefined) refused.push(field);
    else if (after.get(field)?.id !== before.get(field)?.id) {
      saved.push(field);
      if (!before.get(field)) inserted.push(after.get(field)!.id);
    }
  }
  try {
    await flushRoadmapStore();
  } catch {
    // A failed cloud write counts as stored only if the device copy holds the changes.
    if (currentSaveStatus() !== 'not-saved-on-device') return { kind: 'failed', staged: { saved, inserted } };
  }
  for (const field of seen.pending?.saved ?? []) if (!saved.includes(field) && !changed.includes(field) && !refused.includes(field)) saved.push(field);
  inserted.push(...(seen.pending?.inserted ?? []));
  countMeasuresAdded(loadAllHistorySync().filter((row) => inserted.includes(row.id)));
  return { kind: 'stored', saved, changed, refused };
}

// On retry, adopt only values matching the person's entries so they cannot conflict with themselves.
export function seenAfterFailure(seen: Seen, values: Measured, entered: Set<Field>, staged: Staged): Seen {
  const rows = todaysRowsNow(), day = localDay(new Date());
  const next: Seen = { ...seen, rows: { ...seen.rows } };
  if (entered.has('height') && getInitialInputsSync().heightCm === values.heightCm) next.heightCm = values.heightCm;
  for (const field of DAY_FIELDS) {
    const row = rows.get(field);
    if (entered.has(field) && row && row.value === values[INPUT_OF[field]]) next.rows[field] = { id: row.id, day };
  }
  next.pending = {
    saved: [...new Set([...(seen.pending?.saved ?? []), ...staged.saved])],
    inserted: [...new Set([...(seen.pending?.inserted ?? []), ...staged.inserted])],
  };
  return next;
}

// Reject whitespace and controls in the raw path. Browsers strip tabs and newlines.
// Check the rendered path again because "/.//host" normalises to "//host".
export function safeHref(raw: string | undefined, origin = window.location.origin): string | null {
  // eslint-disable-next-line no-control-regex
  const local = (path: string) => path.startsWith('/') && !path.startsWith('//') && !path.startsWith('/\\') && !/[\s\u0000-\u001f\u007f]/.test(path);
  if (!raw || !local(raw)) return null;
  try {
    const url = new URL(raw, origin);
    const path = url.pathname + url.search + url.hash;
    return url.origin === origin && local(path) && new URL(path, origin).origin === origin ? path : null;
  } catch {
    return null;
  }
}
