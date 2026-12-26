import { normalizeLabUnit } from './lab-catalog';
import { withComparator } from './lab-limits';
import { rowValue, readableSlotRow } from './mcp-tool-contract';
import { dayOf } from './merge';
import { oneLine } from './plan';
import { asText, effectiveComparator } from './readable-rows';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { UNREADABLE_VALUE_TEXT } from './upload-text';

type Row = FileMeasurement | FileLabValue;

// The stored number, exact: the assistant sends it back as expectedValue. A long one gets a short form for the person.
function amount(row: Row, file: RoadmapFile): string {
  const comparator = 'metricType' in row ? effectiveComparator(file.measurements, row) : effectiveComparator(file.labValues, row);
  const short = Number(Math.abs(row.value) < 1 ? row.value.toPrecision(3) : row.value.toFixed(3));
  return withComparator(String(row.value), comparator) + (short === row.value ? '' : ` (about ${short})`);
}

function unitText(row: Row): string {
  const { unit } = rowValue(row);
  return unit ? ` ${oneLine(unit)}` : '';
}

// Never echo an unreadable value. It may be anything.
export function heldText(row: Row, file: RoadmapFile): string {
  return readableSlotRow(row) ? amount(row, file) + unitText(row) : UNREADABLE_VALUE_TEXT;
}

function before(row: Row, file: RoadmapFile): string {
  const rows: Row[] = 'metricType' in row ? file.measurements : file.labValues;
  const old = row.correctsId ? rows.find((r) => r.id === row.correctsId) : undefined;
  if (!old) return '';
  if (!readableSlotRow(old)) return `${UNREADABLE_VALUE_TEXT} → `;
  const unit = normalizeLabUnit(unitText(old)) === normalizeLabUnit(unitText(row)) ? '' : unitText(old) || ' (no unit)';
  return `${amount(old, file)}${unit} → `;
}

/** `file` is the record after the write, so it still holds the row a correction replaced. */
export function describe(verb: string, rows: Row[], file: RoadmapFile): string {
  return rows
    .map((row) => {
      const name = 'metricType' in row ? row.metricType : row.metricName;
      return `${verb} ${oneLine(asText(name))} ${before(row, file)}${amount(row, file)}${unitText(row)} on ${dayOf(row.recordedAt ?? '')} — row ${oneLine(row.id)}`;
    })
    .join('\n');
}
