import { METRIC_LABELS } from './mappings';
import { isCoreRow } from './blood-tests';
import { DAY_NOT_HAPPENED, labValueLabel, savedLabText } from './lab-series';
import type { FileLabValue, FileMeasurement } from './roadmap-file';
import type { MetricType } from './units';
import type { MoveKeep, MovePlan, MoveRejection } from './record-edits';
import { cellLabel, limitCellText, type CellUnit } from './cell-unit';
import { SHORT_MONTHS } from './record-time';

type Row = FileMeasurement | FileLabValue;

export const MOVE_TITLE = "Change this test's date";
export const MOVE_CHANGED = 'This test changed on another device, so nothing moved.';

export function headerDay(date: string): [string, string] {
  const d = new Date(date + 'T00:00');
  return [`${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}`, `'${String(d.getFullYear()).slice(-2)}`];
}

export const shortDay = (day: string) => headerDay(day).join(' ');

// A core blood test is a flagged lab row. Null means an extra lab row.
export const coreOf = (row: Row): MetricType | null => ('metricName' in row && isCoreRow(row) ? row.metricName as MetricType : null);

const nameOf = (row: Row) => {
  const metric = coreOf(row);
  return metric ? METRIC_LABELS[metric] ?? metric : labValueLabel((row as FileLabValue).metricName);
};

export function refusalText(refusal: MoveRejection): string {
  switch (refusal.reason) {
    case 'same-day': return 'The test is already on that day.';
    case 'future-date': return DAY_NOT_HAPPENED;
    case 'invalid-date': return 'That is not a date.';
    case 'empty-day': return 'No blood test is saved on that day.';
    case 'duplicate-slot': {
      const row = refusal.existing!;
      return `This test has two values for ${nameOf(row)} on ${shortDay(row.recordedAt.slice(0, 10))}. Correct one first.`;
    }
    default: return refusal.message;
  }
}

export function moveRefusal(refusal: MoveRejection) {
  return refusal.reason === 'value-changed' ? { status: 'changed' as const } : { status: 'invalid' as const, refusal };
}

export function moveAnswers(plan: MovePlan, answers: MoveKeep): MoveKeep {
  return Object.fromEntries(plan.clashes.map(({ held }) => [held.id, answers[held.id]]));
}

export function canMove(plan: MovePlan, answers: MoveKeep, lpaWaits: boolean) {
  return !lpaWaits && plan.clashes.every(({ held }) => answers[held.id] === 'held' || answers[held.id] === 'moving');
}

export function moveTestView(plan: MovePlan, { from, unitOf }: { from: string; unitOf: (metric: MetricType) => CellUnit }) {
  const valueOf = (row: Row) => {
    const metric = coreOf(row);
    if (!metric) return `${savedLabText(row.value, row.comparator)} ${(row as FileLabValue).unit}`;
    const unit = unitOf(metric);
    return `${limitCellText(metric, row.value, unit, row.comparator)} ${cellLabel(metric, unit)}`;
  };

  const { to, rows, matches, documentDated, clashes } = plan;
  const matched = new Set(matches.map(c => c.moving.id));
  const count = rows.length === 1 ? '1 value moves.' : `${rows.length} values move.`;
  return {
    from, to,
    question: `Move the blood test from ${shortDay(from)} to ${shortDay(to)}? ${count}`,
    rows: rows.map(row => ({
      id: row.id, text: `${nameOf(row)} ${valueOf(row)}${matched.has(row.id) ? ' (already there, same value)' : ''}`,
    })),
    report: documentDated ? 'The uploaded report keeps its own date.' : undefined,
    clashes: clashes.map(({ moving, held }) => ({
      heldId: held.id, heading: `${nameOf(moving)} on ${shortDay(to)}:`,
      held: `keep ${valueOf(held)} (already there)`, moving: `use ${valueOf(moving)} (moving)`,
    })),
    success: `Moved to ${shortDay(to)}.`,
  };
}

export const REMOVE_ACTION = 'Remove';
export const REMOVE_TITLE = 'Remove this value?';
export const REMOVE_BODY = (label: string, value: string, date: string) =>
  `${label} ${value}, ${date}. It will stop counting towards your plan. Your record keeps it, marked as an error.`;
export const REMOVE_VALUE = 'Remove this value';
export const KEEP_VALUE = 'Keep it';
