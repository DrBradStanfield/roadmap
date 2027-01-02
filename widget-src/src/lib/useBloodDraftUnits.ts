import { useEffect, useRef } from 'react';
import type { LpaUnit, MetricType, UnitSystem } from '@roadmap/health-core/units';
import type { UnitSwitchListener } from '../hooks/useUnits';
import { type CellUnit, cellText, cellToSI, validateTypedValue } from './blood-test-cell';
import { useLpaUnit } from './lpa-unit';
import type { CellRef } from './useMatrixDraft';

const UNCLEAR_UNIT = 'Re-enter this value: its unit is unclear after an update.';

type Cell = CellRef<MetricType>;
export type FieldUnitToggle = (field: string) => { from: UnitSystem; to: UnitSystem };
export type UnitSwitchSource = (listener: UnitSwitchListener) => () => void;

export function useBloodDraftUnits({ rows, unitSystem, unitOverrides, onToggleFieldUnit, onUnitSwitch, unitOf, lpaUnitOf, restamp }: {
  rows: Array<{ metric: MetricType; field: string }>;
  unitSystem: UnitSystem;
  unitOverrides: Record<string, UnitSystem>;
  onToggleFieldUnit: FieldUnitToggle;
  onUnitSwitch?: UnitSwitchSource;
  unitOf: (cell: Cell) => UnitSystem | undefined;
  lpaUnitOf: (cell: Cell) => LpaUnit | undefined;
  // Only restamp cells typed by hand on this page. Chat and restored cells keep their quantity.
  // Units from the record must never reinterpret a typed number.
  restamp: (key: MetricType, from: CellUnit, to: CellUnit) => void;
}) {
  const [lpaUnit, chooseLpaUnit] = useLpaUnit(unitSystem);
  const fieldUnit = (field: string): CellUnit => (field === 'lpa' ? lpaUnit : unitOverrides[field] ?? unitSystem);
  const pickLpaUnit = (unit: LpaUnit) => {
    restamp('lpa', lpaUnit, unit);
    chooseLpaUnit(unit);
  };
  // Use the toggle's { from, to } so remote units landing mid-press do not change the restamp.
  const toggleUnit = (metric: MetricType, field: string) => {
    const { from, to } = onToggleFieldUnit(field);
    restamp(metric, from, to);
  };
  // A local switch reinterprets drafts that could not be committed on leaving the matrix.
  // Lp(a) keeps its own unit.
  const switchSystem = useRef<UnitSwitchListener>(() => {});
  switchSystem.current = (_from, to) => {
    for (const { metric, field } of rows) if (metric !== 'lpa' && fieldUnit(field) !== to) restamp(metric, fieldUnit(field), to);
  };
  useEffect(() => onUnitSwitch?.((from, to) => switchSystem.current(from, to)), [onUnitSwitch]);
  // Never fall back to fieldUnit for Lp(a): an unstamped restored value must be re-entered, not guessed.
  const read = (column: string | null, metric: MetricType, field: string, typed: string) => {
    const display = fieldUnit(field);
    const unit = metric === 'lpa' ? lpaUnitOf([column, metric]) : unitOf([column, metric]) ?? display;
    const checked = unit && validateTypedValue(metric, typed, unit);
    const error = typed && !unit ? UNCLEAR_UNIT : checked?.error ?? null;
    const si = unit && checked?.number !== undefined ? cellToSI(metric, checked.number, unit) : null;
    const value = unit === display || si === null ? typed : cellText(metric, si, display);
    return { unit: unit ?? display, value, number: checked?.number, error, si: error ? null : si };
  };
  return { lpaUnit, pickLpaUnit, toggleUnit, fieldUnit, read };
}
