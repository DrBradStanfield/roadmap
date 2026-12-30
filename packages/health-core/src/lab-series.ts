import { compareLabels, groupedNumber } from './english';
import { LAB_GROUPS, LAB_PLAUSIBLE_RANGES, labSlotKey, labUnitRefusalNote, labUnitTaken, resolveLabCatalogEntry, displayLabUnit, type CountFault, type LabGroup, type LabGroupId } from './lab-catalog';
import { trendWindow } from './recent-trend';
import { printedRange } from './printed-range';
import { comparatorOf, limitText, type Comparator } from './lab-limits';
import { compareReadings } from './measurement-history';
import { isCoreRow } from './core-rows';

export function labValueLabel(metricName: string): string {
  return resolveLabCatalogEntry(metricName)?.label
    ?? metricName.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

export const LAB_DAY_REFUSAL = 'A lab value is for a real day, today or before.';
export const DAY_NOT_HAPPENED = 'That day has not happened yet.';

/** Never show the store’s refusal message. It is written for the assistant. */
export function labUnitRefusalLine(key: string, unit: string, fault?: CountFault, bound?: 'above' | 'below'): string {
  const entry = resolveLabCatalogEntry(key);
  const implausible = fault === 'implausible' ? labPlausibleNote(key, bound) : undefined;
  if (entry && implausible) return `${entry.label}: ${implausible}`;
  const note = labUnitRefusalNote(entry, unit, fault);
  if (fault === 'scale') return `${labValueLabel(key)}: ${note}.`;
  if (fault === 'ceiling') return `${note}.`;
  const takes = entry ? ` This test takes ${entry.unit}.` : '';
  const lead = labUnitTaken(entry, unit)
    ? `${labValueLabel(key)}: the number was not saved.`
    : !unit.trim()
      ? `${labValueLabel(key)}: no unit was printed, so it was not saved.${takes}`
      : `${labValueLabel(key)}: unit not recognised (${unit}). It was not saved.${takes}`;
  return note ? `${lead} ${note}.` : lead;
}

/** Names only the threshold crossed, never the patient's value. */
function labPlausibleNote(key: string, bound?: 'above' | 'below'): string | undefined {
  const entry = resolveLabCatalogEntry(key);
  const range = entry && bound ? LAB_PLAUSIBLE_RANGES[entry.key] : undefined;
  if (!entry || !range) return undefined;
  return `a value ${bound} ${labNumberText(bound === 'above' ? range.max : range.min)} ${entry.unit} is almost certainly a misread number or unit, so it was not saved. Check the report.`;
}

/** Pass units in order first seen, oldest report first. */
export function mixedUnitsNote(units: string[]): string {
  return `Units vary between reports (${units.map((u) => u || 'no unit').join(', ')}), so this test is not charted.`;
}

export function formatLabValue(v: number): string {
  const size = Math.abs(v);
  if (size >= 0.1 || size === 0 || !Number.isFinite(size)) return String(Math.round(v * 100) / 100);
  // toFixed throws past 100 digits; fall back to exponent form for tiny finite values.
  if (size < 1e-20) return String(Number(v.toPrecision(2)));
  // Two decimal places would show a suppressed TSH of 0.004 as zero.
  return v.toFixed(1 - Math.floor(Math.log10(size))).replace(/0+$/, '');
}

export function labNumberText(v: number): string {
  return groupedNumber(Number(formatLabValue(v)));
}

export function savedLabText(v: number, comparator?: Comparator): string {
  return comparator ? limitText(v, 0, comparator) : formatLabValue(v);
}

export type LabRowsGroupId = LabGroupId | 'other';
export type LabRowsIcon = LabGroup['icon'];

const OTHER_GROUP: { id: 'other'; label: string; icon: LabRowsIcon } = {
  id: 'other',
  label: 'Other tests',
  icon: 'flask',
};

export interface LabSeriesPoint {
  id: string;
  value: number;
  unit: string;
  recordedAt: string;
  /** Write time used to break ties in `recordedAt`. */
  createdAt?: string;
  /** Limit comparator; when set, `value` is the bound. */
  comparator?: Comparator;
}

export interface LabSeries {
  /** Stable `labSlotKey` used by merge. */
  seriesKey: string;
  label: string;
  /** Most recent point's display unit; check `mixedUnits` before assuming all points share it. */
  unit: string;
  mixedUnits: boolean;
  /** Ascending by `compareReadings` (oldest first). */
  points: LabSeriesPoint[];
}

export interface LabValueGroup {
  id: LabRowsGroupId;
  label: string;
  icon: LabRowsIcon;
  series: LabSeries[];
}

/** Omit `status` only for rows already filtered to active. */
export type LabValueRow = { id: string; metricName: string; value: number; unit: string; recordedAt: string; createdAt?: string; status?: string; comparator?: unknown };

export function groupLabValues(rows: LabValueRow[]): LabValueGroup[] {
  const seriesByGroup = new Map<LabRowsGroupId, Map<string, { label: string; points: LabSeriesPoint[] }>>();

  for (const row of rows) {
    if (row.status && row.status !== 'active') continue;
    const entry = resolveLabCatalogEntry(row.metricName);
    const groupId: LabRowsGroupId = entry ? entry.group : 'other';
    const seriesKey = labSlotKey(row.metricName);
    const label = entry ? entry.label : labValueLabel(row.metricName);

    let groupMap = seriesByGroup.get(groupId);
    if (!groupMap) { groupMap = new Map(); seriesByGroup.set(groupId, groupMap); }
    let series = groupMap.get(seriesKey);
    if (!series) { series = { label, points: [] }; groupMap.set(seriesKey, series); }
    // Convert on write only. Rows from another build can lack a unit.
    series.points.push({ id: row.id, value: row.value, unit: displayLabUnit(row.unit ?? '', entry), recordedAt: row.recordedAt, ...(row.createdAt ? { createdAt: row.createdAt } : {}), ...comparatorOf(row) });
  }

  const groupDefs: Array<{ id: LabRowsGroupId; label: string; icon: LabRowsIcon }> = [...LAB_GROUPS, OTHER_GROUP];

  const result: LabValueGroup[] = [];
  for (const def of groupDefs) {
    const groupMap = seriesByGroup.get(def.id);
    if (!groupMap || groupMap.size === 0) continue;
    const series: LabSeries[] = Array.from(groupMap.entries()).map(([seriesKey, s]) => {
      const points = [...s.points].sort(compareReadings);
      const units = new Set(points.map(p => p.unit));
      return {
        seriesKey,
        label: s.label,
        unit: points[points.length - 1].unit,
        mixedUnits: units.size > 1,
        points,
      };
    });
    series.sort((a, b) => compareLabels(a.label, b.label));
    result.push({ id: def.id, label: def.label, icon: def.icon, series });
  }
  return result;
}

export interface LabSeriesRow {
  seriesKey: string;
  label: string;
  unit: string;
  latest: { id: string; value: string; day: string };
  /** Prior value as reported, or null if single-point or `mixedUnits`. */
  previous: string | null;
  /** Newest report’s printed reference range, or null. */
  target: string | null;
  /** Recent values oldest first; empty when `mixedUnits`. */
  trend: number[];
  /** Marks which `trend` points are limits; omitted when `mixedUnits`. */
  trendLimits?: boolean[];
}

/** `exactOnly` excludes limits before the trend window is taken. */
export function labSeriesRows(rows: (LabValueRow & { referenceLow?: number | null; referenceHigh?: number | null })[], now = new Date(), exactOnly = false): LabSeriesRow[] {
  const byId = new Map(rows.map(v => [v.id, v]));
  const recent = trendWindow(now);
  const trendOf = (points: LabSeriesPoint[]) => {
    const shown = recent(exactOnly ? points.filter(p => !p.comparator) : points, p => p.recordedAt.slice(0, 10));
    return { trend: shown.map(p => p.value), trendLimits: shown.map(p => !!p.comparator) };
  };
  return groupLabValues(rows).flatMap(g => g.series).map(s => {
    const latest = s.points.at(-1)!;
    const previous = s.points.at(-2);
    const printed = byId.get(latest.id);
    const sameUnit = !s.mixedUnits;
    return {
      seriesKey: s.seriesKey,
      label: s.label,
      unit: s.unit,
      latest: { id: latest.id, value: savedLabText(latest.value, latest.comparator), day: latest.recordedAt.slice(0, 10) },
      previous: previous && sameUnit ? savedLabText(previous.value, previous.comparator) : null,
      target: printedRange(printed?.referenceLow ?? null, printed?.referenceHigh ?? null)?.bare ?? null,
      ...(sameUnit ? trendOf(s.points) : { trend: [] }),
    };
  });
}

export function labTestSeries(rows: ReadonlyArray<Parameters<typeof labSeriesRows>[0][number]>, now: Date): LabSeriesRow[] {
  return labSeriesRows(rows.filter((row) => !isCoreRow(row)), now, true);
}
